package com.gifmagic.app.gifmaker

import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri

/** Facts about a video's first video track. Width/height are display dims (rotation applied). */
data class VideoMeta(
  val uri: String,
  val durationMs: Double,
  val codedWidth: Int,
  val codedHeight: Int,
  val rotation: Int,
  val frameRate: Double,
  val mime: String,
) {
  val width: Int get() = if (rotation == 90 || rotation == 270) codedHeight else codedWidth
  val height: Int get() = if (rotation == 90 || rotation == 270) codedWidth else codedHeight
}

object MediaProbe {
  fun openExtractor(context: Context, uri: String): MediaExtractor {
    val ex = MediaExtractor()
    try {
      setSource(context, uri, { ex.setDataSource(it) }, { c, u -> ex.setDataSource(c, u, null) })
    } catch (t: Throwable) {
      ex.release()
      throw t
    }
    return ex
  }

  fun openRetriever(context: Context, uri: String): MediaMetadataRetriever {
    val r = MediaMetadataRetriever()
    try {
      setSource(context, uri, { r.setDataSource(it) }, { c, u -> r.setDataSource(c, u) })
    } catch (t: Throwable) {
      r.release()
      throw t
    }
    return r
  }

  private inline fun setSource(
    context: Context,
    uri: String,
    path: (String) -> Unit,
    content: (Context, Uri) -> Unit,
  ) {
    when {
      uri.startsWith("/") -> path(uri)
      uri.startsWith("file://") -> path(Uri.parse(uri).path ?: throw GifError.unsupported("Bad file uri"))
      else -> content(context, Uri.parse(uri))
    }
  }

  /** Best-effort check that a file path / content URI still resolves. */
  fun sourceExists(context: Context, uri: String): Boolean = try {
    when {
      uri.startsWith("/") -> java.io.File(uri).exists()
      uri.startsWith("file://") -> java.io.File(Uri.parse(uri).path ?: "").exists()
      else -> context.contentResolver.openFileDescriptor(Uri.parse(uri), "r")?.use { true } ?: false
    }
  } catch (_: SecurityException) {
    true // exists, but no permission: reported as PERMISSION_DENIED elsewhere
  } catch (_: Exception) {
    false
  }

  /** Index of the first video track, or -1. */
  fun videoTrack(ex: MediaExtractor): Int {
    for (i in 0 until ex.trackCount) {
      val mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: continue
      if (mime.startsWith("video/")) return i
    }
    return -1
  }

  fun probe(context: Context, uri: String): VideoMeta {
    val ex = try {
      openExtractor(context, uri)
    } catch (e: SecurityException) {
      throw GifError(GifError.PERMISSION_DENIED, "No permission to read the video", e)
    } catch (e: java.io.FileNotFoundException) {
      // Deleted (or moved) since it was picked.
      throw GifError(GifError.IO_ERROR, "The video is no longer available", e)
    } catch (e: Exception) {
      if (!sourceExists(context, uri)) throw GifError(GifError.IO_ERROR, "The video is no longer available", e)
      throw GifError(GifError.UNSUPPORTED_VIDEO, "Could not open the video", e)
    }
    try {
      val track = videoTrack(ex)
      if (track < 0) throw GifError.unsupported("No video track")
      val f = ex.getTrackFormat(track)
      val mime = f.getString(MediaFormat.KEY_MIME) ?: "video/unknown"
      var w = f.getIntOrZero(MediaFormat.KEY_WIDTH)
      var h = f.getIntOrZero(MediaFormat.KEY_HEIGHT)
      var rotation = f.getIntOrZero(MediaFormat.KEY_ROTATION)
      var durationUs = if (f.containsKey(MediaFormat.KEY_DURATION)) f.getLong(MediaFormat.KEY_DURATION) else 0L
      var fps = if (f.containsKey(MediaFormat.KEY_FRAME_RATE)) frameRateOf(f) else 0.0

      // MediaMetadataRetriever is more reliable for rotation/duration on some containers.
      var retriever: MediaMetadataRetriever? = null
      try {
        retriever = openRetriever(context, uri)
        retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull()?.let { rotation = it }
        if (durationUs <= 0) {
          retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.let { durationUs = it * 1000 }
        }
        if (w <= 0 || h <= 0) {
          w = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
          h = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
        }
        if (fps <= 0.0) {
          val frames = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toDoubleOrNull()
          if (frames != null && durationUs > 0) fps = frames / (durationUs / 1_000_000.0)
        }
      } catch (_: Exception) {
        // Metadata is best-effort; the extractor values stand.
      } finally {
        retriever?.release()
      }
      if (w <= 0 || h <= 0) throw GifError.unsupported("Unknown video size")
      if (durationUs <= 0) throw GifError.unsupported("Unknown video duration")
      rotation = ((rotation % 360) + 360) % 360
      if (rotation % 90 != 0) rotation = 0
      if (fps <= 0.0 || fps > 240.0) fps = 30.0
      return VideoMeta(uri, durationUs / 1000.0, w, h, rotation, fps, mime)
    } finally {
      ex.release()
    }
  }

  private fun MediaFormat.getIntOrZero(key: String): Int =
    if (containsKey(key)) try { getInteger(key) } catch (_: ClassCastException) { 0 } else 0

  private fun frameRateOf(f: MediaFormat): Double =
    try {
      f.getInteger(MediaFormat.KEY_FRAME_RATE).toDouble()
    } catch (_: ClassCastException) {
      f.getFloat(MediaFormat.KEY_FRAME_RATE).toDouble()
    }
}
