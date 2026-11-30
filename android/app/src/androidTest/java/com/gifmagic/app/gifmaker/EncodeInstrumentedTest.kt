package com.gifmagic.app.gifmaker

import android.graphics.ImageDecoder
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class EncodeInstrumentedTest {
  private val bbb get() = TestSupport.asset("bbb_360_10s.mp4").absolutePath

  private fun parse(r: EncodeResult): GifTestDecoder.Gif = GifTestDecoder.parse(File(r.path).readBytes())

  private fun checkDecodable(r: EncodeResult) {
    val src = ImageDecoder.createSource(File(r.path))
    var w = 0
    var h = 0
    ImageDecoder.decodeDrawable(src) { _, info, _ -> w = info.size.width; h = info.size.height }
    assertEquals(r.width, w)
    assertEquals(r.height, h)
  }

  @Test fun forwardEncodeHasExpectedFramesAndSize() {
    val run = TestSupport.encode(bbb, 1000.0, 4000.0, fps = 15.0, width = 320)
    val r = run.result
    assertEquals("GL path expected", "gl", run.perf.source)
    val plan = Timeline.plan(1000.0, 4000.0, 1.0, 15.0, IntArray(0), Direction.FORWARD)
    assertEquals(plan.outputCount, r.frames)
    assertEquals(320, r.width)
    assertEquals(180, r.height) // 640x360 source
    val gif = parse(r)
    assertEquals(r.frames, gif.frames.size)
    assertEquals(0, gif.loopCount)
    assertTrue(gif.endedWithTrailer)
    assertEquals(plan.delaysCs.toList(), gif.frames.map { it.delayCs })
    checkDecodable(r)
    assertTrue(File(r.posterPath).length() > 0)
  }

  @Test fun reverseAndBoomerangReorderFrames() {
    val runs = listOf(Direction.FORWARD, Direction.REVERSE, Direction.BOOMERANG).map {
      TestSupport.encode(bbb, 0.0, 2000.0, fps = 10.0, width = 160, direction = it)
    }
    runs.forEach { assertEquals("GL path expected", "gl", it.perf.source) }
    val (fwd, rev, boom) = runs.map { GifTestDecoder.render(parse(it.result)) }
    val n = fwd.size
    assertEquals(20, n)
    assertEquals(n, rev.size)
    assertEquals(2 * n - 2, boom.size)
    // Same global palette is only guaranteed per run, so compare within a run:
    // boomerang position k and (2n - 2 - k) show the same forward frame. Near-colour suppression
    // keeps each displayed pixel within THRESHOLD of the truth, so two displays of the same frame
    // can differ by at most 4x THRESHOLD (squared distance).
    val bound = 4 * FrameDiffer.DEFAULT_THRESHOLD
    for (k in 1 until n - 1) {
      val a = boom[k]
      val b = boom[2 * n - 2 - k]
      val worst = a.indices.maxOf { sqDist(a[it], b[it]) }
      assertTrue("boomerang $k differs by $worst", worst <= bound)
      // ...while neighbouring source frames differ much more (guards against a wrong order).
      if (k + 1 < n) assertTrue("frames $k and ${k + 1} unexpectedly identical", a.indices.count { sqDist(a[it], boom[k + 1][it]) > bound } > 0)
    }
    // Reverse: last frame of reverse equals first frame of forward in structure (both frame 0);
    // palettes differ per run, so compare coarse luminance.
    assertEquals(luma(fwd[0]), luma(rev[n - 1]), 3.0)
    assertEquals(luma(fwd[n - 1]), luma(rev[0]), 3.0)
  }

  @Test fun excludedFramesAndCrop() {
    val crop = floatArrayOf(0.25f, 0f, 0.5f, 1f) // 320x360 region of 640x360
    val run = TestSupport.encode(bbb, 0.0, 2000.0, fps = 10.0, width = 480, excluded = intArrayOf(0, 5, 6), crop = crop)
    assertEquals("GL path expected", "gl", run.perf.source)
    val r = run.result
    assertEquals(17, r.frames)
    // Never upscales past the crop: 320 wide max.
    assertEquals(320, r.width)
    assertEquals(360, r.height)
    assertEquals(17, parse(r).frames.size)
    checkDecodable(r)
  }

  @Test fun rotatedPortraitClipIsUpright() {
    val clip = TestSupport.clipPortrait()
    val run = TestSupport.encode(clip.file.absolutePath, 0.0, 1000.0, fps = 10.0, width = 180)
    assertEquals("GL path expected", "gl", run.perf.source)
    val r = run.result
    assertTrue("portrait output expected, got ${r.width}x${r.height}", r.height > r.width)
    // Scene: blue sky at coded top, orange at coded bottom. Rotated 90° CW the sky is on the right.
    val canvas = GifTestDecoder.render(parse(r))[0]
    val bR = blueness(canvas, r.width, r.height, right = true)
    val bL = blueness(canvas, r.width, r.height, right = false)
    assertTrue("right side should be bluer than left: right=$bR left=$bL file=${r.path}", bR > bL + 0.2)
  }

  @Test fun unrotatedClipHasSkyOnTop() {
    val clip = TestSupport.clip1080p5s()
    val r = TestSupport.encode(clip.file.absolutePath, 0.0, 1000.0, fps = 10.0, width = 240).result
    val c = GifTestDecoder.render(parse(r))[0]
    val w = r.width
    val h = r.height
    fun rowBlue(y: Int) = (0 until w).sumOf { x -> val p = c[y * w + x]; ((p and 0xFF) - ((p shr 16) and 0xFF)).toDouble() } / w
    assertTrue("top should be bluer than bottom", rowBlue(2) > rowBlue(h - 3) + 40)
  }

  /** The crop region (not just its size) must match: sky is at the top of the scene, orange below. */
  @Test fun cropSelectsTheRightRegion() {
    val clip = TestSupport.clip1080p5s().file.absolutePath
    fun meanBlueMinusRed(crop: FloatArray): Double {
      val r = TestSupport.encode(clip, 0.0, 500.0, fps = 10.0, width = 160, crop = crop).result
      val c = GifTestDecoder.render(parse(r))[0]
      return c.sumOf { p -> ((p and 0xFF) - ((p shr 16) and 0xFF)).toDouble() } / c.size
    }
    val top = meanBlueMinusRed(floatArrayOf(0f, 0f, 1f, 0.25f))
    val bottom = meanBlueMinusRed(floatArrayOf(0f, 0.75f, 1f, 0.25f))
    assertTrue("top crop should be blue ($top) and bottom crop orange ($bottom)", top > 30 && bottom < -30)
  }

  /** Overlay pixels land exactly where the PNG puts them (GL path and fallback path). */
  @Test fun overlayIsCompositedAtExactPixels() {
    // bbb is 640x360 → output 320x180.
    val red = 0xFFFF0000.toInt()
    val green = 0xFF00FF00.toInt()
    val png = TestSupport.overlayPng("ov_pos.png", 320, 180, listOf(intArrayOf(40, 20, 40, red), intArrayOf(250, 120, 30, green)))
    for (fallback in listOf(false, true)) {
      val run = TestSupport.encode(bbb, 0.0, 500.0, fps = 10.0, width = 320, overlayPath = png.absolutePath, forceFallback = fallback)
      assertEquals(if (fallback) "retriever" else "gl", run.perf.source)
      val r = run.result
      assertEquals(320, r.width)
      assertEquals(180, r.height)
      val c = GifTestDecoder.render(parse(r))[0]
      fun px(x: Int, y: Int) = c[y * r.width + x]
      fun isRed(p: Int) = ((p shr 16) and 0xFF) > 200 && ((p shr 8) and 0xFF) < 60 && (p and 0xFF) < 60
      fun isGreen(p: Int) = ((p shr 8) and 0xFF) > 200 && ((p shr 16) and 0xFF) < 60 && (p and 0xFF) < 60
      // Inside the squares (1 px in from each edge) and just outside them.
      for (y in 21..58) for (x in 41..78) assertTrue("red at $x,$y fallback=$fallback", isRed(px(x, y)))
      for (y in 121..148) for (x in 251..278) assertTrue("green at $x,$y fallback=$fallback", isGreen(px(x, y)))
      assertFalse("no red left of square", isRed(px(37, 40)))
      assertFalse("no red below square", isRed(px(60, 63)))
      assertFalse("no green above square", isGreen(px(265, 116)))
    }
  }

  @Test fun fallbackPathProducesSameStructure() {
    val r = TestSupport.encode(bbb, 0.0, 1500.0, fps = 10.0, width = 240, forceFallback = true)
    assertEquals("retriever", r.perf.source)
    assertEquals(15, parse(r.result).frames.size)
    checkDecodable(r.result)
  }

  @Test fun veryShortClip() {
    val clip = TestSupport.clipShort()
    val r = TestSupport.encode(clip.file.absolutePath, 0.0, 600.0, fps = 30.0, width = 200).result
    assertEquals(18, r.frames)
    checkDecodable(r)
  }

  @Test fun cancelStopsQuicklyAndLeavesNoFile() {
    val clip = TestSupport.clip1080p30s()
    val outDir = TestSupport.outDir
    val before = outDir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
    runBlocking(Dispatchers.Default) {
      val job = async {
        TestSupport.encodeSuspend(clip.file.absolutePath, 0.0, 30_000.0, fps = 15.0, width = 480)
      }
      delay(1500)
      val t0 = System.nanoTime()
      job.cancel()
      job.join()
      val ms = (System.nanoTime() - t0) / 1e6
      android.util.Log.i(Perf.TAG, "cancel latency ${"%.1f".format(ms)} ms")
      assertTrue("cancel took $ms ms", ms < 300)
    }
    val after = outDir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
    assertFalse("partial output left: ${after - before}", (after - before).any { it.endsWith(".gif") })
    assertTrue("spill files left", TestSupport.tmpDir.listFiles().isNullOrEmpty())
  }

  @Test fun invalidSpecIsRejected() {
    try {
      TestSupport.encode(bbb, 3000.0, 1000.0)
      fail("expected failure")
    } catch (e: IllegalArgumentException) {
      // ok
    }
  }

  private fun sqDist(p: Int, q: Int): Int {
    val dr = ((p shr 16) and 0xFF) - ((q shr 16) and 0xFF)
    val dg = ((p shr 8) and 0xFF) - ((q shr 8) and 0xFF)
    val db = (p and 0xFF) - (q and 0xFF)
    return dr * dr + dg * dg + db * db
  }

  private fun luma(c: IntArray): Double = c.sumOf { p ->
    (0.299 * ((p shr 16) and 0xFF) + 0.587 * ((p shr 8) and 0xFF) + 0.114 * (p and 0xFF))
  } / c.size

  private fun blueness(c: IntArray, w: Int, h: Int, right: Boolean): Double {
    var sum = 0.0
    var n = 0
    val xs = if (right) (w * 3 / 4 until w) else (0 until w / 4)
    for (y in 0 until h) for (x in xs) {
      val p = c[y * w + x]
      sum += ((p and 0xFF) - ((p shr 16) and 0xFF)) / 255.0
      n++
    }
    return sum / n
  }
}
