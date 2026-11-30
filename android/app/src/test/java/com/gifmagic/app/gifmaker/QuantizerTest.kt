package com.gifmagic.app.gifmaker

import java.util.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class QuantizerTest {
  private fun rgba(colors: IntArray): ByteArray {
    val b = ByteArray(colors.size * 4)
    colors.forEachIndexed { i, c ->
      b[i * 4] = (c shr 16).toByte(); b[i * 4 + 1] = (c shr 8).toByte(); b[i * 4 + 2] = c.toByte(); b[i * 4 + 3] = -1
    }
    return b
  }

  @Test fun paletteNeverExceedsMaxColors() {
    val rnd = Random(3)
    val px = IntArray(200_000) { rnd.nextInt(0xFFFFFF) }
    val hist = ColorHistogram().apply { addRgba(rgba(px), px.size) }
    for (max in intArrayOf(2, 16, 31, 32, 63, 64, 127, 128, 255, 256)) {
      val pal = Quantizer.buildPalette(hist, max)
      assertTrue("max=$max got ${pal.size}", pal.size in 1..max)
    }
  }

  @Test fun fewColorsAreReproducedExactly() {
    val colors = intArrayOf(0xFF0000, 0x00FF00, 0x0000FF, 0x123456, 0xFFFFFF)
    val px = IntArray(10_000) { colors[it % colors.size] }
    val hist = ColorHistogram().apply { addRgba(rgba(px), px.size) }
    val pal = Quantizer.buildPalette(hist, 64)
    assertEquals(colors.size, pal.size)
    assertEquals(colors.toSet(), pal.toSet())
    val mapper = ColorMapper(pal)
    for (c in colors) assertEquals(c, pal[mapper.nearest(c shr 16 and 0xFF, c shr 8 and 0xFF, c and 0xFF)])
    assertEquals(0.0, Quantizer.meanError(hist, mapper), 1e-9)
  }

  @Test fun gradientErrorIsSmall() {
    val px = IntArray(256 * 64) { val x = it % 256; (x shl 16) or (x shl 8) or x }
    val hist = ColorHistogram().apply { addRgba(rgba(px), px.size) }
    val pal = Quantizer.buildPalette(hist, 64)
    val err = Quantizer.meanError(hist, ColorMapper(pal))
    assertTrue("gray ramp MSE should be tiny with 64 colors, was $err", err < 4.0)
  }

  @Test fun ditherProducesValidIndices() {
    val rnd = Random(9)
    val w = 64; val h = 48
    val px = IntArray(w * h) { rnd.nextInt(0xFFFFFF) }
    val data = rgba(px)
    val hist = ColorHistogram().apply { addRgba(data, px.size) }
    val pal = Quantizer.buildPalette(hist, 16)
    val mapper = ColorMapper(pal)
    val out = ByteArray(w * h)
    Dither(w).map(data, w, h, mapper, true, out)
    assertTrue(out.all { (it.toInt() and 0xFF) < pal.size })
    Dither(w).map(data, w, h, mapper, false, out)
    assertTrue(out.all { (it.toInt() and 0xFF) < pal.size })
  }
}
