package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

class Thumbnails(val uris: List<String>, val width: Int, val height: Int)

/**
 * Filmstrip thumbnails via MediaMetadataRetriever.getScaledFrameAtTime(OPTION_CLOSEST_SYNC),
 * decoded straight at display size. Three retrievers work in parallel; results are cached per
 * (uri, count, height, range) for the session.
 */
class Thumbnailer(private val context: Context, private val dir: File) {
  private val cache = ConcurrentHashMap<String, Thumbnails>()

  suspend fun get(uri: String, count: Int, heightPx: Int, startMs: Double, endMs: Double): Thumbnails {
    require(count in 1..60) { "count must be 1..60" }
    require(heightPx in 16..1080) { "heightPx must be 16..1080" }
    val key = "$uri|$count|$heightPx|${startMs.toLong()}|${endMs.toLong()}"
    cache[key]?.let { cached -> if (cached.uris.all { File(it.removePrefix("file://")).exists() }) return cached }

    val meta = MediaProbe.probe(context, uri)
    val end = if (endMs > startMs) minOf(endMs, meta.durationMs) else meta.durationMs
    val start = startMs.coerceIn(0.0, end)
    val h = heightPx
    val w = maxOf(1, Math.round(h.toFloat() * meta.width / meta.height))
    val outDir = File(dir, "thumbs/${key.hashCode().toUInt().toString(16)}").apply { mkdirs() }
    val times = DoubleArray(count) { start + (end - start) * (it + 0.5) / count }

    // Three retrievers in parallel: each owns a decoder, so key-frame lookups overlap.
    val lanes = minOf(3, count)
    val paths = arrayOfNulls<String>(count)
    coroutineScope {
      (0 until lanes).map { lane ->
        async(Dispatchers.IO) {
          val r = MediaProbe.openRetriever(context, uri)
          try {
            var i = lane
            while (i < count) {
              currentCoroutineContext().ensureActive()
              val file = File(outDir, "t$i.jpg")
              if (!file.exists()) {
                val bmp = frameAt(r, times[i], w, h, meta)
                FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, 80, it) }
                bmp.recycle()
              }
              paths[i] = "file://" + file.absolutePath
              i += lanes
            }
          } finally {
            r.release()
          }
        }
      }.awaitAll()
    }
    return Thumbnails(paths.map { it!! }, w, h).also { cache[key] = it }
  }

  private fun frameAt(r: MediaMetadataRetriever, timeMs: Double, w: Int, h: Int, meta: VideoMeta): Bitmap {
    val us = (timeMs * 1000).toLong()
    var bmp = r.getScaledFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, w, h)
      ?: r.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
      ?: throw GifError.decode("No frame at $timeMs ms")
    if (meta.rotation % 180 != 0 && (bmp.width >= bmp.height) != (meta.width >= meta.height)) {
      val m = Matrix().apply { postRotate(meta.rotation.toFloat()) }
      val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
      bmp.recycle()
      bmp = rotated
    }
    if (bmp.width != w || bmp.height != h) {
      val scaled = Bitmap.createScaledBitmap(bmp, w, h, true)
      if (scaled !== bmp) bmp.recycle()
      bmp = scaled
    }
    return bmp
  }

  fun clear() = cache.clear()
}
