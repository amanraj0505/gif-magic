package com.gifmagic.app.gifmaker

import kotlin.math.floor

/**
 * Pure timeline derivation shared (in spirit and in fixtures) with `src/lib/timeline.ts`.
 * Any change here must be mirrored there; both are tested against the same fixtures.
 */
enum class Direction(val wire: String) {
  FORWARD("forward"),
  REVERSE("reverse"),
  BOOMERANG("boomerang");

  companion object {
    fun parse(value: String): Direction =
      entries.firstOrNull { it.wire == value }
        ?: throw IllegalArgumentException("Unknown direction: $value")
  }
}

class TimelinePlan(
  /** Source time (ms) of every frame in the forward list, including excluded ones. */
  val forwardTimesMs: DoubleArray,
  /** Forward indices in output order (after exclusion and direction). */
  val outputOrder: IntArray,
  /** GIF delays in centiseconds, one per output frame. */
  val delaysCs: IntArray,
  /** Which forward indices are actually used by the output. */
  val used: BooleanArray,
) {
  val forwardCount: Int get() = forwardTimesMs.size
  val outputCount: Int get() = outputOrder.size
  val totalDurationCs: Int get() = delaysCs.sum()
}

object Timeline {
  private const val EPS = 1e-9

  /** Number of forward frames: floor(((end - start) / speed) * fps / 1000), at least 1. */
  fun forwardFrameCount(startMs: Double, endMs: Double, speed: Double, fps: Double): Int {
    val span = endMs - startMs
    if (span <= 0.0) return 1
    val n = floor((span / speed) * fps / 1000.0 + EPS).toInt()
    return if (n < 1) 1 else n
  }

  fun forwardTimeMs(startMs: Double, index: Int, speed: Double, fps: Double): Double =
    startMs + index * (1000.0 / fps) * speed

  /** Output order of forward indices after exclusion and direction. */
  fun outputOrder(forwardCount: Int, excluded: IntArray, direction: Direction): IntArray {
    val isExcluded = BooleanArray(forwardCount)
    for (e in excluded) if (e in 0 until forwardCount) isExcluded[e] = true
    var kept = 0
    for (i in 0 until forwardCount) if (!isExcluded[i]) kept++
    // Never produce an empty GIF: if everything is excluded, keep the first frame.
    if (kept == 0) {
      isExcluded[0] = false
      kept = 1
    }
    val list = IntArray(kept)
    var k = 0
    for (i in 0 until forwardCount) if (!isExcluded[i]) list[k++] = i

    return when (direction) {
      Direction.FORWARD -> list
      Direction.REVERSE -> IntArray(kept) { list[kept - 1 - it] }
      Direction.BOOMERANG -> {
        // list + reverse(list without first and last)
        val inner = if (kept > 2) kept - 2 else 0
        val out = IntArray(kept + inner)
        System.arraycopy(list, 0, out, 0, kept)
        for (j in 0 until inner) out[kept + j] = list[kept - 2 - j]
        out
      }
    }
  }

  /**
   * Delays in centiseconds with accumulated rounding so the total duration stays correct,
   * e.g. 15 fps -> 7,6,7,7,6,7... Never below 2 cs.
   */
  fun delaysCs(count: Int, fps: Double): IntArray {
    val out = IntArray(count)
    val per = 100.0 / fps
    var prev = 0L
    for (k in 0 until count) {
      val next = floor((k + 1) * per + 0.5).toLong()
      val d = (next - prev).toInt()
      out[k] = if (d < 2) 2 else d
      prev = next
    }
    return out
  }

  fun plan(
    startMs: Double,
    endMs: Double,
    speed: Double,
    fps: Double,
    excluded: IntArray,
    direction: Direction,
  ): TimelinePlan {
    val n = forwardFrameCount(startMs, endMs, speed, fps)
    val times = DoubleArray(n) { forwardTimeMs(startMs, it, speed, fps) }
    val order = outputOrder(n, excluded, direction)
    val used = BooleanArray(n)
    for (i in order) used[i] = true
    return TimelinePlan(times, order, delaysCs(order.size, fps), used)
  }
}
