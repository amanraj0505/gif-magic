package com.gifmagic.app.gifmaker

import android.content.Context
import java.io.OutputStream
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/**
 * GIF size estimate (§3.8): runs the real palette/dither/diff/LZW code on a few sampled pairs of
 * consecutive output frames and extrapolates. Decoded samples are cached per spec, so changing
 * width/colors/dither re-encodes the cached samples in a few ms without decoding again.
 */
class SizeEstimator(private val context: Context) {
  private class Samples(val key: String, val w: Int, val h: Int, val pairs: List<Pair<ByteArray, ByteArray>>)

  @Volatile private var cache: Samples? = null
  private val metas = HashMap<String, VideoMeta>()

  suspend fun estimateGif(spec: ProjectSpec, opts: GifOptions): Long {
    spec.validate()
    opts.validate()
    val meta = synchronized(metas) { metas[spec.sourceUri] } ?: MediaProbe.probe(context, spec.sourceUri).also {
      synchronized(metas) { metas[spec.sourceUri] = it }
    }
    val plan = spec.plan()
    val n = plan.outputCount
    val samples = samplesFor(spec, meta, plan)
    currentCoroutineContext().ensureActive()

    val size = OutputSize.compute(meta.width, meta.height, spec.crop, opts.width)
    val w = size[0]
    val h = size[1]
    val frames = samples.pairs.map { (a, b) -> downscale(a, samples.w, samples.h, w, h) to downscale(b, samples.w, samples.h, w, h) }

    // Palette exactly as the encoder builds it (one global palette, one index reserved).
    val hist = ColorHistogram()
    for ((a, b) in frames) {
      hist.addRgba(a, w * h, step = 2)
      hist.addRgba(b, w * h, step = 2)
    }
    val palette = Quantizer.buildPalette(hist, opts.maxColors - 1)
    val mapper = ColorMapper(palette)
    val tableSize = 1 shl GifEncoder.paletteBits(palette.size + 1)
    val transparent = palette.size

    val counter = CountingStream()
    val gif = GifEncoder(counter, w, h)
    gif.writeHeader(palette, palette.size + 1, opts.loopCount)
    val dither = Dither(w)
    val ia = ByteArray(w * h)
    val ib = ByteArray(w * h)
    var firstBytes = 0L
    var diffBytes = 0L
    for ((a, b) in frames) {
      currentCoroutineContext().ensureActive()
      dither.map(a, w, h, mapper, opts.dither, ia)
      dither.map(b, w, h, mapper, opts.dither, ib)
      val differ = FrameDiffer(w, h, palette)
      differ.diff(ia, transparent)
      counter.count = 0
      gif.writeFrame(0, 0, w, h, ia, 7, -1, null, 0)
      firstBytes += counter.count
      counter.count = 0
      if (differ.diff(ib, transparent)) {
        gif.writeFrame(differ.rx, differ.ry, differ.rw, differ.rh, differ.rect, 7, transparent, null, 0)
      }
      diffBytes += counter.count
    }
    val k = frames.size.coerceAtLeast(1)
    val header = 13L + 3L * tableSize + 19L + 1L
    return header + firstBytes / k + (n - 1).coerceAtLeast(0) * (diffBytes / k)
  }

  /** Bitrate × duration plus a small container overhead. */
  fun estimateMp4(spec: ProjectSpec, bitrate: Double): Long {
    val plan = spec.plan()
    val seconds = plan.outputCount / spec.fps
    return (bitrate * seconds / 8.0 + 4096.0 + plan.outputCount * 12.0).toLong()
  }

