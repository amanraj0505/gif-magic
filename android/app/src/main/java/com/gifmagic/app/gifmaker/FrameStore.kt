package com.gifmagic.app.gifmaker

import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile

/**
 * Holds indexed frames that arrive before the writer needs them (reverse / boomerang / worker
 * reordering). Keeps up to [memoryBudgetBytes] in memory and spills the rest to a temp file in
 * fixed-size slots keyed by forward index. Single-threaded (writer stage only).
 */
class FrameStore(
  private val frameBytes: Int,
  private val memoryBudgetBytes: Long,
  private val spillFile: File,
) : Closeable {
  private val memory = HashMap<Int, ByteArray>()
  private val palettes = HashMap<Int, IntArray>()
  private val spilled = HashSet<Int>()
  private val freeArrays = ArrayDeque<ByteArray>()
  private var raf: RandomAccessFile? = null
  private val readBuf = ByteArray(frameBytes)
  private var memoryBytes = 0L

  fun has(index: Int) = memory.containsKey(index) || spilled.contains(index)

  fun put(index: Int, data: ByteArray, palette: IntArray?) {
    if (has(index)) return
    if (palette != null) palettes[index] = palette
    if (memoryBytes + frameBytes <= memoryBudgetBytes) {
      val copy = freeArrays.removeLastOrNull() ?: ByteArray(frameBytes)
      System.arraycopy(data, 0, copy, 0, frameBytes)
      memory[index] = copy
      memoryBytes += frameBytes
    } else {
      val f = raf ?: RandomAccessFile(spillFile, "rw").also { raf = it }
      f.seek(index.toLong() * frameBytes)
      f.write(data, 0, frameBytes)
      spilled.add(index)
    }
  }

  /** Returns the frame data; for spilled frames the returned buffer is reused by the next call. */
  fun get(index: Int): ByteArray {
    memory[index]?.let { return it }
    check(spilled.contains(index)) { "Frame $index not stored" }
    val f = raf!!
    f.seek(index.toLong() * frameBytes)
    f.readFully(readBuf, 0, frameBytes)
    return readBuf
  }

  fun palette(index: Int): IntArray? = palettes[index]

  fun remove(index: Int) {
    memory.remove(index)?.let {
      memoryBytes -= frameBytes
      freeArrays.addLast(it)
    }
    spilled.remove(index)
    palettes.remove(index)
  }

  override fun close() {
    runCatching { raf?.close() }
    raf = null
    spillFile.delete()
    memory.clear()
    freeArrays.clear()
  }
}
