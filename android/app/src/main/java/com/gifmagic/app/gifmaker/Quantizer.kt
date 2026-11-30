package com.gifmagic.app.gifmaker

/**
 * Color histogram over 5-bit-per-channel bins (32x32x32), accumulating exact color sums per bin
 * so reduced colors are true averages rather than bin centers.
 */
class ColorHistogram {
  val counts = IntArray(BINS)
  val rSum = LongArray(BINS)
  val gSum = LongArray(BINS)
  val bSum = LongArray(BINS)

  /** Adds every [step]-th pixel of an RGBA byte buffer (w*h*4 bytes). */
  fun addRgba(rgba: ByteArray, pixelCount: Int, step: Int = 1) {
    var p = 0
    val stride = step * 4
    val end = pixelCount * 4
    while (p < end) {
      val r = rgba[p].toInt() and 0xFF
      val g = rgba[p + 1].toInt() and 0xFF
      val b = rgba[p + 2].toInt() and 0xFF
      val bin = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (b shr 3)
      counts[bin]++
      rSum[bin] += r.toLong()
      gSum[bin] += g.toLong()
      bSum[bin] += b.toLong()
      p += stride
    }
  }

  fun clear() {
    counts.fill(0)
    rSum.fill(0)
    gSum.fill(0)
    bSum.fill(0)
  }

  companion object {
    const val BINS = 32 * 32 * 32
  }
}

/**
 * Octree quantizer (depth 5) built from a [ColorHistogram], reduced bottom-up by merging the
 * least-populated nodes first, then refined with a couple of weighted k-means passes over the
 * histogram bins. All storage is primitive arrays.
 */
object Quantizer {
  private const val DEPTH = 5
  // Max nodes: 1 + 8 + 64 + 512 + 4096 inner + 32768 leaves.
  private const val MAX_NODES = 1 + 8 + 64 + 512 + 4096 + 32768

  /** Returns a palette (packed 0xRRGGBB) with at most [maxColors] entries. */
  fun buildPalette(hist: ColorHistogram, maxColors: Int, refineIterations: Int = 2): IntArray {
    require(maxColors in 2..256) { "maxColors must be 2..256" }
    val child = IntArray(MAX_NODES * 8) { -1 }
    val count = LongArray(MAX_NODES)
    val rs = LongArray(MAX_NODES)
    val gs = LongArray(MAX_NODES)
    val bs = LongArray(MAX_NODES)
    val level = ByteArray(MAX_NODES)
    val isLeaf = BooleanArray(MAX_NODES)
    var nodeCount = 1 // root = 0
    var leafCount = 0

    // Insert each non-empty bin as a depth-5 leaf.
    for (bin in 0 until ColorHistogram.BINS) {
      val c = hist.counts[bin]
      if (c == 0) continue
      val r5 = bin shr 10
      val g5 = (bin shr 5) and 31
      val b5 = bin and 31
      var node = 0
      count[0] += c.toLong()
      for (l in 0 until DEPTH) {
        val shift = DEPTH - 1 - l
        val ci = (((r5 shr shift) and 1) shl 2) or (((g5 shr shift) and 1) shl 1) or ((b5 shr shift) and 1)
        var next = child[node * 8 + ci]
        if (next < 0) {
          next = nodeCount++
          child[node * 8 + ci] = next
          level[next] = (l + 1).toByte()
        }
        node = next
        count[node] += c.toLong()
        rs[node] += hist.rSum[bin]
        gs[node] += hist.gSum[bin]
        bs[node] += hist.bSum[bin]
      }
      if (!isLeaf[node]) {
        isLeaf[node] = true
        leafCount++
      }
    }
    if (leafCount == 0) return intArrayOf(0x000000, 0xFFFFFF)

    // Reduce: for each level from deepest inner level upwards, merge nodes with fewest pixels first.
    var lvl = DEPTH - 1
    while (leafCount > maxColors && lvl >= 0) {
      // Gather inner nodes at this level.
      var n = 0
      for (i in 0 until nodeCount) if (level[i].toInt() == lvl && !isLeaf[i]) n++
      val ids = IntArray(n)
      val keys = LongArray(n)
      var k = 0
      for (i in 0 until nodeCount) {
        if (level[i].toInt() == lvl && !isLeaf[i]) {
          ids[k] = i
          keys[k] = count[i]
          k++
        }
      }
      sortByKey(ids, keys)
      var j = 0
      while (j < n && leafCount > maxColors) {
        val node = ids[j]
        var children = 0
        for (c in 0 until 8) {
          val ch = child[node * 8 + c]
          if (ch >= 0 && isLeaf[ch]) children++
        }
        if (children > 0) {
          for (c in 0 until 8) {
            val ch = child[node * 8 + c]
            if (ch >= 0) {
              isLeaf[ch] = false
              child[node * 8 + c] = -1
            }
          }
          isLeaf[node] = true
          leafCount -= children - 1
        }
        j++
      }
      lvl--
    }

    // Collect leaf colors (weighted means).
    val pr = IntArray(leafCount)
    val pg = IntArray(leafCount)
    val pb = IntArray(leafCount)
    var pc = 0
    for (i in 0 until nodeCount) {
      if (isLeaf[i] && count[i] > 0 && pc < leafCount) {
        pr[pc] = (rs[i] / count[i]).toInt()
        pg[pc] = (gs[i] / count[i]).toInt()
        pb[pc] = (bs[i] / count[i]).toInt()
        pc++
      }
    }
    val size = pc.coerceAtMost(maxColors)
    refine(hist, pr, pg, pb, size, refineIterations)
    return IntArray(size) { (pr[it] shl 16) or (pg[it] shl 8) or pb[it] }
  }

