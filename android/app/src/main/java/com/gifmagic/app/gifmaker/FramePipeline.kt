package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.PowerManager
import android.util.Log
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Progress callback: fraction 0..1 and a stage key ('reading' | 'palette' | 'writing'). */
typealias ProgressSink = (progress: Double, stage: String) -> Unit

/**
 * Owns a dedicated decode thread (EGL context lives there) and opens the GL frame source,
 * falling back to the MediaMetadataRetriever source if GL/decoder setup fails.
 */
class DecodeSession(
  private val context: Context,
  private val spec: RenderSpec,
  private val perf: Perf,
) : AutoCloseable {
  private val executor = Executors.newSingleThreadExecutor { Thread(it, "GifMaker-decode") }
  val dispatcher: CoroutineDispatcher = executor.asCoroutineDispatcher()
  var source: FrameSource? = null
    private set

  /** Must be called on [dispatcher]. [recordable] = the EGL context can also feed a video encoder. */
  fun open(preferGl: Boolean = true, recordable: Boolean = false) {
    if (preferGl) {
      val gl = GlFrameSource(context, spec, perf)
      try {
        perf.time(Perf.OPEN) { gl.open(recordable) }
        source = gl
        return
      } catch (e: GifError) {
        gl.release()
        if (e.code == GifError.PERMISSION_DENIED) throw e
        Log.w(TAG, "GL path failed to open, falling back to retriever", e)
      } catch (e: Exception) {
        gl.release()
        Log.w(TAG, "GL path failed to open, falling back to retriever", e)
      }
    }
    openFallback()
  }

  /** Must be called on [dispatcher]. */
  fun openFallback() {
    source?.release()
    val r = RetrieverFrameSource(context, spec, perf)
    try {
      perf.time(Perf.OPEN) { r.open() }
    } catch (e: Exception) {
      r.release()
      throw GifError(GifError.UNSUPPORTED_VIDEO, "Could not open video", e)
    }
    source = r
  }

  /**
   * Extracts frames for [timesMs]; if the GL source fails part-way, continues the remaining
   * frames with the fallback source. Must be called on [dispatcher].
   */
  suspend fun extractWithFallback(
    timesMs: DoubleArray,
    outW: Int,
    outH: Int,
    emit: suspend (slot: Int, rgba: ByteArray) -> Unit,
  ) {
    var done = 0
    try {
      source!!.extract(timesMs, outW, outH) { slot, rgba ->
        emit(slot, rgba)
        done = slot + 1
      }
    } catch (e: Exception) {
      if (!isRecoverable(e)) throw e
      Log.w(TAG, "GL extract failed after $done frames, continuing with retriever", e)
      openFallback()
      val rest = timesMs.copyOfRange(done, timesMs.size)
      val offset = done
      source!!.extract(rest, outW, outH) { slot, rgba -> emit(offset + slot, rgba) }
    }
  }

  fun isRecoverable(e: Throwable): Boolean =
    source is GlFrameSource &&
      e !is java.util.concurrent.CancellationException &&
      !(e is GifError && (e.code == GifError.CANCELLED || e.code == GifError.PERMISSION_DENIED))

  override fun close() {
    // Release on the decode thread (EGL context is bound to it), then stop the thread.
    val src = source
    source = null
    if (src != null) {
      runCatching { executor.submit { src.release() }.get() }
    }
    executor.shutdown()
  }

  companion object {
    private const val TAG = "GIFMagic"
  }
}

/** Indexed (palette-mapped) frame travelling from workers to the writer. */
private class IndexedFrame(val index: Int, val data: ByteArray, val palette: IntArray?)

private class RgbaFrame(val index: Int, val data: ByteArray)

/**
 * The GIF export pipeline:
 *  1. decode + GPU crop/scale/overlay/readback (single thread, owns EGL)
 *  2. palette mapping + dithering (cores - 1 workers)
 *  3. frame diff + LZW + write (single thread, strict output order via reorder store)
 * Stages are connected by bounded channels so they overlap.
 */
