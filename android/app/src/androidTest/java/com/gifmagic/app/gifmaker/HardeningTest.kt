package com.gifmagic.app.gifmaker

import android.media.MediaFormat
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/** M6: edge cases and failure modes — no crashes, correct output or a stable error code. */
@RunWith(AndroidJUnit4::class)
class HardeningTest {
  private val ctx get() = TestSupport.context
  private val dir get() = TestSupport.clipsDir

  private fun gen(name: String, w: Int, h: Int, s: Double, mime: String = MediaFormat.MIMETYPE_VIDEO_AVC, rotation: Int = 0) =
    ClipGenerator.generate(File(dir, name), w, h, s, mime = mime, rotation = rotation)

  /** Every engine entry point on every clip shape: thumbnails, previews, estimate, GIF, MP4. */
  @Test fun matrixNoCrashesAndSaneOutput() {
    val clips = listOf(
      gen("m_720p_1s.mp4", 1280, 720, 1.0),
      gen("m_1080p_10s.mp4", 1920, 1080, 10.0),
      TestSupport.clip1080p30s(),
      // 480x272: the emulator's HEVC encoder is limited to small sizes; phones generate larger ones.
      gen("m_hevc_2s.mp4", 480, 272, 2.0, mime = MediaFormat.MIMETYPE_VIDEO_HEVC),
      gen("m_rot90.mp4", 1280, 720, 1.0, rotation = 90),
      gen("m_rot180.mp4", 1280, 720, 1.0, rotation = 180),
      gen("m_rot270.mp4", 1280, 720, 1.0, rotation = 270),
      TestSupport.clipShort(),
    )
    val thumbs = Thumbnailer(ctx, TestSupport.tmpDir)
    val previews = FramePreviewer(ctx, TestSupport.tmpDir)
    val estimator = SizeEstimator(ctx)
    for (clip in clips) {
      val path = clip.file.absolutePath
      val meta = MediaProbe.probe(ctx, path)
      val end = minOf(meta.durationMs, 3000.0)
      val label = "${clip.file.name} ${meta.width}x${meta.height} rot${meta.rotation} ${meta.mime}"
      if (clip.file.name.startsWith("m_hevc")) assertEquals("HEVC source expected", MediaFormat.MIMETYPE_VIDEO_HEVC, meta.mime)
      val spec = ProjectSpec(path, meta.durationMs, meta.width, meta.height, 0.0, end, null, 1.0, Direction.BOOMERANG, 10.0, IntArray(0), null)
      runBlocking(Dispatchers.Default) {
        val t = thumbs.get(path, 10, 112, 0.0, meta.durationMs)
        assertEquals(label, 10, t.uris.size)
        val p = previews.get(spec, 180)
        assertEquals(label, spec.plan().forwardCount, p.size)
        val est = estimator.estimateGif(spec, GifOptions(320, 128, true, 0))
        assertTrue("$label estimate $est", est > 0)
      }
      val gif = TestSupport.encode(path, 0.0, end, fps = 10.0, width = 320, direction = Direction.BOOMERANG).result
      val parsed = GifTestDecoder.parse(File(gif.path).readBytes())
      assertEquals(label, spec.plan().outputCount, parsed.frames.size)
      // Display orientation is preserved: portrait sources give portrait GIFs.
      assertEquals(label, meta.height > meta.width, gif.height > gif.width)
      val mp4 = runBlocking(Dispatchers.Default) {
        Mp4Job(ctx, spec, Mp4Options(320, 1_500_000), File(TestSupport.outDir, "mx${System.nanoTime()}.mp4"), File(TestSupport.outDir, "mx${System.nanoTime()}.jpg"), TestSupport.tmpDir, Perf(false), { _, _ -> }).run()
      }
      assertEquals(label, spec.plan().outputCount, mp4.frames)
      Log.i(Perf.TAG, "MATRIX | $label | gif ${gif.width}x${gif.height} ${gif.frames} fr | mp4 ${mp4.width}x${mp4.height}")
    }
  }

  /** Sky (coded top) must land on the right side for every rotation: 0 top, 90 right, 180 bottom, 270 left. */
  @Test fun everyRotationIsDisplayedCorrectly() {
    for ((rot, side) in listOf(0 to "top", 90 to "right", 180 to "bottom", 270 to "left")) {
      val clip = gen("orient_$rot.mp4", 640, 360, 0.5, rotation = rot)
      val r = TestSupport.encode(clip.file.absolutePath, 0.0, 300.0, fps = 10.0, width = 240).result
      val c = GifTestDecoder.render(GifTestDecoder.parse(File(r.path).readBytes()))[0]
      val w = r.width
      val h = r.height
      fun blue(x0: Int, y0: Int, x1: Int, y1: Int): Double {
        var sum = 0.0
        var n = 0
        for (y in y0 until y1) for (x in x0 until x1) {
          val p = c[y * w + x]
          sum += (p and 0xFF) - ((p shr 16) and 0xFF)
          n++
        }
        return sum / n
      }
      val top = blue(0, 0, w, h / 5)
      val bottom = blue(0, h - h / 5, w, h)
      val left = blue(0, 0, w / 5, h)
      val right = blue(w - w / 5, 0, w, h)
      val sides = mapOf("top" to top, "bottom" to bottom, "left" to left, "right" to right)
      val bluest = sides.maxBy { it.value }.key
      Log.i(Perf.TAG, "ORIENT | rot $rot | ${w}x$h | bluest $bluest ${sides.mapValues { it.value.toInt() }}")
      assertEquals("rotation $rot: sky should be at the $side", side, bluest)
    }
  }

