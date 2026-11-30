package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive

/** What to render: crop is normalized (x, y, w, h) in display space; overlay is drawn at output size. */
class RenderSpec(val meta: VideoMeta, val crop: FloatArray, val overlay: Bitmap?)

/**
 * Produces output-size RGBA frames (top row first). All calls must happen on one thread
 * (the GL implementation owns an EGL context). The buffer passed to `emit` is only valid
 * during the call.
 */
interface FrameSource {
  /** Frames nearest to each time in [timesMs] (ascending), emitted in order as (slot, rgba). */
  suspend fun extract(timesMs: DoubleArray, outW: Int, outH: Int, emit: suspend (slot: Int, rgba: ByteArray) -> Unit)

  /**
   * Cheap sample for palette building: decodes key frames near [timesMs] that fall inside
   * [rangeStartMs, rangeEndMs]. Returns how many frames were emitted (may be fewer than asked).
   */
  suspend fun sampleKeyframes(
    timesMs: DoubleArray,
    rangeStartMs: Double,
    rangeEndMs: Double,
    outW: Int,
    outH: Int,
    emit: suspend (rgba: ByteArray) -> Unit,
  ): Int

  fun release()
  val name: String

  /** Time (ms) of the key frame nearest [timeMs], or [timeMs] if unknown. */
  fun syncNear(timeMs: Double): Double = timeMs
}

/**
 * Sequential hardware decode (MediaExtractor + MediaCodec -> SurfaceTexture) with GPU
 * rotation/crop/scale/overlay and glReadPixels. Walks the video once: seeks to the sync frame
 * before the first target and never seeks per frame.
 */
class GlFrameSource(private val context: Context, private val spec: RenderSpec, private val perf: Perf) : FrameSource {
  override val name = "gl"
  private val meta = spec.meta
  private val renderer = GlRenderer()
  private var extractor: MediaExtractor? = null
  private var decoder: MediaCodec? = null
  private var surfaceTexture: SurfaceTexture? = null
  private var surface: Surface? = null
  private var stThread: HandlerThread? = null
  private val lock = Object()
  // Frames handed to the SurfaceTexture vs. frames it has reported; robust to late callbacks.
  private var framesRequested = 0L
  private var framesArrived = 0L
  private val stMatrix = FloatArray(16)
  private var scratch = ByteArray(0)
  private val info = MediaCodec.BufferInfo()
  private var inputDone = false
  private var decoderStarted = false
  private var codecFormat: MediaFormat? = null
  // flush() before the first output buffer drops codec-specific data (SPS/PPS) and stalls some
  // decoders, so track what the codec has seen since start().
  private var queuedSinceStart = false
  private var outputSinceStart = false

  /**
   * When true, decoded frames are only latched into the texture (no FBO draw/readback); the caller
   * draws them straight to an encoder surface with [drawLatchedTo]. Used by forward MP4 export.
   */
  var latchOnly = false

  fun open(recordable: Boolean = false) {
    renderer.init(recordable)
    renderer.setOverlay(spec.overlay)
    val thread = HandlerThread("GifMaker-ST").also { it.start() }
    stThread = thread
    val st = SurfaceTexture(renderer.oesTexture)
    st.setOnFrameAvailableListener({
      synchronized(lock) {
        framesArrived++
        lock.notifyAll()
      }
    }, Handler(thread.looper))
    surfaceTexture = st
    surface = Surface(st)

    val ex = MediaProbe.openExtractor(context, meta.uri)
    extractor = ex
    val track = MediaProbe.videoTrack(ex)
    if (track < 0) throw GifError.unsupported("No video track")
    ex.selectTrack(track)
    val format = ex.getTrackFormat(track)
    val mime = format.getString(MediaFormat.KEY_MIME) ?: throw GifError.unsupported("No mime")
    val codec = try {
      MediaCodec.createDecoderByType(mime)
    } catch (e: Exception) {
      throw GifError(GifError.UNSUPPORTED_VIDEO, "No decoder for $mime", e)
    }
    decoder = codec
    // Some decoders apply KEY_ROTATION to the output surface transform; rotation is applied
    // exactly once, in GlRenderer, so strip it here for consistent behaviour across devices.
    if (format.containsKey(MediaFormat.KEY_ROTATION)) format.setInteger(MediaFormat.KEY_ROTATION, 0)
    // Ask for maximum decode speed (non-realtime). Some codecs reject these keys; retry without.
    try {
      format.setInteger(MediaFormat.KEY_PRIORITY, 1)
      format.setInteger(MediaFormat.KEY_OPERATING_RATE, Short.MAX_VALUE.toInt())
      codec.configure(format, surface, null, 0)
    } catch (e: Exception) {
      Log.w(TAG, "configure with operating-rate failed, retrying plain", e)
      codec.reset()
      format.removeKey(MediaFormat.KEY_PRIORITY)
      format.removeKey(MediaFormat.KEY_OPERATING_RATE)
      codec.configure(format, surface, null, 0)
    }
    codecFormat = format
    codec.start()
    decoderStarted = true
  }