class GifJob(
  private val context: Context,
  private val spec: ProjectSpec,
  private val opts: GifOptions,
  private val outFile: File,
  private val posterFile: File,
  private val tempDir: File,
  private val perf: Perf,
  private val progress: ProgressSink,
  /** Testing hook: skip the GL path and use the MediaMetadataRetriever fallback. */
  private val forceFallback: Boolean = false,
  /** Squared RGB distance treated as "unchanged" between frames (0 = exact only). */
  private val nearColorThreshold: Int = FrameDiffer.DEFAULT_THRESHOLD,
  /** Test hook, called after each written frame (e.g. to inject an OutOfMemoryError). */
  private val onFrameWritten: ((Int) -> Unit)? = null,
) {
  suspend fun run(): EncodeResult {
    spec.validate()
    opts.validate()
    val meta = perf.time(Perf.PROBE) { MediaProbe.probe(context, spec.sourceUri) }
    val plan = spec.plan()
    val crop = spec.cropOrFull()
    val size = OutputSize.compute(meta.width, meta.height, spec.crop, opts.width)
    val w = size[0]
    val h = size[1]
    perf.width = w
    perf.height = h
    perf.frames = plan.outputCount

    // Used forward indices in ascending order = what the decoder must produce.
    var usedCount = 0
    for (u in plan.used) if (u) usedCount++
    val usedIdx = IntArray(usedCount)
    val usedTimes = DoubleArray(usedCount)
    run {
      var k = 0
      for (i in 0 until plan.forwardCount) if (plan.used[i]) {
        usedIdx[k] = i
        usedTimes[k] = plan.forwardTimesMs[i]
        k++
      }
    }

    val overlay = spec.overlayPngPath?.let { loadOverlay(it, w, h) }
    val renderSpec = RenderSpec(meta, crop, overlay)
    val workers = workerCount()
    perf.workers = workers
    outFile.parentFile?.mkdirs()
    tempDir.mkdirs()

    var success = false
    val session = DecodeSession(context, renderSpec, perf)
    try {
      progress(0.0, STAGE_READING)
      withContext(session.dispatcher) { session.open(preferGl = !forceFallback) }
      perf.source = session.source!!.name

      // ---- Global palette from a low-res sample -------------------------------------------
      val hist = ColorHistogram()
      val sampleW = minOf(PALETTE_SAMPLE_WIDTH, w)
      val sampleH = maxOf(2, Math.round(sampleW.toFloat() * h / w))
      val sampleCount = minOf(MAX_PALETTE_SAMPLES, usedCount)
      val sampleTimes = DoubleArray(sampleCount) {
        usedTimes[if (sampleCount == 1) 0 else (it.toLong() * (usedCount - 1) / (sampleCount - 1)).toInt()]
      }
      // Per-sample local palettes are used to decide whether a global palette is good enough.
      val sampleHists = ArrayList<ColorHistogram>()
      val t0 = System.nanoTime()
      withContext(session.dispatcher) {
        val onSample: suspend (ByteArray) -> Unit = { rgba ->
          hist.addRgba(rgba, sampleW * sampleH)
          if (sampleHists.size < 6) sampleHists.add(ColorHistogram().also { it.addRgba(rgba, sampleW * sampleH) })
        }
        var got = try {
          session.source!!.sampleKeyframes(sampleTimes, spec.trimStartMs, spec.trimEndMs, sampleW, sampleH, onSample)
        } catch (e: Exception) {
          if (!session.isRecoverable(e)) throw e
          Log.w(TAG, "GL sampling failed, falling back", e)
          session.openFallback()
          perf.source = session.source!!.name
          hist.clear(); sampleHists.clear()
          session.source!!.sampleKeyframes(sampleTimes, spec.trimStartMs, spec.trimEndMs, sampleW, sampleH, onSample)
        }
        if (got < minOf(3, sampleCount)) {
          // Too few key frames inside the trim range: decode the sample frames sequentially instead.
          hist.clear(); sampleHists.clear()
          session.extractWithFallback(sampleTimes, sampleW, sampleH) { _, rgba -> onSample(rgba) }
          got = sampleCount
        }
        perf.source = session.source!!.name
      }
      perf.add(Perf.SAMPLE_DECODE, System.nanoTime() - t0)
      progress(0.06, STAGE_PALETTE)

      val t1 = System.nanoTime()
      val colors = opts.maxColors - 1 // reserve one index for transparency
      val globalPalette = Quantizer.buildPalette(hist, colors)
      val globalMapper = ColorMapper(globalPalette)
      val useLocal = shouldUseLocalPalettes(hist, globalMapper, sampleHists, colors)
      perf.paletteMode = if (useLocal) "local" else "global"
      perf.add(Perf.PALETTE, System.nanoTime() - t1)
      progress(0.1, STAGE_WRITING)

      // ---- Main pass -----------------------------------------------------------------------
      val frameBytes = w * h
      val rgbaPool = Channel<ByteArray>(Channel.UNLIMITED)
      val indexPool = Channel<ByteArray>(Channel.UNLIMITED)
      repeat(CHANNEL_CAPACITY + workers + 2) { rgbaPool.trySend(ByteArray(frameBytes * 4)) }
      repeat(CHANNEL_CAPACITY + workers + 2) { indexPool.trySend(ByteArray(frameBytes)) }
      val decoded = Channel<RgbaFrame>(CHANNEL_CAPACITY)
      val mapped = Channel<IndexedFrame>(CHANNEL_CAPACITY)

      val out = BufferedOutputStream(FileOutputStream(outFile), 64 * 1024)
      var posterWritten = false
      try {
        val gif = GifEncoder(out, w, h)
        val transparent = globalPalette.size
        if (useLocal) gif.writeHeader(null, 0, opts.loopCount)
        else gif.writeHeader(globalPalette, globalPalette.size + 1, opts.loopCount)

        coroutineScope {
          // Stage 1: decode.
          launch(session.dispatcher) {
            try {
              session.extractWithFallback(usedTimes, w, h) { slot, rgba ->
                val buf = rgbaPool.receive()
                System.arraycopy(rgba, 0, buf, 0, frameBytes * 4)
                decoded.send(RgbaFrame(usedIdx[slot], buf))
              }
            } finally {
              decoded.close()
            }
          }

          // Stage 2: map + dither workers.
          val workerDispatcher = workerDispatcher(workers)
          val workerJobs = List(workers) {
            launch(workerDispatcher) {
              val dither = Dither(w)
              val localHist = if (useLocal) ColorHistogram() else null
              for (f in decoded) {
                val target = indexPool.receive()
                val tm = System.nanoTime()
                var palette: IntArray? = null
                val mapper = if (localHist != null) {
                  localHist.clear()
                  localHist.addRgba(f.data, frameBytes, step = maxOf(1, frameBytes / LOCAL_SAMPLE_PIXELS))
                  palette = Quantizer.buildPalette(localHist, opts.maxColors, refineIterations = 1)
                  ColorMapper(palette)
                } else {
                  globalMapper
                }
                dither.map(f.data, w, h, mapper, opts.dither, target)
                perf.add(Perf.MAP_DITHER, System.nanoTime() - tm)
                rgbaPool.send(f.data)
                mapped.send(IndexedFrame(f.index, target, palette))
              }
            }
          }
          launch {
            workerJobs.joinAll()
            mapped.close()
          }

          // Stage 3: diff + LZW + write, in output order.
          withContext(Dispatchers.IO) {
            val order = plan.outputOrder
            val lastUse = IntArray(plan.forwardCount) { -1 }
            for (pos in order.indices) lastUse[order[pos]] = pos
            val differ = if (useLocal) null else FrameDiffer(w, h, if (nearColorThreshold > 0) globalPalette else null, nearColorThreshold)
            FrameStore(frameBytes, STORE_MEMORY_BUDGET, File(tempDir, "spill_${System.nanoTime()}.bin")).use { store ->
              for (pos in order.indices) {
                currentCoroutineContext().ensureActive()
                val idx = order[pos]
                var data: ByteArray
                var palette: IntArray?
                var pooled: ByteArray? = null
                if (store.has(idx)) {
                  data = store.get(idx)
                  palette = store.palette(idx)
                } else {
                  while (true) {
                    val f = mapped.receiveCatching().getOrNull()
                      ?: throw GifError.decode("Frame $idx was never produced")
                    if (f.index == idx) {
                      data = f.data
                      palette = f.palette
                      pooled = f.data
                      break
                    }
                    store.put(f.index, f.data, f.palette)
                    indexPool.send(f.data)
                  }
                }

                val te = System.nanoTime()
                val delay = plan.delaysCs[pos]
                if (differ != null && differ.diff(data, transparent)) {
                  gif.writeFrame(differ.rx, differ.ry, differ.rw, differ.rh, differ.rect, delay, transparent, null, 0)
                } else if (palette != null) {
                  gif.writeFrame(0, 0, w, h, data, delay, -1, palette, palette.size)
                } else {
                  gif.writeFrame(0, 0, w, h, data, delay, -1, null, 0)
                }
                perf.add(Perf.DIFF_LZW, System.nanoTime() - te)

                if (!posterWritten) {
                  writePoster(data, palette ?: globalPalette, w, h, posterFile)
                  posterWritten = true
                }
                if (lastUse[idx] > pos && !store.has(idx)) store.put(idx, data, palette)
                if (lastUse[idx] == pos) store.remove(idx)
                pooled?.let { indexPool.send(it) }

                perf.samplePss()
                progress(0.1 + 0.9 * (pos + 1) / order.size, STAGE_WRITING)
                onFrameWritten?.invoke(pos)
              }
            }
            perf.time(Perf.WRITE) { gif.finish() }
          }
        }
      } finally {
        runCatching { out.close() }
      }
      perf.samplePss(force = true)
      perf.bytes = outFile.length()
      success = true
      return EncodeResult(
        path = outFile.absolutePath,
        bytes = outFile.length(),
        width = w,
        height = h,
        frames = plan.outputCount,
        durationMs = plan.totalDurationCs * 10.0,
        posterPath = posterFile.absolutePath,
      )
    } finally {
      session.close()
      overlay?.recycle()
      if (!success) {
        outFile.delete()
        posterFile.delete()
      }
    }
  }

  private fun shouldUseLocalPalettes(
    hist: ColorHistogram,
    globalMapper: ColorMapper,
    samples: List<ColorHistogram>,
    colors: Int,
  ): Boolean {
    if (samples.size < 2) return false
    val globalErr = Quantizer.meanError(hist, globalMapper)
    if (globalErr < LOCAL_PALETTE_MIN_ERROR) return false
    var localErr = 0.0
    for (s in samples) {
      val p = Quantizer.buildPalette(s, colors + 1, refineIterations = 1)
      localErr += Quantizer.meanError(s, ColorMapper(p))
    }
    localErr /= samples.size
    if (BuildConfigProxy.debug) Log.d(TAG, "palette error global=$globalErr local=$localErr")
    return globalErr > localErr * LOCAL_PALETTE_RATIO
  }

  private fun loadOverlay(path: String, w: Int, h: Int): Bitmap {
    val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 }
    val decoded = BitmapFactory.decodeFile(path.removePrefix("file://"), opts)
      ?: throw GifError(GifError.IO_ERROR, "Could not read overlay image")
    if (decoded.width == w && decoded.height == h) return decoded
    val scaled = Bitmap.createScaledBitmap(decoded, w, h, true)
    decoded.recycle()
    return scaled
  }

  private fun writePoster(indices: ByteArray, palette: IntArray, w: Int, h: Int, file: File) {
    val scale = minOf(1f, POSTER_MAX_WIDTH.toFloat() / w)
    val pixels = IntArray(w * h)
    for (i in 0 until w * h) {
      val idx = indices[i].toInt() and 0xFF
      pixels[i] = 0xFF000000.toInt() or (if (idx < palette.size) palette[idx] else 0)
    }
    var bmp = Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888)
    if (scale < 1f) {
      val s = Bitmap.createScaledBitmap(bmp, (w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1), true)
      bmp.recycle()
      bmp = s
    }
    file.parentFile?.mkdirs()
    FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, 82, it) }
    bmp.recycle()
  }

  private fun workerCount(): Int {
    val cores = Runtime.getRuntime().availableProcessors()
    var n = (cores - 1).coerceIn(1, 7)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      if (pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE) n = minOf(n, 2)
    }
    return n
  }

  @OptIn(ExperimentalCoroutinesApi::class)
  private fun workerDispatcher(n: Int): CoroutineDispatcher = Dispatchers.Default.limitedParallelism(n)

  companion object {
    private const val TAG = "GIFMagic"
    const val STAGE_READING = "reading"
    const val STAGE_PALETTE = "palette"
    const val STAGE_WRITING = "writing"
    private const val CHANNEL_CAPACITY = 4
    private const val PALETTE_SAMPLE_WIDTH = 128
    private const val MAX_PALETTE_SAMPLES = 12
    private const val LOCAL_SAMPLE_PIXELS = 40_000
    private const val STORE_MEMORY_BUDGET = 48L * 1024 * 1024
    private const val LOCAL_PALETTE_MIN_ERROR = 60.0
    private const val LOCAL_PALETTE_RATIO = 2.5
    private const val POSTER_MAX_WIDTH = 360
  }
}

/** Indirection so pure-JVM tests don't depend on the generated BuildConfig. */
object BuildConfigProxy {
  val debug: Boolean get() = com.gifmagic.app.BuildConfig.DEBUG
}
