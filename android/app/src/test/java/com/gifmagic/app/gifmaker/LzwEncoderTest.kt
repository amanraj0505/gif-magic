package com.gifmagic.app.gifmaker

import java.io.ByteArrayOutputStream
import java.util.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LzwEncoderTest {
  private fun roundTrip(data: ByteArray, minCodeSize: Int, encoder: LzwEncoder = LzwEncoder()) {
    val bos = ByteArrayOutputStream()
    encoder.encode(data, data.size, minCodeSize, bos)
    val bytes = bos.toByteArray()
    assertEquals(minCodeSize, bytes[0].toInt())
    // Every sub-block must be <= 255 bytes and the stream must end with a terminator.
    val (payload, end) = GifTestDecoder.readSubBlocks(bytes, 1)
    assertEquals("terminator must be the last byte", bytes.size, end)
    val decoded = GifTestDecoder.lzwDecode(minCodeSize, payload, data.size)
    assertArrayEquals(data, decoded)
  }

  @Test fun randomDataAllCodeSizes() {
    val rnd = Random(42)
    for (bits in 2..8) {
      val colors = 1 shl bits
      for (len in intArrayOf(1, 2, 3, 17, 255, 256, 1000, 65_536)) {
        val data = ByteArray(len) { rnd.nextInt(colors).toByte() }
        roundTrip(data, bits)
      }
    }
  }

  @Test fun longRunsExerciseKwKwKAndTableResets() {
    // Large low-entropy + high-entropy mix forces many table-full clears.
    val rnd = Random(7)
    val data = ByteArray(600_000) { i -> if ((i / 5000) % 2 == 0) (i % 3).toByte() else rnd.nextInt(256).toByte() }
    roundTrip(data, 8)
    roundTrip(ByteArray(100_000) { 0 }, 2)
  }

  @Test fun encoderIsReusableAcrossFrames() {
    val enc = LzwEncoder()
    val rnd = Random(1)
    repeat(20) {
      val data = ByteArray(5000 + it * 300) { rnd.nextInt(16).toByte() }
      roundTrip(data, 4, enc)
    }
  }

  @Test fun compressesRepetitiveData() {
    val bos = ByteArrayOutputStream()
    LzwEncoder().encode(ByteArray(100_000), 100_000, 8, bos)
    assertTrue("expected strong compression, got ${bos.size()}", bos.size() < 2_000)
  }
}