  /**
   * Variable frame rate: frames at 0, 33, 66, 100 ms, then a 500 ms gap, then 600, 633… The output
   * frame for a target time must be the frame on screen at that time (the latest one not after it).
   */
  @Test fun variableFrameRatePicksTheFrameOnScreen() {
    val pts = doubleArrayOf(0.0, 33.0, 66.0, 100.0, 600.0, 633.0, 666.0, 700.0)
    val clip = ClipGenerator.generate(File(dir, "vfr_stamped.mp4"), 640, 360, 0.0, ptsMs = pts, stamp = true)
    val r = TestSupport.encode(clip.file.absolutePath, 0.0, 700.0, fps = 10.0, width = 320, dither = false, nearColorThreshold = 0).result
    val gif = GifTestDecoder.parse(File(r.path).readBytes())
    val canvases = GifTestDecoder.render(gif)
    // Output frame k samples t = 100·k ms → frame on screen: 0,3,3,3,3,3,4 (half-frame tolerance).
    val expected = intArrayOf(0, 3, 3, 3, 3, 3, 4)
    assertEquals(expected.size, canvases.size)
    for (k in expected.indices) {
      val px = canvases[k][(r.height / 2) * r.width + r.width / 10]
      val gray = (px shr 8) and 0xFF
      val got = (0 until pts.size).minByOrNull { kotlin.math.abs(ClipGenerator.stampLevel(it) - gray) }!!
      assertEquals("output frame $k (gray $gray)", expected[k], got)
    }
  }

  @Test fun deletedSourceGivesIoError() {
    val copy = File(dir, "to_delete.mp4")
    TestSupport.asset("bbb_360_10s.mp4").copyTo(copy, overwrite = true)
    MediaProbe.probe(ctx, copy.absolutePath)
    copy.delete()
    try {
      TestSupport.encode(copy.absolutePath, 0.0, 1000.0)
      fail("expected failure")
    } catch (e: GifError) {
      assertEquals(GifError.IO_ERROR, e.code)
    }
  }

  @Test fun corruptSourceIsUnsupportedNotACrash() {
    val junk = File(dir, "junk.mp4").apply { writeBytes(ByteArray(4096) { (it * 31).toByte() }) }
    try {
      TestSupport.encode(junk.absolutePath, 0.0, 1000.0)
      fail("expected failure")
    } catch (e: GifError) {
      assertEquals(GifError.UNSUPPORTED_VIDEO, e.code)
    }
  }

  /** GL fails part-way through: the encode finishes on the fallback path with every frame. */
  @Test fun glFailureMidEncodeFallsBack() {
    val bbb = TestSupport.asset("bbb_360_10s.mp4").absolutePath
    GlFrameSource.failAfterFrames = 4
    try {
      val run = TestSupport.encode(bbb, 0.0, 2000.0, fps = 10.0, width = 240)
      assertEquals("retriever", run.perf.source)
      assertEquals(20, GifTestDecoder.parse(File(run.result.path).readBytes()).frames.size)
    } finally {
      GlFrameSource.failAfterFrames = -1
    }
  }

  /** OOM mid-encode: no partial output or spill files are left, and the next encode works. */
  @Test fun outOfMemoryCleansUpAndRecovers() {
    val bbb = TestSupport.asset("bbb_360_10s.mp4").absolutePath
    val meta = MediaProbe.probe(ctx, bbb)
    val out = File(TestSupport.outDir, "oom.gif")
    val spec = ProjectSpec(bbb, meta.durationMs, meta.width, meta.height, 0.0, 3000.0, null, 1.0, Direction.REVERSE, 15.0, IntArray(0), null)
    try {
      runBlocking(Dispatchers.Default) {
        GifJob(ctx, spec, GifOptions(320, 128, true, 0), out, File(TestSupport.outDir, "oom.jpg"), TestSupport.tmpDir, Perf(false), { _, _ -> },
          onFrameWritten = { if (it == 10) throw OutOfMemoryError("injected") }).run()
      }
      fail("expected OOM")
    } catch (e: OutOfMemoryError) {
      assertEquals(GifError.OUT_OF_MEMORY, GifError.from(e).code)
    }
    assertFalse("partial output deleted", out.exists())
    assertTrue("no spill files", TestSupport.tmpDir.listFiles().isNullOrEmpty())
    assertEquals(45, TestSupport.encode(bbb, 0.0, 3000.0, width = 320).result.frames)
  }
}