  private fun ensureScratch(w: Int, h: Int) {
    if (scratch.size < w * h * 4) scratch = ByteArray(w * h * 4)
  }

  private fun resetDecoder() {
    val codec = decoder!!
    if (queuedSinceStart) {
      if (outputSinceStart) {
        codec.flush()
      } else {
        // Too early to flush safely: restart so codec-specific data is resubmitted.
        codec.stop()
        codec.configure(codecFormat, surface, null, 0)
        codec.start()
        queuedSinceStart = false
      }
    }
    inputDone = false
  }

  /** Queues at most one input sample. */
  private fun feedInput() {
    if (inputDone) return
    val codec = decoder!!
    val ex = extractor!!
    val inIdx = codec.dequeueInputBuffer(INPUT_TIMEOUT_US)
    if (inIdx < 0) return
    val buf: ByteBuffer = codec.getInputBuffer(inIdx) ?: return
    val size = ex.readSampleData(buf, 0)
    if (size < 0) {
      codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
      inputDone = true
    } else {
      codec.queueInputBuffer(inIdx, 0, size, ex.sampleTime, 0)
      queuedSinceStart = true
      ex.advance()
    }
  }

  /** Renders the decoder output buffer [index] into the FBO and reads it back into scratch. */
  private var rendered = 0

  private suspend fun renderBuffer(index: Int) {
    // Test hook: simulate a GL/decoder failure part-way (exercises the mid-run fallback).
    if (failAfterFrames >= 0 && rendered++ >= failAfterFrames) throw GlRenderer.GlException("injected failure")
    val t0 = System.nanoTime()
    val expected = synchronized(lock) { ++framesRequested }
    decoder!!.releaseOutputBuffer(index, true)
    awaitFrame(expected)
    val st = surfaceTexture!!
    st.updateTexImage()
    st.getTransformMatrix(stMatrix)
    val t1 = System.nanoTime()
    if (!latchOnly) {
      renderer.renderAndRead(stMatrix, meta.rotation, spec.crop, meta.codedWidth, meta.codedHeight, scratch)
      perf.add(Perf.GPU_READBACK, System.nanoTime() - t1)
    }
    perf.add(Perf.FRAME_LATCH, t1 - t0)
  }

  fun createWindowTarget(surface: Surface, w: Int, h: Int) = renderer.createWindowTarget(surface, w, h)

  fun releaseWindowTarget(t: GlRenderer.WindowTarget) = renderer.releaseWindowTarget(t)

  /** Draws the currently latched frame (+ overlay) to an encoder surface. */
  fun drawLatchedTo(t: GlRenderer.WindowTarget, ptsNs: Long) =
    renderer.drawVideoToWindow(t, stMatrix, meta.rotation, spec.crop, meta.codedWidth, meta.codedHeight, ptsNs)

  /** Reads the currently latched frame back at output size (e.g. for a poster in latch-only mode). */
  fun readLatched(dst: ByteArray) =
    renderer.renderAndRead(stMatrix, meta.rotation, spec.crop, meta.codedWidth, meta.codedHeight, dst)

  fun drawRgbaTo(t: GlRenderer.WindowTarget, rgba: ByteArray, w: Int, h: Int, ptsNs: Long) =
    renderer.drawRgbaToWindow(t, rgba, w, h, ptsNs)

  private suspend fun awaitFrame(expected: Long) {
    val deadline = System.currentTimeMillis() + FRAME_TIMEOUT_MS
    val ctx = currentCoroutineContext()
    synchronized(lock) {
      while (framesArrived < expected) {
        if (!ctx.isActive) break
        val left = deadline - System.currentTimeMillis()
        if (left <= 0) throw GifError.decode("Timed out waiting for decoded frame")
        lock.wait(minOf(left, 20L))
      }
    }
    currentCoroutineContext().ensureActive()
  }