  /** Weighted k-means (Lloyd) over histogram bins, starting from the octree palette. */
  private fun refine(hist: ColorHistogram, pr: IntArray, pg: IntArray, pb: IntArray, size: Int, iterations: Int) {
    if (iterations <= 0 || size < 2) return
    val accR = LongArray(size)
    val accG = LongArray(size)
    val accB = LongArray(size)
    val accN = LongArray(size)
    repeat(iterations) {
      accR.fill(0); accG.fill(0); accB.fill(0); accN.fill(0)
      for (bin in 0 until ColorHistogram.BINS) {
        val c = hist.counts[bin]
        if (c == 0) continue
        val r = (hist.rSum[bin] / c).toInt()
        val g = (hist.gSum[bin] / c).toInt()
        val b = (hist.bSum[bin] / c).toInt()
        var best = 0
        var bestD = Int.MAX_VALUE
        for (i in 0 until size) {
          val dr = r - pr[i]
          val dg = g - pg[i]
          val db = b - pb[i]
          val d = dr * dr * 2 + dg * dg * 4 + db * db * 3
          if (d < bestD) {
            bestD = d
            best = i
          }
        }
        accR[best] += hist.rSum[bin]
        accG[best] += hist.gSum[bin]
        accB[best] += hist.bSum[bin]
        accN[best] += c.toLong()
      }
      for (i in 0 until size) {
        if (accN[i] > 0) {
          pr[i] = (accR[i] / accN[i]).toInt()
          pg[i] = (accG[i] / accN[i]).toInt()
          pb[i] = (accB[i] / accN[i]).toInt()
        }
      }
    }
  }

  /** Mean squared error (per channel, unweighted) of histogram colors mapped to [mapper]'s palette. */
  fun meanError(hist: ColorHistogram, mapper: ColorMapper): Double {
    var err = 0.0
    var n = 0L
    for (bin in 0 until ColorHistogram.BINS) {
      val c = hist.counts[bin]
      if (c == 0) continue
      val r = (hist.rSum[bin] / c).toInt()
      val g = (hist.gSum[bin] / c).toInt()
      val b = (hist.bSum[bin] / c).toInt()
      val idx = mapper.nearestExact(r, g, b)
      val p = mapper.palette[idx]
      val dr = r - ((p shr 16) and 0xFF)
      val dg = g - ((p shr 8) and 0xFF)
      val db = b - (p and 0xFF)
      err += (dr * dr + dg * dg + db * db).toDouble() / 3.0 * c
      n += c
    }
    return if (n == 0L) 0.0 else err / n
  }

  private fun sortByKey(ids: IntArray, keys: LongArray) {
    // Insertion sort is too slow for ~4k entries worst case; use a simple index sort via shell sort.
    var gap = ids.size / 2
    while (gap > 0) {
      for (i in gap until ids.size) {
        val k = keys[i]
        val id = ids[i]
        var j = i
        while (j >= gap && keys[j - gap] > k) {
          keys[j] = keys[j - gap]
          ids[j] = ids[j - gap]
          j -= gap
        }
        keys[j] = k
        ids[j] = id
      }
      gap /= 2
    }
  }
}

/**
 * Maps RGB to the nearest palette index via a lazily filled 32x32x32 lookup table.
 * Safe to share between worker threads: concurrent fills compute identical values.
 */
class ColorMapper(val palette: IntArray) {
  val size = palette.size
  private val pr = IntArray(size) { (palette[it] shr 16) and 0xFF }
  private val pg = IntArray(size) { (palette[it] shr 8) and 0xFF }
  private val pb = IntArray(size) { palette[it] and 0xFF }
  private val lut = IntArray(32 * 32 * 32).also { it.fill(-1) }

  fun nearest(r: Int, g: Int, b: Int): Int {
    val key = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (b shr 3)
    val cached = lut[key]
    if (cached >= 0) return cached
    val idx = nearestExact((r and 0xF8) or 4, (g and 0xF8) or 4, (b and 0xF8) or 4)
    lut[key] = idx
    return idx
  }

  fun nearestExact(r: Int, g: Int, b: Int): Int {
    var best = 0
    var bestD = Int.MAX_VALUE
    for (i in 0 until size) {
      val dr = r - pr[i]
      val dg = g - pg[i]
      val db = b - pb[i]
      val d = dr * dr * 2 + dg * dg * 4 + db * db * 3
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  fun red(i: Int) = pr[i]
  fun green(i: Int) = pg[i]
  fun blue(i: Int) = pb[i]
}
