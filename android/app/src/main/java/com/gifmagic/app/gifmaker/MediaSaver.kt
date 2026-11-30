package com.gifmagic.app.gifmaker

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.FileInputStream

/** Saves an exported file into the shared gallery under Pictures/GIFMagic. */
object MediaSaver {
  const val ALBUM = "GIFMagic"

  fun save(context: Context, path: String, mimeType: String): String {
    val src = File(path.removePrefix("file://"))
    if (!src.exists()) throw GifError(GifError.IO_ERROR, "File not found")
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) saveQ(context, src, mimeType) else saveLegacy(context, src, mimeType)
  }

  private fun saveQ(context: Context, src: File, mimeType: String): String {
    val resolver = context.contentResolver
    val isVideo = mimeType.startsWith("video/")
    val collection = if (isVideo) {
      MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    } else {
      MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    }
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, src.name)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
      put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$ALBUM")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val uri = resolver.insert(collection, values) ?: throw GifError(GifError.IO_ERROR, "Could not create gallery entry")
    try {
      resolver.openOutputStream(uri)?.use { out -> FileInputStream(src).use { it.copyTo(out, 64 * 1024) } }
        ?: throw GifError(GifError.IO_ERROR, "Could not open gallery entry")
      values.clear()
      values.put(MediaStore.MediaColumns.IS_PENDING, 0)
      resolver.update(uri, values, null, null)
    } catch (t: Throwable) {
      runCatching { resolver.delete(uri, null, null) }
      throw t
    }
    return uri.toString()
  }

  /** API 27–28: needs WRITE_EXTERNAL_STORAGE (requested from JS). */
  @Suppress("DEPRECATION")
  private fun saveLegacy(context: Context, src: File, mimeType: String): String {
    val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM)
    if (!dir.exists() && !dir.mkdirs()) throw GifError(GifError.IO_ERROR, "Could not create $dir")
    val dst = File(dir, src.name)
    try {
      src.copyTo(dst, overwrite = true)
    } catch (e: SecurityException) {
      throw GifError(GifError.PERMISSION_DENIED, "Storage permission denied", e)
    }
    MediaScannerConnection.scanFile(context, arrayOf(dst.absolutePath), arrayOf(mimeType), null)
    return Uri.fromFile(dst).toString()
  }
}
