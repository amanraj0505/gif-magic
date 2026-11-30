package com.gifmagic.app.gifmaker

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Not an assertion test: logs output size vs. near-colour threshold for tuning.
 * Opt-in: -Pandroid.testInstrumentationRunnerArguments.experiments=true
 */
@RunWith(AndroidJUnit4::class)
class SizeExperimentTest {
  @Test fun thresholdSweep() {
    assumeTrue(InstrumentationRegistry.getArguments().getString("experiments") == "true")
    val bbb = TestSupport.asset("bbb_360_10s.mp4").absolutePath
    for (dither in listOf(true, false)) for (t in intArrayOf(0, 75, 150, 192, 300)) {
      val r = TestSupport.encode(bbb, 0.0, 5000.0, fps = 15.0, width = 480, colors = 128, dither = dither, nearColorThreshold = t)
      Log.i(Perf.TAG, "SWEEP dither=$dither t=$t bytes=${r.result.bytes} ms=${r.wallMs}")
    }
  }
}
