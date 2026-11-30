package com.gifmagic.app.gifmaker

import java.io.File
import org.json.JSONArray
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Runs the same fixtures as src/lib/__tests__/timeline.test.ts. */
class TimelineTest {
  private fun fixtures(): JSONArray {
    val f = listOf("../../fixtures/timeline.json", "../fixtures/timeline.json", "fixtures/timeline.json")
      .map { File(it) }.first { it.exists() }
    return JSONArray(f.readText())
  }

  private fun JSONArray.ints() = IntArray(length()) { getInt(it) }
  private fun JSONArray.doubles() = DoubleArray(length()) { getDouble(it) }

  @Test fun sharedFixtures() {
    val all = fixtures()
    assertTrue(all.length() > 5)
    for (i in 0 until all.length()) {
      val c = all.getJSONObject(i)
      val name = c.getString("name")
      val plan = Timeline.plan(
        c.getDouble("startMs"), c.getDouble("endMs"), c.getDouble("speed"), c.getDouble("fps"),
        c.getJSONArray("excludedFrames").ints(), Direction.parse(c.getString("direction")),
      )
      val e = c.getJSONObject("expected")
      assertEquals(name, e.getInt("forwardCount"), plan.forwardCount)
      assertArrayEquals(name, e.getJSONArray("forwardTimesMs").doubles(), plan.forwardTimesMs, 1e-9)
      assertArrayEquals(name, e.getJSONArray("outputOrder").ints(), plan.outputOrder)
      assertArrayEquals(name, e.getJSONArray("delaysCs").ints(), plan.delaysCs)
      assertEquals(name, e.getInt("totalCs"), plan.totalDurationCs)
    }
  }

  @Test fun delayRoundingKeepsTotalDuration() {
    for (fps in intArrayOf(5, 10, 12, 15, 20, 25, 30)) {
      val n = fps * 7
      val d = Timeline.delaysCs(n, fps.toDouble())
      assertEquals("fps $fps", 700, d.sum())
      assertTrue(d.all { it >= 2 })
      // Each delay is within 1 cs of the ideal.
      assertTrue(d.all { kotlin.math.abs(it - 100.0 / fps) < 1.0 })
    }
    assertArrayEquals(intArrayOf(7, 6, 7, 7, 6, 7), Timeline.delaysCs(6, 15.0))
  }

  @Test fun neverBelowTwoCentiseconds() {
    assertTrue(Timeline.delaysCs(100, 60.0).all { it >= 2 })
  }

  @Test fun boomerangShape() {
    assertArrayEquals(intArrayOf(0, 1, 2, 3, 2, 1), Timeline.outputOrder(4, IntArray(0), Direction.BOOMERANG))
    assertArrayEquals(intArrayOf(3, 2, 1, 0), Timeline.outputOrder(4, IntArray(0), Direction.REVERSE))
    assertArrayEquals(intArrayOf(0), Timeline.outputOrder(1, IntArray(0), Direction.BOOMERANG))
  }
}
