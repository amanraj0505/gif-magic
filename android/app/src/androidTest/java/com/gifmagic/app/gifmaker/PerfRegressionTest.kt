package com.gifmagic.app.gifmaker

import android.os.Build
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * §6.2 encode budgets. Fails if encode time or peak PSS exceeds budget x tolerance (default 1.2;
 * pass `-e perfTolerance 2.4` for low-end devices, where 2x budgets apply).
 * Results are logged under the GIFMagicPerf tag as a budget table.
 */
@RunWith(AndroidJUnit4::class)
class PerfRegressionTest {
  private val tolerance: Double =
    InstrumentationRegistry.getArguments().getString("perfTolerance")?.toDoubleOrNull() ?: 1.2

  private fun check(label: String, budgetMs: Long, run: TestSupport.Run, pssBudgetMb: Double = 300.0) {
    val pssMb = run.perf.peakPssKb / 1024.0
    val line = "BUDGET | $label | ${run.wallMs} ms (budget $budgetMs) | peak PSS ${"%.0f".format(pssMb)} MB " +
      "(budget ${pssBudgetMb.toInt()}) | ${run.result.width}x${run.result.height} ${run.result.frames} fr " +
      "${run.result.bytes / 1024} KB | ${Build.MODEL} | ${run.perf.toJson()}"
    Log.i(Perf.TAG, line)
    assertTrue("$label: ${run.wallMs} ms > ${budgetMs * tolerance}", run.wallMs <= budgetMs * tolerance)
    assertTrue("$label: PSS $pssMb MB > ${pssBudgetMb * tolerance}", pssMb <= pssBudgetMb * tolerance)
  }

  @Test fun encode5s1080pTo480() {
    val clip = TestSupport.clip1080p5s()
    TestSupport.encode(clip.file.absolutePath, 0.0, 2000.0, width = 240) // warm-up (JIT, codec init)
    check("5s 1080p -> 480px 15fps", 3_000, TestSupport.encode(clip.file.absolutePath, 0.0, 5_000.0, fps = 15.0, width = 480))
  }

  @Test fun encode30s1080pTo480() {
    val clip = TestSupport.clip1080p30s()
    check("30s 1080p -> 480px 15fps", 15_000, TestSupport.encode(clip.file.absolutePath, 0.0, 30_000.0, fps = 15.0, width = 480))
  }

  /**
   * Uses a generated 4K clip, or `-e clip4k /sdcard/Download/some_4k.mp4` when the device encoder
   * can't produce 4K (e.g. the emulator). Skipped if no real 4K source is available.
   */
  @Test fun encode10s4kTo720() {
    val override = InstrumentationRegistry.getArguments().getString("clip4k")
    val path = override ?: TestSupport.clip4k10s().file.absolutePath
    val meta = MediaProbe.probe(TestSupport.context, path)
    Log.i(Perf.TAG, "4K clip: ${meta.width}x${meta.height} ${meta.mime}")
    assumeTrue("no 4K source on this device (got ${meta.width}x${meta.height})", maxOf(meta.width, meta.height) >= 3840)
    check("10s 4K -> 720px 20fps", 15_000, TestSupport.encode(path, 0.0, 10_000.0, fps = 20.0, width = 720, colors = 256))
  }

  /** §M4: compositing a full-size overlay must add < 10 % to encode time (median of 3 each). */
  @Test fun overlayCostUnderTenPercent() {
    val clip = TestSupport.clip1080p5s().file.absolutePath
    val png = TestSupport.overlayPng("ov_cost.png", 480, 270, emptyList(), textish = true)
    TestSupport.encode(clip, 0.0, 2000.0, width = 240) // warm-up
    fun median(overlay: Boolean): Long =
      List(3) { TestSupport.encode(clip, 0.0, 5_000.0, fps = 15.0, width = 480, overlayPath = if (overlay) png.absolutePath else null).wallMs }
        .sorted()[1]
    val plain = median(false)
    val withOverlay = median(true)
    val ratio = withOverlay.toDouble() / plain
    Log.i(Perf.TAG, "BUDGET | overlay compositing | plain $plain ms, overlay $withOverlay ms, ratio ${"%.3f".format(ratio)}")
    assertTrue("overlay adds ${"%.1f".format((ratio - 1) * 100)} %", ratio < 1.10)
  }

  /** §6.2: MP4 10 s → 720 px < 4 s. */
  @Test fun encodeMp4TenSecondsTo720() {
    val clip = TestSupport.clip1080p30s().file.absolutePath
    val meta = MediaProbe.probe(TestSupport.context, clip)
    val spec = ProjectSpec(clip, meta.durationMs, meta.width, meta.height, 0.0, 10_000.0, null, 1.0, Direction.FORWARD, 30.0, IntArray(0), null)
    val stamp = System.nanoTime()
    val perf = Perf(true)
    val t0 = System.currentTimeMillis()
    val r = kotlinx.coroutines.runBlocking(kotlinx.coroutines.Dispatchers.Default) {
      Mp4Job(TestSupport.context, spec, Mp4Options(720, 5_000_000), java.io.File(TestSupport.outDir, "p$stamp.mp4"), java.io.File(TestSupport.outDir, "p$stamp.jpg"), TestSupport.tmpDir, perf, { _, _ -> }).run()
    }
    val ms = System.currentTimeMillis() - t0
    Log.i(Perf.TAG, "BUDGET | MP4 10s 1080p -> 720px | $ms ms (budget 4000) | ${r.width}x${r.height} ${r.frames} fr ${r.bytes / 1024} KB | ${perf.toJson()}")
    assertTrue("MP4 took $ms ms", ms <= 4000 * tolerance)
  }

  /** M6: 5 back-to-back 30 s encodes — no crash, no runaway memory (PSS after the last ≈ after the first). */
  @Test fun fiveBackToBack30sEncodes() {
    val clip = TestSupport.clip1080p30s().file.absolutePath
    val pss = ArrayList<Long>()
    val times = ArrayList<Long>()
    repeat(5) {
      val run = TestSupport.encode(clip, 0.0, 30_000.0, fps = 15.0, width = 480)
      times.add(run.wallMs)
      System.gc()
      Thread.sleep(300)
      pss.add(android.os.Debug.getPss() / 1024)
    }
    Log.i(Perf.TAG, "BUDGET | 5x back-to-back 30s | times $times ms | PSS after each $pss MB")
    assertTrue("memory grew ${pss.last() - pss.first()} MB", pss.last() - pss.first() < 40)
    assertTrue("slowed down: $times", times.last() < times.first() * 1.6)
  }

  @Test fun heaviestEncodeMemory() {
    // 30 s, HD preset (720 px, keep fps -> 30, 256 colors), boomerang to stress the reorder store.
    val clip = TestSupport.clip1080p30s()
    val run = TestSupport.encode(clip.file.absolutePath, 0.0, 30_000.0, fps = 30.0, width = 720, colors = 256, direction = Direction.BOOMERANG)
    check("30s HD boomerang (memory)", 60_000, run)
  }
}