  private suspend fun samplesFor(spec: ProjectSpec, meta: VideoMeta, plan: TimelinePlan): Samples {
    val key = "${spec.sourceUri}|${spec.trimStartMs}|${spec.trimEndMs}|${spec.speed}|${spec.fps}|" +
      "${spec.direction}|${spec.excludedFrames.joinToString(",")}|${spec.crop?.joinToString(",")}"
    cache?.let { if (it.key == key) return it }

    val size = OutputSize.compute(meta.width, meta.height, spec.crop, SAMPLE_MAX_WIDTH)
    val sw = size[0]
    val sh = size[1]
    // Pairs of consecutive forward frames (one frame step apart) placed on key frames, so each
    // pair decodes only ~2 frames instead of a whole GOP: cheap even for long-GOP sources.
    val stepMs = 1000.0 / spec.fps * spec.speed
    val lo = spec.trimStartMs
    val hi = maxOf(lo, spec.trimEndMs - stepMs)
    val pairs = ArrayList<Pair<ByteArray, ByteArray>>()
    val session = DecodeSession(context, RenderSpec(meta, spec.cropOrFull(), null), Perf(false))
    try {
      withContext(session.dispatcher) { session.open() }
      val count = if (plan.forwardCount < 2) 1 else PAIRS
      val wants = DoubleArray(count) { lo + (hi - lo) * (it + 0.5) / count }
      val syncs = withContext(session.dispatcher) { DoubleArray(count) { session.source!!.syncNear(wants[it]) } }
      if (syncs.all { it in lo..hi }) {
        // Key frames inside the range: each pair costs ~2 decoded frames.
        for (k in 0 until count) {
          currentCoroutineContext().ensureActive()
          val got = arrayOfNulls<ByteArray>(2)
          withContext(session.dispatcher) {
            session.extractWithFallback(doubleArrayOf(syncs[k], syncs[k] + stepMs), sw, sh) { slot, rgba ->
              got[slot] = rgba.copyOf(sw * sh * 4)
            }
          }
          pairs.add(got[0]!! to got[1]!!)
        }
      } else {
        // Sparse key frames: one sequential pass over all pairs beats re-decoding a long GOP per pair.
        val times = DoubleArray(count * 2) { wants[it / 2] + (it % 2) * stepMs }
        val got = arrayOfNulls<ByteArray>(times.size)
        withContext(session.dispatcher) {
          session.extractWithFallback(times, sw, sh) { slot, rgba -> got[slot] = rgba.copyOf(sw * sh * 4) }
        }
        for (k in 0 until count) pairs.add(got[2 * k]!! to got[2 * k + 1]!!)
      }
    } finally {
      session.close()
    }
    return Samples(key, sw, sh, pairs).also { cache = it }
  }

  /** Area-average downscale of RGBA (top row first). */
  private fun downscale(src: ByteArray, sw: Int, sh: Int, dw: Int, dh: Int): ByteArray {
    if (sw == dw && sh == dh) return src
    val dst = ByteArray(dw * dh * 4)
    for (y in 0 until dh) {
      val y0 = y * sh / dh
      val y1 = maxOf(y0 + 1, (y + 1) * sh / dh)
      for (x in 0 until dw) {
        val x0 = x * sw / dw
        val x1 = maxOf(x0 + 1, (x + 1) * sw / dw)
        var r = 0
        var g = 0
        var b = 0
        var n = 0
        for (yy in y0 until y1) {
          var o = (yy * sw + x0) * 4
          for (xx in x0 until x1) {
            r += src[o].toInt() and 0xFF
            g += src[o + 1].toInt() and 0xFF
            b += src[o + 2].toInt() and 0xFF
            n++
            o += 4
          }
        }
        val d = (y * dw + x) * 4
        dst[d] = (r / n).toByte()
        dst[d + 1] = (g / n).toByte()
        dst[d + 2] = (b / n).toByte()
        dst[d + 3] = -1
      }
    }
    return dst
  }

  fun clear() {
    cache = null
    synchronized(metas) { metas.clear() }
  }

  private class CountingStream : OutputStream() {
    var count = 0L
    override fun write(b: Int) {
      count++
    }

    override fun write(b: ByteArray, off: Int, len: Int) {
      count += len
    }
  }

  companion object {
    private const val PAIRS = 3
    private const val SAMPLE_MAX_WIDTH = 1080
  }
}
