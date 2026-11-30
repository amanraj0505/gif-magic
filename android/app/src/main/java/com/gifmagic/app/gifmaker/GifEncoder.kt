package com.gifmagic.app.gifmaker

import java.io.OutputStream

/**
 * GIF89a stream writer: header, logical screen descriptor, optional global color table,
 * NETSCAPE2.0 loop extension, per-frame graphic control extension + image descriptor
 * (+ optional local color table) + LZW data, and trailer.
 *
 * Palettes are packed RGB ints (0xRRGGBB). Tables are padded to a power of two.
 */
class GifEncoder(
  private val out: OutputStream,
  val width: Int,
  val height: Int,
) {
  private val lzw = LzwEncoder()
  private val tableBuf = ByteArray(256 * 3)
  private var globalBits = 0
  private var finished = false

  /**
   * @param globalPalette RGB colors, or null for no global table (local palettes per frame).
   * @param globalSize number of entries the table must hold (colors + reserved transparent index).
   * @param loopCount 0 = loop forever, 1 = play once (no loop extension), N = play N times.
   */
  fun writeHeader(globalPalette: IntArray?, globalSize: Int, loopCount: Int) {
    require(width in 1..65535 && height in 1..65535) { "Bad GIF dimensions" }
    out.write(HEADER)
    writeShort(width)
    writeShort(height)
    if (globalPalette != null) {
      globalBits = paletteBits(globalSize)
      // global table flag | color resolution (8 bits) | table size
      out.write(0x80 or (7 shl 4) or (globalBits - 1))
    } else {
      out.write(0x70)
    }
    out.write(0) // background color index
    out.write(0) // pixel aspect ratio
    if (globalPalette != null) writeColorTable(globalPalette, globalBits)

    if (loopCount != 1) {
      val repeats = if (loopCount <= 0) 0 else (loopCount - 1).coerceAtMost(65535)
      out.write(0x21)
      out.write(0xFF)
      out.write(11)
      out.write(NETSCAPE)
      out.write(3)
      out.write(1)
      writeShort(repeats)
      out.write(0)
    }
  }

  /**
   * Writes one image. [indices] holds w*h palette indices for the rectangle (x, y, w, h).
   * @param transparentIndex palette index treated as transparent, or -1.
   * @param localPalette per-frame palette (RGB), or null to use the global table.
   */
  fun writeFrame(
    x: Int,
    y: Int,
    w: Int,
    h: Int,
    indices: ByteArray,
    delayCs: Int,
    transparentIndex: Int,
    localPalette: IntArray?,
    localSize: Int,
  ) {
    // Graphic control extension.
    out.write(0x21)
    out.write(0xF9)
    out.write(4)
    val transparentFlag = if (transparentIndex >= 0) 1 else 0
    out.write((DISPOSAL_KEEP shl 2) or transparentFlag)
    writeShort(delayCs.coerceIn(0, 65535))
    out.write(if (transparentIndex >= 0) transparentIndex else 0)
    out.write(0)

    // Image descriptor.
    out.write(0x2C)
    writeShort(x)
    writeShort(y)
    writeShort(w)
    writeShort(h)
    val bits: Int
    if (localPalette != null) {
      bits = paletteBits(localSize)
      out.write(0x80 or (bits - 1))
      writeColorTable(localPalette, bits)
    } else {
      check(globalBits > 0) { "No global palette and no local palette" }
      bits = globalBits
      out.write(0)
    }
    lzw.encode(indices, w * h, if (bits < 2) 2 else bits, out)
  }

  fun finish() {
    if (!finished) {
      out.write(0x3B)
      out.flush()
      finished = true
    }
  }

  private fun writeColorTable(palette: IntArray, bits: Int) {
    val entries = 1 shl bits
    java.util.Arrays.fill(tableBuf, 0, entries * 3, 0)
    val n = if (palette.size < entries) palette.size else entries
    var o = 0
    for (i in 0 until n) {
      val c = palette[i]
      tableBuf[o] = (c shr 16).toByte()
      tableBuf[o + 1] = (c shr 8).toByte()
      tableBuf[o + 2] = c.toByte()
      o += 3
    }
    out.write(tableBuf, 0, entries * 3)
  }

  private fun writeShort(v: Int) {
    out.write(v and 0xFF)
    out.write((v shr 8) and 0xFF)
  }

  companion object {
    private val HEADER = "GIF89a".toByteArray(Charsets.US_ASCII)
    private val NETSCAPE = "NETSCAPE2.0".toByteArray(Charsets.US_ASCII)
    const val DISPOSAL_KEEP = 1

    /** Bits needed for a color table holding [size] entries (1..8). */
    fun paletteBits(size: Int): Int {
      var bits = 1
      while ((1 shl bits) < size && bits < 8) bits++
      return bits
    }
  }
}
