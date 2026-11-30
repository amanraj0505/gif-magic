package com.gifmagic.app.gifmaker

import android.os.Debug
import android.util.Log
import java.util.concurrent.atomic.AtomicLongArray
import org.json.JSONObject

/**
 * Per-job stage timings. Stages can be accumulated from several threads (workers), so totals for
 * parallel stages are CPU time summed across workers, not wall time.
 */
class Perf(private val enabled: Boolean) {
  private val nanos = AtomicLongArray(STAGES.size)
  private val startNs = System.nanoTime()
  @Volatile var peakPssKb = 0L
    private set
  private var lastPssSampleMs = 0L
  var frames = 0
  var width = 0
  var height = 0
  var source = ""
  var paletteMode = ""
  var workers = 0
  var bytes = 0L

  fun add(stage: Int, ns: Long) {
    nanos.addAndGet(stage, ns)
  }

  inline fun <T> time(stage: Int, block: () -> T): T {
    val t0 = System.nanoTime()
    try {
      return block()
    } finally {
      add(stage, System.nanoTime() - t0)
    }
  }

  /** Samples PSS at most every 500 ms (Debug.getPss is not free). */
  fun samplePss(force: Boolean = false) {
    val now = System.currentTimeMillis()
    if (!force && now - lastPssSampleMs < 500) return
    lastPssSampleMs = now
    val pss = Debug.getPss()
    if (pss > peakPssKb) peakPssKb = pss
  }

  fun toJson(): JSONObject {
    val o = JSONObject()
    val totalMs = (System.nanoTime() - startNs) / 1e6
    o.put("totalMs", round1(totalMs))
    val stages = JSONObject()
    for (i in STAGES.indices) {
      val ms = nanos.get(i) / 1e6
      stages.put(STAGES[i], round1(ms))
    }
    o.put("stagesMs", stages)
    o.put("perFrameMs", if (frames > 0) round1(totalMs / frames) else 0)
    o.put("frames", frames)
    o.put("width", width)
    o.put("height", height)
    o.put("source", source)
    o.put("palette", paletteMode)
    o.put("workers", workers)
    o.put("bytes", bytes)
    o.put("peakPssMb", round1(peakPssKb / 1024.0))
    return o
  }

  fun log(label: String) {
    if (!enabled) return
    Log.i(TAG, "$label ${toJson()}")
  }

  private fun round1(v: Double) = Math.round(v * 10) / 10.0

  companion object {
    const val TAG = "GIFMagicPerf"
    const val PROBE = 0
    const val OPEN = 1
    const val SAMPLE_DECODE = 2
    const val PALETTE = 3
    const val DECODE_TOTAL = 4
    const val FRAME_LATCH = 5
    const val GPU_READBACK = 6
    const val MAP_DITHER = 7
    const val DIFF_LZW = 8
    const val WRITE = 9
    val STAGES = arrayOf(
      "probe", "open", "sampleDecode", "palette", "decodeTotal", "frameLatch",
      "gpuReadback", "mapDither", "diffLzw", "write",
    )
  }
}
