package com.gifmagic.app.gifmaker

import java.io.OutputStream

/**
 * GIF variable-code-size LZW encoder.
 *
 * - Hash table on primitive arrays (open addressing, linear probing), no boxing.
 * - Codes are bit-packed straight into a 255-byte sub-block buffer which is flushed in bulk.
 * - One instance per writer; all buffers are reused across frames.
 */
class LzwEncoder {
  private val keys = IntArray(HASH_SIZE)
  private val values = ShortArray(HASH_SIZE)

  // Sub-block buffer: [0] = length byte, [1..255] = data.
  private val block = ByteArray(256)
  private var blockLen = 0
  private var accum = 0
  private var accumBits = 0
  private lateinit var out: OutputStream

  /** Encodes [len] palette indices from [data] (starting at 0). Writes min code size, sub-blocks and terminator. */
  fun encode(data: ByteArray, len: Int, minCodeSize: Int, out: OutputStream) {
    require(minCodeSize in 2..8) { "minCodeSize must be 2..8" }
    this.out = out
    out.write(minCodeSize)
    blockLen = 0
    accum = 0
    accumBits = 0

    val clearCode = 1 shl minCodeSize
    val eoiCode = clearCode + 1
    val codeMask = clearCode - 1
    var nextCode = eoiCode + 1
    var codeSize = minCodeSize + 1
    clearTable()

    writeCode(clearCode, codeSize)
    if (len == 0) {
      writeCode(eoiCode, codeSize)
      flushBits()
      out.write(0)
      return
    }

    var prefix = data[0].toInt() and codeMask
    var i = 1
    while (i < len) {
      val c = data[i].toInt() and codeMask
      val key = (prefix shl 8) or c
      // Look up (prefix, c).
      var h = hash(key)
      var found = -1
      while (true) {
        val k = keys[h]
        if (k == key) {
          found = values[h].toInt() and 0xFFFF
          break
        }
        if (k == EMPTY) break
        h = (h + 1) and HASH_MASK
      }
      if (found >= 0) {
        prefix = found
      } else {
        writeCode(prefix, codeSize)
        if (nextCode == MAX_CODES) {
          writeCode(clearCode, codeSize)
          nextCode = eoiCode + 1
          codeSize = minCodeSize + 1
          clearTable()
        } else {
          if (nextCode >= (1 shl codeSize)) codeSize++
          keys[h] = key
          values[h] = nextCode.toShort()
          nextCode++
        }
        prefix = c
      }
      i++
    }
    writeCode(prefix, codeSize)
    writeCode(eoiCode, codeSize)
    flushBits()
    out.write(0) // block terminator
  }

  private fun clearTable() {
    java.util.Arrays.fill(keys, EMPTY)
  }

  private fun writeCode(code: Int, size: Int) {
    accum = accum or (code shl accumBits)
    accumBits += size
    while (accumBits >= 8) {
      pushByte(accum and 0xFF)
      accum = accum ushr 8
      accumBits -= 8
    }
  }

  private fun flushBits() {
    if (accumBits > 0) {
      pushByte(accum and 0xFF)
      accum = 0
      accumBits = 0
    }
    flushBlock()
  }

  private fun pushByte(b: Int) {
    blockLen++
    block[blockLen] = b.toByte()
    if (blockLen == 255) flushBlock()
  }

  private fun flushBlock() {
    if (blockLen > 0) {
      block[0] = blockLen.toByte()
      out.write(block, 0, blockLen + 1)
      blockLen = 0
    }
  }

  private fun hash(key: Int): Int = ((key * -0x61c88647) ushr (32 - HASH_BITS)) and HASH_MASK

  companion object {
    private const val MAX_CODES = 4096
    private const val HASH_BITS = 13
    private const val HASH_SIZE = 1 shl HASH_BITS // 8192 slots for <= 4096 entries
    private const val HASH_MASK = HASH_SIZE - 1
    private const val EMPTY = -1
  }
}
