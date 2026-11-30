package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.Bitmap
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToLong
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

/**
 * Preview frames for the Studio: full (uncropped, overlay-free) frames at preview height, written
 * as JPEGs. Crop, overlays, direction and excluded frames are applied in JS.
 *
 * Frames live on a grid anchored to absolute video time (slot k = k · step from 0:00) and are
 * cached per (video, grid density, height). Any fps/speed request maps each output frame to its
 * nearest slot, so fps/speed changes never decode; a trim change only decodes slots that aren't
 * cached yet (shrinking the range decodes nothing, extending decodes just the new part).
 */
class FramePreviewer(private val context: Context, private val dir: File) {
  /** slot index → JPEG path, for one (video, grid fps, height). */
  private class Grid(val stepMs: Double, val dir: File) {
    val slots = ConcurrentHashMap<Long, String>()
  }

  private val grids = ConcurrentHashMap<String, Grid>()
  private val metas = ConcurrentHashMap<String, VideoMeta>()

  suspend fun get(spec: ProjectSpec, heightPx: Int): List<String> {
    require(heightPx in 32..1080) { "heightPx must be 32..1080" }
    val meta = metas.getOrPut(spec.sourceUri) { MediaProbe.probe(context, spec.sourceUri) }
    val start = spec.trimStartMs
    val end = spec.trimEndMs
    val span = (end - start).coerceAtLeast(1.0)
    val gridFps = gridFps(meta.frameRate, spec.speed, span)
    val h = heightPx.coerceAtMost(meta.height)
    val key = "${spec.sourceUri}|$gridFps|$h"
    val grid = grids.getOrPut(key) {
      Grid(1000.0 / gridFps, File(dir, "previews/${key.hashCode().toUInt().toString(16)}").apply { mkdirs() })
    }

    // Slots this request needs: each output frame's nearest slot.
    val n = Timeline.forwardFrameCount(start, end, spec.speed, spec.fps)
    val lastSlot = maxOf(0L, floor((meta.durationMs - 1) / grid.stepMs).toLong())
    val slotOf = LongArray(n) { i ->
      (Timeline.forwardTimeMs(start, i, spec.speed, spec.fps) / grid.stepMs).roundToLong().coerceIn(0L, lastSlot)
    }
    fun isMissing(s: Long): Boolean {
      val p = grid.slots[s]
      return p == null || !File(p.removePrefix("file://")).exists()
    }
    val missing = slotOf.distinct().filter(::isMissing).sorted()
    if (missing.isNotEmpty()) {
      // Fill every slot across the span, not only this request's: below the grid density (e.g.
      // 15 fps on the 30/s grid) a request uses every other slot, and a trim that moves the start
      // by half an output frame would need the other half. The decoder reads those source frames
      // anyway, so the extra cost is readback + JPEG.
      val fill = (missing.first()..missing.last()).filter(::isMissing)
      decodeSlots(meta, grid, fill, h)
    }
    return List(n) { grid.slots[slotOf[it]] ?: grid.slots.values.first() }
  }

  /** Decodes the given slots in one sequential pass and writes their JPEGs. */
  private suspend fun decodeSlots(meta: VideoMeta, grid: Grid, slots: List<Long>, h: Int) {
    val times = DoubleArray(slots.size) { slots[it] * grid.stepMs }
    val w = maxOf(2, Math.round(h.toFloat() * meta.width / meta.height))
    val session = DecodeSession(context, RenderSpec(meta, floatArrayOf(0f, 0f, 1f, 1f), null), Perf(false))
    try {
      withContext(session.dispatcher) { session.open() }
      coroutineScope {
        val writes = ArrayList<Deferred<Unit>>(slots.size)
        withContext(session.dispatcher) {
          session.extractWithFallback(times, w, h) { i, rgba ->
            val copy = rgba.copyOf(w * h * 4)
            val file = File(grid.dir, "s${slots[i]}.jpg")
            writes.add(
              async(Dispatchers.Default) {
                writeJpeg(copy, w, h, file)
                grid.slots[slots[i]] = "file://" + file.absolutePath
              },
            )
          }
        }
        writes.awaitAll()
      }
    } finally {
      session.close()
    }
  }

  private fun writeJpeg(rgba: ByteArray, w: Int, h: Int, file: File) {
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    try {
      bmp.copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
      FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, PREVIEW_JPEG_QUALITY, it) }
    } finally {
      bmp.recycle()
    }
  }

  fun clear() {
    grids.clear()
    metas.clear()
  }

  companion object {
    /**
     * Distinct frames per request (JS: MAX_UNIQUE_FRAMES). Previews are deferred JPEGs on the JS side
     * (memory = JPEG bytes), so this tracks motion, not memory: 15 s at 30 fps, 30 s at 15 fps.
     */
    const val MAX_UNIQUE = 450
    /** Previews are shown at up to ~1:1 on screen now (adaptive height), so JPEG artefacts show at 80. */
    private const val PREVIEW_JPEG_QUALITY = 90
    private const val BASE_GRID_FPS = 30.0

    /** Fixed densities, so small trim changes keep the same grid (and its cache). */
    private val LADDER = doubleArrayOf(60.0, 30.0, 25.0, 24.0, 20.0, 15.0, 12.0, 10.0, 6.0, 5.0, 3.0, 2.0, 1.0)

    /**
     * Grid density: 30/s covers every output fps option at 1x; slow motion needs proportionally
     * more; never more than the source has or than [MAX_UNIQUE] frames over the range. Snapped
     * down to [LADDER].
     */
    fun gridFps(sourceFps: Double, speed: Double, spanMs: Double): Double {
      val wanted = minOf(sourceFps.coerceAtLeast(1.0), BASE_GRID_FPS / speed.coerceAtMost(1.0), 60.0)
      val cap = MAX_UNIQUE * 1000.0 / spanMs
      val limit = minOf(wanted, cap)
      // Allow a hair over the limit so e.g. a 29.97 fps source still gets the 30/s grid.
      return LADDER.firstOrNull { it <= limit * 1.01 } ?: LADDER.last()
    }

    /** Number of slots a range covers (for tests). */
    fun slotCount(startMs: Double, endMs: Double, gridFps: Double): Int {
      val step = 1000.0 / gridFps
      return (floor(endMs / step) - ceil(startMs / step)).toInt() + 1
    }
  }
}
