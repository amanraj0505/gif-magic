package com.gifmagic.app.gifmaker

/**
 * Maps an RGBA frame to palette indices, optionally with serpentine Floyd–Steinberg dithering.
 * One instance per worker thread: the two error rows are reused across frames.
 */
class Dither(maxWidth: Int) {
  // Errors are stored x16 (FS weights 7/3/5/1 over 16), per channel, with a 1-pixel border.
  private var cur = IntArray((maxWidth + 2) * 3)
  private var next = IntArray((maxWidth + 2) * 3)

  fun map(rgba: ByteArray, w: Int, h: Int, mapper: ColorMapper, dither: Boolean, out: ByteArray) {
    if (!dither) {
      mapPlain(rgba, w * h, mapper, out)
      return
    }
    if (cur.size < (w + 2) * 3) {
      cur = IntArray((w + 2) * 3)
      next = IntArray((w + 2) * 3)
    }
    java.util.Arrays.fill(cur, 0)
    java.util.Arrays.fill(next, 0)
    for (y in 0 until h) {
      val ltr = (y and 1) == 0
      val row = y * w
      var x = if (ltr) 0 else w - 1
      val dx = if (ltr) 1 else -1
      var n = 0
      while (n < w) {
        val p = row + x
        val o = p * 4
        val e = (x + 1) * 3
        var r = (rgba[o].toInt() and 0xFF) + ((cur[e] + 8) shr 4)
        var g = (rgba[o + 1].toInt() and 0xFF) + ((cur[e + 1] + 8) shr 4)
        var b = (rgba[o + 2].toInt() and 0xFF) + ((cur[e + 2] + 8) shr 4)
        if (r < 0) r = 0 else if (r > 255) r = 255
        if (g < 0) g = 0 else if (g > 255) g = 255
        if (b < 0) b = 0 else if (b > 255) b = 255
        val idx = mapper.nearest(r, g, b)
        out[p] = idx.toByte()
        // Slightly damped error (x 15/16 overall) keeps noise and temporal flicker down.
        val er = (r - mapper.red(idx)) * 15 / 16
        val eg = (g - mapper.green(idx)) * 15 / 16
        val eb = (b - mapper.blue(idx)) * 15 / 16
        // Forward neighbour (same row) gets 7/16, below-back 3/16, below 5/16, below-forward 1/16.
        val fwd = e + dx * 3
        val back = e - dx * 3
        cur[fwd] += er * 7
        cur[fwd + 1] += eg * 7
        cur[fwd + 2] += eb * 7
        next[back] += er * 3
        next[back + 1] += eg * 3
        next[back + 2] += eb * 3
        next[e] += er * 5
        next[e + 1] += eg * 5
        next[e + 2] += eb * 5
        next[fwd] += er
        next[fwd + 1] += eg
        next[fwd + 2] += eb
        x += dx
        n++
      }
      val t = cur
      cur = next
      next = t
      java.util.Arrays.fill(next, 0, (w + 2) * 3, 0)
    }
  }

  private fun mapPlain(rgba: ByteArray, count: Int, mapper: ColorMapper, out: ByteArray) {
    var o = 0
    for (p in 0 until count) {
      out[p] = mapper.nearest(
        rgba[o].toInt() and 0xFF,
        rgba[o + 1].toInt() and 0xFF,
        rgba[o + 2].toInt() and 0xFF,
      ).toByte()
      o += 4
    }
  }
}
