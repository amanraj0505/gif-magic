package com.gifmagic.app.gifmaker

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameStoreTest {
  @Test fun spillsBeyondBudgetAndReadsBack() {
    val spill = File.createTempFile("spill", ".bin")
    val frame = 1000
    FrameStore(frame, memoryBudgetBytes = 3L * frame, spillFile = spill).use { store ->
      for (i in 0 until 10) store.put(i, ByteArray(frame) { i.toByte() }, null)
      for (i in 9 downTo 0) {
        assertTrue(store.has(i))
        assertArrayEquals(ByteArray(frame) { i.toByte() }, store.get(i).copyOf(frame))
        store.remove(i)
        assertFalse(store.has(i))
      }
    }
    assertFalse("spill file deleted on close", spill.exists())
  }
}
