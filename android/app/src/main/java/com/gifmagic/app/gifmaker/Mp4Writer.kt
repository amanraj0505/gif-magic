package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.view.Surface
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

data class Mp4Options(val width: Int, val bitrate: Int) {
  fun validate() {
    require(width in 16..4096) { "width out of range" }
    require(bitrate in 100_000..80_000_000) { "bitrate out of range" }
  }
}

/** H.264 encoder (surface input) + muxer. All calls on the GL/decode thread. */
private class AvcEncoder(width: Int, height: Int, fps: Double, bitrate: Int, outFile: File) {
  private val codec: MediaCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
  val name: String get() = codec.name
  val inputSurface: Surface
  private val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
  private val info = MediaCodec.BufferInfo()
  private var track = -1
  private var started = false

  init {
    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
      setInteger(MediaFormat.KEY_FRAME_RATE, Math.round(fps).toInt().coerceAtLeast(1))
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
      // The size estimate is bitrate × duration (§3.8). Default VBR overshot the target by ~30%
      // on short clips (S25 Ultra: 687 kbps for a 523 kbps target), so ask for CBR when the
      // encoder offers it.
      val caps = codec.codecInfo.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).encoderCapabilities
      if (caps?.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) == true) {
        setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
      }
    }
    codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    inputSurface = codec.createInputSurface()
    codec.start()
  }

  /** Moves encoded output into the muxer; with [end], signals EOS and waits for it. */
  fun drain(end: Boolean) {
    if (end) codec.signalEndOfInputStream()
    var idle = 0
    while (true) {
      val idx = codec.dequeueOutputBuffer(info, if (end) 10_000L else 0L)
      when {
        idx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
          if (!end || ++idle > 300) return
        }
        idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          track = muxer.addTrack(codec.outputFormat)
          muxer.start()
          started = true
        }
        idx >= 0 -> {
          val buf: ByteBuffer = codec.getOutputBuffer(idx) ?: throw GifError(GifError.IO_ERROR, "No encoder buffer")
          if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
          if (info.size > 0 && started) {
            buf.position(info.offset)
            buf.limit(info.offset + info.size)
            muxer.writeSampleData(track, buf, info)
          }
          codec.releaseOutputBuffer(idx, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
        }
      }
    }
  }

  fun release(finished: Boolean) {
    runCatching { codec.stop() }
    runCatching { codec.release() }
    if (finished && started) runCatching { muxer.stop() }
    runCatching { muxer.release() }
    runCatching { inputSurface.release() }
  }
}

/**
 * MP4 export (§3.7): the same decode/crop/scale/overlay GL pipeline draws straight into an H.264
 * encoder's input surface with presentation times from the timeline. Forward clips never leave the
 * GPU; reverse/boomerang read frames back once and replay them from a bounded store.
 */
