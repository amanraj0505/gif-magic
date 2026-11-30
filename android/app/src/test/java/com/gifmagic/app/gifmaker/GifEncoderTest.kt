package com.gifmagic.app.gifmaker

import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GifEncoderTest {
  private val palette = intArrayOf(0xFF0000, 0x00FF00, 0x0000FF, 0xFFFFFF, 0x000000)

  private fun encode(loopCount: Int, frames: List<ByteArray>, w: Int, h: Int, delays: IntArray): ByteArray {
    val bos = ByteArrayOutputStream()
    val gif = GifEncoder(bos, w, h)
    val transparent = palette.size
    gif.writeHeader(palette, palette.size + 1, loopCount)
    val differ = FrameDiffer(w, h)
    frames.forEachIndexed { i, f ->
      if (differ.diff(f, transparent)) {
        gif.writeFrame(differ.rx, differ.ry, differ.rw, differ.rh, differ.rect, delays[i], transparent, null, 0)
      } else {
        gif.writeFrame(0, 0, w, h, f, delays[i], -1, null, 0)
      }
    }
    gif.finish()
    return bos.toByteArray()
  }

  @Test fun headerLoopExtensionAndTrailer() {
    val w = 4; val h = 3
    val bytes = encode(0, listOf(ByteArray(w * h) { (it % 5).toByte() }), w, h, intArrayOf(7))
    assertEquals("GIF89a", String(bytes, 0, 6, Charsets.US_ASCII))
    assertEquals(w, (bytes[6].toInt() and 0xFF) or (bytes[7].toInt() shl 8))
    assertEquals(h, (bytes[8].toInt() and 0xFF) or (bytes[9].toInt() shl 8))
    // Global table flag set, 8 entries (5 colors + transparent padded to 8).
    assertEquals(0x80, bytes[10].toInt() and 0x80)
    assertEquals(2, bytes[10].toInt() and 7)
    val gif = GifTestDecoder.parse(bytes)
    assertEquals(0, gif.loopCount) // loop forever
    assertTrue(gif.endedWithTrailer)
    assertEquals(0x3B, bytes.last().toInt())
    assertEquals(7, gif.frames[0].delayCs)
  }

  @Test fun loopCountSemantics() {
    val f = listOf(ByteArray(4))
    assertNull("play once => no NETSCAPE block", GifTestDecoder.parse(encode(1, f, 2, 2, intArrayOf(10))).loopCount)
    assertEquals(2, GifTestDecoder.parse(encode(3, f, 2, 2, intArrayOf(10))).loopCount)
  }

  @Test fun frameDiffRoundTripsPixelsExactly() {
    val w = 20; val h = 10
    val f0 = ByteArray(w * h) { (it % 4).toByte() }
    val f1 = f0.copyOf().also { for (y in 2..4) for (x in 5..9) it[y * w + x] = 4 } // small change
    val f2 = f1.copyOf() // identical frame
    val f3 = ByteArray(w * h) { ((it + 1) % 5).toByte() } // full change
    val frames = listOf(f0, f1, f2, f3)
    val gif = GifTestDecoder.parse(encode(0, frames, w, h, intArrayOf(7, 6, 7, 7)))
    assertEquals(4, gif.frames.size)
    // Second frame encodes only the changed bounding box.
    val sub = gif.frames[1]
    assertEquals(5, sub.x); assertEquals(2, sub.y); assertEquals(5, sub.w); assertEquals(3, sub.h)
    // Identical frame is a 1x1 transparent pixel carrying the delay.
    assertEquals(1, gif.frames[2].w * gif.frames[2].h)
    assertEquals(intArrayOf(7, 6, 7, 7).toList(), gif.frames.map { it.delayCs })
    val canvases = GifTestDecoder.render(gif)
    frames.forEachIndexed { i, f ->
      val expected = IntArray(w * h) { palette[f[it].toInt()] }
      assertArrayEquals("frame $i", expected, canvases[i])
    }
  }

  @Test fun nearColorSuppressionKeepsErrorBounded() {
    // Two palette entries 4 apart per channel are "similar"; a frame flipping between them is
    // suppressed (transparent), and every displayed pixel stays within the threshold of the truth.
    val pal = intArrayOf(0x808080, 0x848484, 0xFF0000)
    val w = 16; val h = 8
    val bos = ByteArrayOutputStream()
    val gif = GifEncoder(bos, w, h)
    gif.writeHeader(pal, pal.size + 1, 0)
    val differ = FrameDiffer(w, h, pal)
    val frames = listOf(
      ByteArray(w * h) { 0 },
      ByteArray(w * h) { (it % 2).toByte() }, // dither-like flicker between similar colors
      ByteArray(w * h) { if (it == 20) 2 else (it % 2).toByte() }, // one real change
    )
    frames.forEachIndexed { i, f ->
      if (differ.diff(f, pal.size)) gif.writeFrame(differ.rx, differ.ry, differ.rw, differ.rh, differ.rect, 5, pal.size, null, 0)
      else gif.writeFrame(0, 0, w, h, f, 5, -1, null, 0)
    }
    gif.finish()
    val parsed = GifTestDecoder.parse(bos.toByteArray())
    assertEquals(1, parsed.frames[1].w * parsed.frames[1].h) // flicker fully suppressed
    assertEquals(1, parsed.frames[2].w * parsed.frames[2].h) // only the red pixel
    val canvases = GifTestDecoder.render(parsed)
    frames.forEachIndexed { i, f ->
      for (p in 0 until w * h) {
        val want = pal[f[p].toInt()]
        val got = canvases[i][p]
        val d = (0..2).sumOf { s -> val a = (want shr (s * 8)) and 0xFF; val b = (got shr (s * 8)) and 0xFF; (a - b) * (a - b) }
        assertTrue("frame $i px $p off by $d", d <= FrameDiffer.DEFAULT_THRESHOLD)
      }
    }
  }

  @Test fun localPalettes() {
    val bos = ByteArrayOutputStream()
    val gif = GifEncoder(bos, 2, 2)
    gif.writeHeader(null, 0, 0)
    gif.writeFrame(0, 0, 2, 2, byteArrayOf(0, 1, 1, 0), 10, -1, intArrayOf(0x112233, 0x445566), 2)
    gif.writeFrame(0, 0, 2, 2, byteArrayOf(2, 2, 0, 1), 10, -1, intArrayOf(0x010101, 0x020202, 0x030303), 3)
    gif.finish()
    val parsed = GifTestDecoder.parse(bos.toByteArray())
    assertNull(parsed.globalTable)
    val canvases = GifTestDecoder.render(parsed)
    assertArrayEquals(intArrayOf(0x112233, 0x445566, 0x445566, 0x112233), canvases[0])
    assertArrayEquals(intArrayOf(0x030303, 0x030303, 0x010101, 0x020202), canvases[1])
  }

  @Test fun paletteBits() {
    assertEquals(1, GifEncoder.paletteBits(1))
    assertEquals(1, GifEncoder.paletteBits(2))
    assertEquals(2, GifEncoder.paletteBits(3))
    assertEquals(7, GifEncoder.paletteBits(128))
    assertEquals(8, GifEncoder.paletteBits(129))
    assertEquals(8, GifEncoder.paletteBits(256))
  }
}
