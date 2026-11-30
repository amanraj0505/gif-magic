package com.gifmagic.app.gifmaker

import java.io.ByteArrayOutputStream

/** Minimal reference GIF decoder for tests (independent of the encoder's code paths). */
object GifTestDecoder {
  /** Standard GIF LZW decode of concatenated sub-block data. */
  fun lzwDecode(minCodeSize: Int, data: ByteArray, expectedLen: Int): ByteArray {
    val out = ByteArrayOutputStream(expectedLen)
    val clear = 1 shl minCodeSize
    val eoi = clear + 1
    var codeSize = minCodeSize + 1
    var next = eoi + 1
    val prefix = IntArray(4096)
    val suffix = IntArray(4096)
    val length = IntArray(4096)
    for (i in 0 until clear) { prefix[i] = -1; suffix[i] = i; length[i] = 1 }
    var prev = -1
    var bitPos = 0
    val totalBits = data.size * 8
    val stack = IntArray(4097)
    fun emit(code: Int): Int {
      var c = code
      var sp = 0
      while (c >= 0) { stack[sp++] = suffix[c]; c = prefix[c] }
      val first = stack[sp - 1]
      while (sp > 0) out.write(stack[--sp])
      return first
    }
    while (bitPos + codeSize <= totalBits) {
      var code = 0
      for (b in 0 until codeSize) {
        val bit = (data[(bitPos + b) shr 3].toInt() shr ((bitPos + b) and 7)) and 1
        code = code or (bit shl b)
      }
      bitPos += codeSize
      if (code == clear) { codeSize = minCodeSize + 1; next = eoi + 1; prev = -1; continue }
      if (code == eoi) break
      if (prev < 0) { emit(code); prev = code; continue }
      val first: Int
      if (code < next) {
        first = emit(code)
        if (next < 4096) { prefix[next] = prev; suffix[next] = first; length[next] = length[prev] + 1; next++ }
      } else {
        require(code == next) { "Bad LZW code $code (next=$next)" }
        // KwKwK case
        var c = prev
        while (prefix[c] >= 0) c = prefix[c]
        first = suffix[c]
        prefix[next] = prev; suffix[next] = first; length[next] = length[prev] + 1; next++
        emit(code)
      }
      if (next == (1 shl codeSize) && codeSize < 12) codeSize++
      prev = code
    }
    return out.toByteArray()
  }

  /** Reads sub-blocks starting at [pos]; returns (data, newPos). Asserts each block <= 255. */
  fun readSubBlocks(b: ByteArray, start: Int): Pair<ByteArray, Int> {
    var pos = start
    val out = ByteArrayOutputStream()
    while (true) {
      val len = b[pos++].toInt() and 0xFF
      if (len == 0) break
      out.write(b, pos, len)
      pos += len
    }
    return out.toByteArray() to pos
  }

  class Frame(val x: Int, val y: Int, val w: Int, val h: Int, val delayCs: Int, val transparent: Int, val indices: ByteArray, val localTable: IntArray?)
  class Gif(val width: Int, val height: Int, val globalTable: IntArray?, val loopCount: Int?, val frames: List<Frame>, val endedWithTrailer: Boolean)

  fun parse(b: ByteArray): Gif {
    require(String(b, 0, 6, Charsets.US_ASCII) == "GIF89a") { "bad header" }
    fun u16(p: Int) = (b[p].toInt() and 0xFF) or ((b[p + 1].toInt() and 0xFF) shl 8)
    val w = u16(6); val h = u16(8)
    val packed = b[10].toInt() and 0xFF
    var pos = 13
    var global: IntArray? = null
    if (packed and 0x80 != 0) {
      val n = 1 shl ((packed and 7) + 1)
      global = IntArray(n) { ((b[pos + it * 3].toInt() and 0xFF) shl 16) or ((b[pos + it * 3 + 1].toInt() and 0xFF) shl 8) or (b[pos + it * 3 + 2].toInt() and 0xFF) }
      pos += n * 3
    }
    var loop: Int? = null
    val frames = ArrayList<Frame>()
    var delay = 0
    var transparent = -1
    var trailer = false
    while (pos < b.size) {
      when (b[pos].toInt() and 0xFF) {
        0x21 -> {
          val label = b[pos + 1].toInt() and 0xFF
          if (label == 0xF9) {
            val p = b[pos + 3].toInt() and 0xFF
            delay = u16(pos + 4)
            transparent = if (p and 1 != 0) b[pos + 6].toInt() and 0xFF else -1
            require(b[pos + 7].toInt() == 0)
            pos += 8
          } else if (label == 0xFF) {
            val id = String(b, pos + 3, 11, Charsets.US_ASCII)
            if (id == "NETSCAPE2.0") loop = u16(pos + 16)
            pos = readSubBlocks(b, pos + 14).second
          } else {
            pos = readSubBlocks(b, pos + 2).second
          }
        }
        0x2C -> {
          val x = u16(pos + 1); val y = u16(pos + 3); val fw = u16(pos + 5); val fh = u16(pos + 7)
          val p = b[pos + 9].toInt() and 0xFF
          pos += 10
          var local: IntArray? = null
          if (p and 0x80 != 0) {
            val n = 1 shl ((p and 7) + 1)
            local = IntArray(n) { ((b[pos + it * 3].toInt() and 0xFF) shl 16) or ((b[pos + it * 3 + 1].toInt() and 0xFF) shl 8) or (b[pos + it * 3 + 2].toInt() and 0xFF) }
            pos += n * 3
          }
          val minCode = b[pos++].toInt() and 0xFF
          val (data, np) = readSubBlocks(b, pos)
          pos = np
          frames.add(Frame(x, y, fw, fh, delay, transparent, lzwDecode(minCode, data, fw * fh), local))
          delay = 0; transparent = -1
        }
        0x3B -> { trailer = true; pos++; break }
        else -> error("unexpected block 0x${Integer.toHexString(b[pos].toInt() and 0xFF)} at $pos")
      }
    }
    return Gif(w, h, global, loop, frames, trailer && pos == b.size)
  }

  /** Composites frames (disposal = keep) and returns RGB canvases per frame. */
  fun render(gif: Gif): List<IntArray> {
    val canvas = IntArray(gif.width * gif.height)
    val out = ArrayList<IntArray>()
    for (f in gif.frames) {
      val table = f.localTable ?: gif.globalTable!!
      for (yy in 0 until f.h) for (xx in 0 until f.w) {
        val idx = f.indices[yy * f.w + xx].toInt() and 0xFF
        if (idx == f.transparent) continue
        canvas[(f.y + yy) * gif.width + f.x + xx] = table[idx]
      }
      out.add(canvas.copyOf())
    }
    return out
  }
}
