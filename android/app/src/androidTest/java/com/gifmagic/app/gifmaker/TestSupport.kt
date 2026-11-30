package com.gifmagic.app.gifmaker

import android.content.Context
import android.media.MediaFormat
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking

object TestSupport {
  val context: Context get() = InstrumentationRegistry.getInstrumentation().targetContext
  private val testContext: Context get() = InstrumentationRegistry.getInstrumentation().context

  val clipsDir: File get() = File(context.cacheDir, "testclips").apply { mkdirs() }
  val outDir: File get() = File(context.cacheDir, "gifmagic/test").apply { mkdirs() }
  val tmpDir: File get() = File(context.cacheDir, "gifmagic/test-tmp").apply { mkdirs() }

  /** Copies a bundled androidTest asset to the clips dir and returns its path. */
  fun asset(name: String): File {
    val f = File(clipsDir, name)
    if (!f.exists()) testContext.assets.open(name).use { input -> f.outputStream().use { input.copyTo(it) } }
    return f
  }

  fun clip1080p5s() = ClipGenerator.generate(File(clipsDir, "gen_1080p_5s.mp4"), 1920, 1080, 5.0)
  fun clip1080p30s() = ClipGenerator.generate(File(clipsDir, "gen_1080p_30s.mp4"), 1920, 1080, 30.0)
  fun clip4k10s() = ClipGenerator.generate(File(clipsDir, "gen_4k_10s_hevc.mp4"), 3840, 2160, 10.0, mime = MediaFormat.MIMETYPE_VIDEO_HEVC)
  fun clipPortrait() = ClipGenerator.generate(File(clipsDir, "gen_720p_rot90_2s.mp4"), 1280, 720, 2.0, rotation = 90)
  fun clipShort() = ClipGenerator.generate(File(clipsDir, "gen_720p_0_6s.mp4"), 1280, 720, 0.6)

  class Run(val result: EncodeResult, val perf: Perf, val wallMs: Long)

  /** Writes a transparent PNG of w×h with opaque squares: list of (x, y, size, argb). */
  fun overlayPng(name: String, w: Int, h: Int, squares: List<IntArray>, textish: Boolean = false): File {
    val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bmp)
    val paint = android.graphics.Paint()
    for (sq in squares) {
      paint.color = sq[3]
      canvas.drawRect(sq[0].toFloat(), sq[1].toFloat(), (sq[0] + sq[2]).toFloat(), (sq[1] + sq[2]).toFloat(), paint)
    }
    if (textish) {
      // Big anti-aliased text with a stroke: representative of real overlays.
      val tp = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { textSize = h * 0.18f; color = 0xFFFFFFFF.toInt() }
      val sp = android.graphics.Paint(tp).apply { style = android.graphics.Paint.Style.STROKE; strokeWidth = h * 0.015f; color = 0xFF000000.toInt() }
      for (row in 0 until 3) {
        canvas.drawText("GIFMagic ✓", w * 0.08f, h * (0.3f + row * 0.25f), sp)
        canvas.drawText("GIFMagic ✓", w * 0.08f, h * (0.3f + row * 0.25f), tp)
      }
    }
    val f = File(outDir, name)
    f.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    bmp.recycle()
    return f
  }

  fun encode(
    path: String,
    startMs: Double = 0.0,
    endMs: Double = 5000.0,
    fps: Double = 15.0,
    width: Int = 480,
    colors: Int = 128,
    direction: Direction = Direction.FORWARD,
    speed: Double = 1.0,
    dither: Boolean = true,
    excluded: IntArray = IntArray(0),
    crop: FloatArray? = null,
    forceFallback: Boolean = false,
    nearColorThreshold: Int = FrameDiffer.DEFAULT_THRESHOLD,
    overlayPath: String? = null,
  ): Run = runBlocking(Dispatchers.Default) {
    encodeSuspend(path, startMs, endMs, fps, width, colors, direction, speed, dither, excluded, crop, forceFallback, nearColorThreshold, overlayPath)
  }

  suspend fun encodeSuspend(
    path: String,
    startMs: Double = 0.0,
    endMs: Double = 5000.0,
    fps: Double = 15.0,
    width: Int = 480,
    colors: Int = 128,
    direction: Direction = Direction.FORWARD,
    speed: Double = 1.0,
    dither: Boolean = true,
    excluded: IntArray = IntArray(0),
    crop: FloatArray? = null,
    forceFallback: Boolean = false,
    nearColorThreshold: Int = FrameDiffer.DEFAULT_THRESHOLD,
    overlayPath: String? = null,
  ): Run {
    val meta = MediaProbe.probe(context, path)
    val spec = ProjectSpec(
      sourceUri = path, sourceDurationMs = meta.durationMs, sourceWidth = meta.width, sourceHeight = meta.height,
      trimStartMs = startMs, trimEndMs = minOf(endMs, meta.durationMs),
      crop = crop?.let { c -> DoubleArray(4) { c[it].toDouble() } }, speed = speed,
      direction = direction, fps = fps, excludedFrames = excluded, overlayPngPath = overlayPath,
    )
    val stamp = System.nanoTime()
    val perf = Perf(true)
    val t0 = System.currentTimeMillis()
    val result = GifJob(
      context, spec, GifOptions(width, colors, dither, 0),
      File(outDir, "t_$stamp.gif"), File(outDir, "t_$stamp.jpg"), tmpDir, perf, { _, _ -> },
      forceFallback = forceFallback,
      nearColorThreshold = nearColorThreshold,
    ).run()
    perf.log("test")
    return Run(result, perf, System.currentTimeMillis() - t0)
  }
}
