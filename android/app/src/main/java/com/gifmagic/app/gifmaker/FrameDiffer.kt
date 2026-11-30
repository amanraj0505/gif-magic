package com.gifmagic.app.gifmaker

/**
 * Inter-frame optimisation for a shared (global) palette: finds the bounding box of pixels that
 * changed versus the frame currently on screen and copies that rectangle, replacing unchanged
 * pixels with the transparent index. Disposal is "do not dispose", so the on-screen canvas is
 * tracked in [canvas].
 *
 * If [palette] is given, pixels whose new colour is within [threshold] (squared RGB distance) of
 * the colour already on screen also count as unchanged. That suppresses dither shimmer on static
 * areas, which is the main thing defeating frame differencing, while the on-screen error stays
 * bounded by the threshold because the comparison is always against what is actually displayed.
 */
class FrameDiffer(
  private val width: Int,
  private val height: Int,
  palette: IntArray? = null,
  threshold: Int = DEFAULT_THRESHOLD,
) {
  private val canvas = ByteArray(width * height)
  private var hasCanvas = false
  // similar[(a shl 8) or b] == true when palette colours a and b are interchangeable.
  private val similar: BooleanArray? = palette?.let { buildSimilarity(it, threshold) }
  val rect = ByteArray(width * height)
  var rx = 0
    private set
  var ry = 0
    private set
  var rw = 0
    private set
  var rh = 0
    private set

  /**
   * Computes the rectangle for [cur]. Returns false for the first frame (caller writes it whole).
   * On return (true), rect/rx/ry/rw/rh describe the sub-image to write with [transparent] index.
   */
  fun diff(cur: ByteArray, transparent: Int): Boolean {
    if (!hasCanvas) {
      System.arraycopy(cur, 0, canvas, 0, width * height)
      hasCanvas = true
      return false
    }
    val w = width
    var top = -1
    var y = 0
    while (y < height) {
      if (!rowSame(cur, y * w, w)) {
        top = y
        break
      }
      y++
    }
    if (top < 0) {
      // Nothing visible changed: a single transparent pixel carries the delay.
      rx = 0; ry = 0; rw = 1; rh = 1
      rect[0] = transparent.toByte()
      return true
    }
    var bottom = height - 1
    while (bottom > top && rowSame(cur, bottom * w, w)) bottom--

    var left = w
    var right = -1
    for (yy in top..bottom) {
      val o = yy * w
      var x = 0
      while (x < left && same(cur[o + x], canvas[o + x])) x++
      if (x < left) left = x
      x = w - 1
      while (x > right && same(cur[o + x], canvas[o + x])) x--
      if (x > right) right = x
    }
    if (right < left) {
      left = 0; right = 0
    }
    rx = left; ry = top; rw = right - left + 1; rh = bottom - top + 1
    val t = transparent.toByte()
    var k = 0
    for (yy in top..bottom) {
      val o = yy * w
      for (x in left..right) {
        val v = cur[o + x]
        val p = canvas[o + x]
        if (same(v, p)) {
          rect[k++] = t
        } else {
          rect[k++] = v
          canvas[o + x] = v
        }
      }
    }
    return true
  }

  private fun same(a: Byte, b: Byte): Boolean {
    if (a == b) return true
    val s = similar ?: return false
    return s[((a.toInt() and 0xFF) shl 8) or (b.toInt() and 0xFF)]
  }

  private fun rowSame(cur: ByteArray, offset: Int, len: Int): Boolean {
    var i = offset
    val end = offset + len
    val s = similar
    if (s == null) {
      while (i < end) {
        if (cur[i] != canvas[i]) return false
        i++
      }
    } else {
      while (i < end) {
        val a = cur[i]
        val b = canvas[i]
        if (a != b && !s[((a.toInt() and 0xFF) shl 8) or (b.toInt() and 0xFF)]) return false
        i++
      }
    }
    return true
  }

  companion object {
    /**
     * Squared RGB distance below which two palette colours are treated as the same (~±8/channel).
     * Tuned with SizeExperimentTest on real footage: 75 saved <1%, 192 saves ~10%, 300 ~20% with
     * visible smearing on slow gradients.
     */
    const val DEFAULT_THRESHOLD = 192

    fun buildSimilarity(palette: IntArray, threshold: Int): BooleanArray {
      val n = palette.size
      val table = BooleanArray(256 * 256)
      for (a in 0 until n) {
        val ar = (palette[a] shr 16) and 0xFF
        val ag = (palette[a] shr 8) and 0xFF
        val ab = palette[a] and 0xFF
        for (b in 0 until n) {
          val dr = ar - ((palette[b] shr 16) and 0xFF)
          val dg = ag - ((palette[b] shr 8) and 0xFF)
          val db = ab - (palette[b] and 0xFF)
          table[(a shl 8) or b] = dr * dr + dg * dg + db * db <= threshold
        }
      }
      return table
    }
  }
}