class Mp4Job(
  private val context: Context,
  private val spec: ProjectSpec,
  private val opts: Mp4Options,
  private val outFile: File,
  private val posterFile: File,
  private val tempDir: File,
  private val perf: Perf,
  private val progress: ProgressSink,
) {
  suspend fun run(): EncodeResult {
    spec.validate()
    opts.validate()
    val meta = perf.time(Perf.PROBE) { MediaProbe.probe(context, spec.sourceUri) }
    val plan = spec.plan()
    val size = encoderSize(OutputSize.compute(meta.width, meta.height, spec.crop, opts.width))
    val w = size[0]
    val h = size[1]
    perf.width = w
    perf.height = h
    perf.frames = plan.outputCount
    val frameNs = (1_000_000_000.0 / spec.fps)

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
    val forward = spec.direction == Direction.FORWARD
    val overlay = spec.overlayPngPath?.let { loadOverlay(it, w, h) }
    outFile.parentFile?.mkdirs()
    tempDir.mkdirs()

    var success = false
    val session = DecodeSession(context, RenderSpec(meta, spec.cropOrFull(), overlay), perf)
    try {
      progress(0.0, GifJob.STAGE_READING)
      withContext(session.dispatcher) {
        session.open(preferGl = true, recordable = true)
        perf.source = session.source!!.name
        val encoder = AvcEncoder(w, h, spec.fps, opts.bitrate, outFile)
        perf.source = "${session.source!!.name}+${encoder.name}"
        var finished = false
        // The fallback source has no GL context: give the encoder its own renderer for uploads.
        val gl = session.source as? GlFrameSource
        val uploader = if (gl == null) GlRenderer().also { it.init(recordable = true) } else null
        val target = gl?.createWindowTarget(encoder.inputSurface, w, h) ?: uploader!!.createWindowTarget(encoder.inputSurface, w, h)
        val drawRgba: (ByteArray, Long) -> Unit = { rgba, pts ->
          if (gl != null) gl.drawRgbaTo(target, rgba, w, h, pts) else uploader!!.drawRgbaToWindow(target, rgba, w, h, pts)
        }
        val rgbaScratch = ByteArray(w * h * 4)
        try {
          val total = plan.outputCount
          if (forward && gl != null) {
            // Zero-copy: decoder texture → GPU crop/scale/overlay → encoder surface.
            gl.latchOnly = true
            gl.extract(usedTimes, w, h) { slot, _ ->
              currentCoroutineContext().ensureActive()
              if (slot == 0) {
                gl.readLatched(rgbaScratch)
                writePoster(rgbaScratch, w, h)
              }
              encoder.drain(false)
              gl.drawLatchedTo(target, (slot * frameNs).toLong())
              encoder.drain(false)
              progress(0.05 + 0.95 * (slot + 1) / total, GifJob.STAGE_WRITING)
            }
          } else {
            // Read frames back once (forward order), then replay them in output order.
            val lastUse = IntArray(plan.forwardCount) { -1 }
            for (pos in plan.outputOrder.indices) lastUse[plan.outputOrder[pos]] = pos
            FrameStore(w * h * 4, RGBA_MEMORY_BUDGET, File(tempDir, "mp4spill_${System.nanoTime()}.bin")).use { store ->
              if (forward) {
                session.extractWithFallback(usedTimes, w, h) { slot, rgba ->
                  if (slot == 0) writePoster(rgba, w, h)
                  encoder.drain(false)
                  drawRgba(rgba, (slot * frameNs).toLong())
                  encoder.drain(false)
                  progress(0.05 + 0.95 * (slot + 1) / total, GifJob.STAGE_WRITING)
                }
              } else {
                session.extractWithFallback(usedTimes, w, h) { slot, rgba ->
                  store.put(usedIdx[slot], rgba, null)
                  progress(0.6 * (slot + 1) / usedCount, GifJob.STAGE_READING)
                }
                for (pos in plan.outputOrder.indices) {
                  currentCoroutineContext().ensureActive()
                  val idx = plan.outputOrder[pos]
                  val rgba = store.get(idx)
                  if (pos == 0) writePoster(rgba, w, h)
                  encoder.drain(false)
                  drawRgba(rgba, (pos * frameNs).toLong())
                  encoder.drain(false)
                  if (lastUse[idx] == pos) store.remove(idx)
                  progress(0.6 + 0.4 * (pos + 1) / total, GifJob.STAGE_WRITING)
                }
              }
            }
          }
          encoder.drain(true)
          finished = true
        } finally {
          runCatching { gl?.releaseWindowTarget(target) ?: uploader?.releaseWindowTarget(target) }
          uploader?.release()
          encoder.release(finished)
        }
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
        durationMs = plan.outputCount * 1000.0 / spec.fps,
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

  private fun writePoster(rgba: ByteArray, w: Int, h: Int) {
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    try {
      bmp.copyPixelsFromBuffer(ByteBuffer.wrap(rgba, 0, w * h * 4))
      val scale = minOf(1f, POSTER_MAX_WIDTH.toFloat() / w)
      val out = if (scale < 1f) Bitmap.createScaledBitmap(bmp, (w * scale).toInt(), (h * scale).toInt().coerceAtLeast(1), true) else bmp
      posterFile.parentFile?.mkdirs()
      FileOutputStream(posterFile).use { out.compress(Bitmap.CompressFormat.JPEG, 82, it) }
      if (out !== bmp) out.recycle()
    } finally {
      bmp.recycle()
    }
  }

  private fun loadOverlay(path: String, w: Int, h: Int): Bitmap {
    val decoded = BitmapFactory.decodeFile(path.removePrefix("file://"))
      ?: throw GifError(GifError.IO_ERROR, "Could not read overlay image")
    if (decoded.width == w && decoded.height == h) return decoded
    val scaled = Bitmap.createScaledBitmap(decoded, w, h, true)
    decoded.recycle()
    return scaled
  }

  companion object {
    private const val RGBA_MEMORY_BUDGET = 128L * 1024 * 1024
    private const val POSTER_MAX_WIDTH = 360

    /** Even dimensions (H.264/4:2:0); multiples of 16 only if the device encoder insists. */
    fun encoderSize(size: IntArray): IntArray {
      var w = size[0] and -2
      var h = size[1] and -2
      if (!avcSupports(w, h)) {
        w = (w and -16).coerceAtLeast(16)
        h = (h and -16).coerceAtLeast(16)
      }
      return intArrayOf(w.coerceAtLeast(2), h.coerceAtLeast(2))
    }

    private fun avcSupports(w: Int, h: Int): Boolean =
      MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
        info.isEncoder && info.supportedTypes.any { it.equals(MediaFormat.MIMETYPE_VIDEO_AVC, true) } &&
          runCatching { info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).videoCapabilities?.isSizeSupported(w, h) == true }
            .getOrDefault(false)
      }
  }
}