  override suspend fun extract(
    timesMs: DoubleArray,
    outW: Int,
    outH: Int,
    emit: suspend (slot: Int, rgba: ByteArray) -> Unit,
  ) {
    val n = timesMs.size
    if (n == 0) return
    renderer.setOutputSize(outW, outH)
    ensureScratch(outW, outH)
    val codec = decoder!!
    val ex = extractor!!
    resetDecoder()
    ex.seekTo((timesMs[0] * 1000).toLong(), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)

    val half = 500.0 / meta.frameRate
    var next = 0
    var held = -1
    var heldPts = 0.0
    var idleLoops = 0
    var haveRendered = false
    val decodeStart = System.nanoTime()

    try {
      while (next < n) {
        currentCoroutineContext().ensureActive()
        feedInput()
        val outIdx = codec.dequeueOutputBuffer(info, OUTPUT_TIMEOUT_US)
        if (outIdx < 0) {
          if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER && ++idleLoops > MAX_IDLE_LOOPS) {
            throw GifError.decode("Decoder stalled")
          }
          continue
        }
        idleLoops = 0
        outputSinceStart = true
        val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
        if (info.size > 0) {
          val pts = info.presentationTimeUs / 1000.0
          if (held >= 0) {
            // The held frame is what's on screen for every pending target before this frame (minus half a frame).
            var k = 0
            // A later frame may stand in for a target up to half a frame early — but never more
            // than half the actual gap, so variable-frame-rate gaps hold the frame on screen.
            val tol = minOf(half, (pts - heldPts) / 2)
            while (next + k < n && timesMs[next + k] + tol < pts) k++
            if (k > 0) {
              val h = held
              held = -1
              renderBuffer(h)
              haveRendered = true
              for (j in 0 until k) emit(next + j, scratch)
              next += k
            } else {
              codec.releaseOutputBuffer(held, false)
              held = -1
            }
          }
          if (next < n) {
            held = outIdx
            heldPts = pts
          } else {
            codec.releaseOutputBuffer(outIdx, false)
          }
        } else {
          codec.releaseOutputBuffer(outIdx, false)
        }
        if (eos) {
          if (next < n) {
            if (held >= 0) {
              val h = held
              held = -1
              renderBuffer(h)
              haveRendered = true
            } else if (!haveRendered) {
              throw GifError.decode("No frames decoded")
            }
            while (next < n) emit(next++, scratch)
          }
          break
        }
      }
    } finally {
      if (held >= 0) runCatching { codec.releaseOutputBuffer(held, false) }
      perf.add(Perf.DECODE_TOTAL, System.nanoTime() - decodeStart)
    }
  }

  override fun syncNear(timeMs: Double): Double {
    val ex = extractor ?: return timeMs
    ex.seekTo((timeMs * 1000).toLong(), MediaExtractor.SEEK_TO_CLOSEST_SYNC)
    val us = ex.sampleTime
    return if (us >= 0) us / 1000.0 else timeMs
  }

  override suspend fun sampleKeyframes(
    timesMs: DoubleArray,
    rangeStartMs: Double,
    rangeEndMs: Double,
    outW: Int,
    outH: Int,
    emit: suspend (rgba: ByteArray) -> Unit,
  ): Int {
    renderer.setOutputSize(outW, outH)
    ensureScratch(outW, outH)
    val codec = decoder!!
    val ex = extractor!!
    val seen = HashSet<Long>()
    var count = 0
    for (t in timesMs) {
      currentCoroutineContext().ensureActive()
      ex.seekTo((t * 1000).toLong(), MediaExtractor.SEEK_TO_CLOSEST_SYNC)
      val syncUs = ex.sampleTime
      if (syncUs < 0) continue
      val syncMs = syncUs / 1000.0
      if (syncMs < rangeStartMs - SAMPLE_SLACK_MS || syncMs > rangeEndMs + SAMPLE_SLACK_MS) continue
      if (!seen.add(syncUs)) continue
      resetDecoder()
      ex.seekTo(syncUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
      var idle = 0
      while (true) {
        currentCoroutineContext().ensureActive()
        feedInput()
        val outIdx = codec.dequeueOutputBuffer(info, OUTPUT_TIMEOUT_US)
        if (outIdx < 0) {
          if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER && ++idle > MAX_IDLE_LOOPS) throw GifError.decode("Decoder stalled")
          continue
        }
        outputSinceStart = true
        val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
        if (info.size > 0 && info.presentationTimeUs >= syncUs - 1000) {
          renderBuffer(outIdx)
          emit(scratch)
          count++
          break
        }
        codec.releaseOutputBuffer(outIdx, false)
        if (eos) break
      }
    }
    return count
  }

  override fun release() {
    runCatching { if (decoderStarted) decoder?.stop() }
    runCatching { decoder?.release() }
    decoder = null
    runCatching { extractor?.release() }
    extractor = null
    runCatching { surface?.release() }
    surface = null
    runCatching { surfaceTexture?.release() }
    surfaceTexture = null
    runCatching { renderer.release() }
    stThread?.quitSafely()
    stThread = null
  }

  companion object {
    /** Instrumented-test hook: GL sources fail after this many rendered frames (-1 = never). */
    @Volatile
    @JvmStatic
    var failAfterFrames = -1

    private const val TAG = "GIFMagic"
    private const val INPUT_TIMEOUT_US = 2_000L
    private const val OUTPUT_TIMEOUT_US = 5_000L
    private const val MAX_IDLE_LOOPS = 600 // ~3 s without output
    private const val FRAME_TIMEOUT_MS = 2_500L
    private const val SAMPLE_SLACK_MS = 500.0
  }
}

