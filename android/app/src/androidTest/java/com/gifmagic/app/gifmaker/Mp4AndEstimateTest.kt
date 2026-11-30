package com.gifmagic.app.gifmaker

import android.graphics.Bitmap
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Mp4AndEstimateTest {
  private val ctx get() = TestSupport.context
  private val bbb get() = TestSupport.asset("bbb_360_10s.mp4").absolutePath

  private fun spec(path: String, startMs: Double, endMs: Double, fps: Double, direction: Direction = Direction.FORWARD, overlay: String? = null, crop: DoubleArray? = null): ProjectSpec {
    val meta = MediaProbe.probe(ctx, path)
    return ProjectSpec(path, meta.durationMs, meta.width, meta.height, startMs, minOf(endMs, meta.durationMs), crop, 1.0, direction, fps, IntArray(0), overlay)
  }

  private fun mp4(s: ProjectSpec, width: Int, bitrate: Int = 4_000_000, label: String = "mp4"): Pair<EncodeResult, Long> {
    val stamp = System.nanoTime()
    val t0 = System.currentTimeMillis()
    val r = runBlocking(Dispatchers.Default) {
      Mp4Job(ctx, s, Mp4Options(width, bitrate), File(TestSupport.outDir, "$label$stamp.mp4"), File(TestSupport.outDir, "$label$stamp.jpg"), TestSupport.tmpDir, Perf(true), { _, _ -> }).run()
    }
    return r to (System.currentTimeMillis() - t0)
  }

  private fun sampleCount(path: String): Int {
    val ex = MediaExtractor()
    ex.setDataSource(path)
    ex.selectTrack(MediaProbe.videoTrack(ex))
    var n = 0
    while (ex.sampleTime >= 0) {
      n++
      ex.advance()
    }
    ex.release()
    return n
  }

  private fun frameAt(path: String, us: Long): Bitmap {
    val r = MediaMetadataRetriever()
    r.setDataSource(path)
    try {
      return r.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST)!!
    } finally {
      r.release()
    }
  }

  @Test fun mp4ForwardReverseBoomerang() {
    for (dir in Direction.entries) {
      val s = spec(bbb, 0.0, 2000.0, 15.0, dir)
      val (r, ms) = mp4(s, 320, label = dir.wire)
      val expected = s.plan().outputCount
      Log.i(Perf.TAG, "mp4 $dir ${r.width}x${r.height} ${r.frames} fr ${r.bytes / 1024} KB in $ms ms")
      assertEquals(320, r.width)
      assertEquals(180, r.height)
      assertEquals(expected, r.frames)
      assertEquals("encoded samples ($dir)", expected, sampleCount(r.path))
      val meta = MediaProbe.probe(ctx, r.path)
      assertEquals(320, meta.width)
      assertEquals(180, meta.height)
      assertTrue("duration ${meta.durationMs}", kotlin.math.abs(meta.durationMs - expected * 1000.0 / 15) <= 1000.0 / 15 + 1)
      assertTrue(File(r.posterPath).length() > 0)
    }
  }

  /** The encoder surface is drawn in display orientation: sky must stay on top. */
  @Test fun mp4IsUprightAndOverlayLandsRight() {
    val clip = TestSupport.clip1080p5s().file.absolutePath
    val png = TestSupport.overlayPng("ov_mp4.png", 480, 270, listOf(intArrayOf(40, 30, 60, 0xFFFF0000.toInt())))
    for (fallback in listOf(false)) {
      val (r, _) = mp4(spec(clip, 0.0, 1000.0, 10.0, overlay = png.absolutePath), 480, 6_000_000, label = "up")
      val bmp = frameAt(r.path, 0)
      assertEquals(480, bmp.width)
      fun blueMinusRed(y: Int) = (0 until bmp.width).sumOf { x -> val p = bmp.getPixel(x, y); ((p and 0xFF) - ((p shr 16) and 0xFF)).toDouble() } / bmp.width
      assertTrue("sky on top (fallback=$fallback)", blueMinusRed(5) > blueMinusRed(bmp.height - 6) + 40)
      val c = bmp.getPixel(70, 60)
      assertTrue("overlay red at (70,60), got ${Integer.toHexString(c)}", ((c shr 16) and 0xFF) > 180 && ((c shr 8) and 0xFF) < 90)
      val o = bmp.getPixel(70, 120)
      assertTrue("no red below the square", ((o shr 16) and 0xFF) < 180 || ((o shr 8) and 0xFF) > 90)
    }
  }

  /** §3.8: estimate within ±25 % of the real size (and logs timing). */
  @Test fun gifEstimateWithinTwentyFivePercent() {
    val clip = TestSupport.clip1080p5s().file.absolutePath
    val est = SizeEstimator(ctx)
    data class Case(val label: String, val path: String, val width: Int, val colors: Int, val dither: Boolean, val dir: Direction, val fps: Double)
    val cases = listOf(
      Case("bbb chat", bbb, 480, 128, true, Direction.FORWARD, 15.0),
      Case("bbb sticker", bbb, 240, 64, true, Direction.FORWARD, 12.0),
      Case("bbb no-dither", bbb, 480, 128, false, Direction.FORWARD, 15.0),
      Case("bbb boomerang", bbb, 320, 128, true, Direction.BOOMERANG, 10.0),
      Case("generated hd", clip, 720, 256, true, Direction.FORWARD, 15.0),
      Case("generated chat", clip, 480, 128, true, Direction.REVERSE, 15.0),
    )
    for (c in cases) {
      val s = spec(c.path, 1000.0, 4000.0, c.fps, c.dir)
      val opts = GifOptions(c.width, c.colors, c.dither, 0)
      val t0 = System.currentTimeMillis()
      val first = runBlocking { est.estimateGif(s, opts) }
      val coldMs = System.currentTimeMillis() - t0
      val t1 = System.currentTimeMillis()
      runBlocking { est.estimateGif(s, opts.copy(width = c.width - 16)) }
      val warmMs = System.currentTimeMillis() - t1
      val real = TestSupport.encode(c.path, 1000.0, 4000.0, fps = c.fps, width = c.width, colors = c.colors, dither = c.dither, direction = c.dir).result.bytes
      val err = (first - real).toDouble() / real
      Log.i(Perf.TAG, "ESTIMATE | ${c.label} | est ${first / 1024} KB real ${real / 1024} KB err ${"%+.1f".format(err * 100)} % | cold $coldMs ms warm $warmMs ms")
      assertTrue("${c.label}: error ${"%.1f".format(err * 100)} %", kotlin.math.abs(err) <= 0.25)
    }
  }
}