/**
 * Fallback when the GL path fails: MediaMetadataRetriever.getScaledFrameAtTime(OPTION_CLOSEST)
 * per frame + Canvas crop/scale/overlay. Slow, but works everywhere.
 */
class RetrieverFrameSource(private val context: Context, private val spec: RenderSpec, private val perf: Perf) : FrameSource {
  override val name = "retriever"
  private val meta = spec.meta
  private var retriever: MediaMetadataRetriever? = null
  private var scratch = ByteArray(0)
  private var out: Bitmap? = null
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

  fun open() {
    retriever = MediaProbe.openRetriever(context, meta.uri)
  }

  private fun prepare(w: Int, h: Int) {
    if (scratch.size < w * h * 4) scratch = ByteArray(w * h * 4)
    val o = out
    if (o == null || o.width != w || o.height != h) {
      o?.recycle()
      out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    }
  }

  private fun renderAt(timeMs: Double, w: Int, h: Int, option: Int) {
    val t0 = System.nanoTime()
    val r = retriever!!
    val crop = spec.crop
    // Request a frame big enough that the crop region covers the output size.
    val needW = (w / crop[2]).toInt().coerceIn(16, meta.width)
    val needH = (h / crop[3]).toInt().coerceIn(16, meta.height)
    var frame = r.getScaledFrameAtTime((timeMs * 1000).toLong(), option, needW, needH)
      ?: r.getFrameAtTime((timeMs * 1000).toLong(), option)
      ?: throw GifError.decode("Retriever returned no frame")
    // Some versions return the coded (unrotated) orientation; normalize to display orientation.
    val displayLandscape = meta.width >= meta.height
    if (meta.rotation % 180 != 0 && (frame.width >= frame.height) != displayLandscape) {
      val m = Matrix().apply { postRotate(meta.rotation.toFloat()) }
      val rotated = Bitmap.createBitmap(frame, 0, 0, frame.width, frame.height, m, true)
      frame.recycle()
      frame = rotated
    }
    val o = out!!
    val canvas = Canvas(o)
    val src = Rect(
      (crop[0] * frame.width).toInt(), (crop[1] * frame.height).toInt(),
      ((crop[0] + crop[2]) * frame.width).toInt(), ((crop[1] + crop[3]) * frame.height).toInt(),
    )
    canvas.drawBitmap(frame, src, RectF(0f, 0f, w.toFloat(), h.toFloat()), paint)
    spec.overlay?.let { canvas.drawBitmap(it, null, RectF(0f, 0f, w.toFloat(), h.toFloat()), paint) }
    frame.recycle()
    o.copyPixelsToBuffer(ByteBuffer.wrap(scratch, 0, w * h * 4))
    perf.add(Perf.DECODE_TOTAL, System.nanoTime() - t0)
  }

  override suspend fun extract(timesMs: DoubleArray, outW: Int, outH: Int, emit: suspend (slot: Int, rgba: ByteArray) -> Unit) {
    prepare(outW, outH)
    for (i in timesMs.indices) {
      currentCoroutineContext().ensureActive()
      renderAt(timesMs[i], outW, outH, MediaMetadataRetriever.OPTION_CLOSEST)
      emit(i, scratch)
    }
  }

  override suspend fun sampleKeyframes(
    timesMs: DoubleArray,
    rangeStartMs: Double,
    rangeEndMs: Double,
    outW: Int,
    outH: Int,
    emit: suspend (rgba: ByteArray) -> Unit,
  ): Int {
    prepare(outW, outH)
    for (t in timesMs) {
      currentCoroutineContext().ensureActive()
      renderAt(t, outW, outH, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
      emit(scratch)
    }
    return timesMs.size
  }

  override fun release() {
    runCatching { retriever?.release() }
    retriever = null
    out?.recycle()
    out = null
  }
}
