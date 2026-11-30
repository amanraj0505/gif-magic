package com.gifmagic.app.gifmaker

import java.io.IOException
import java.util.concurrent.CancellationException

/** Error with a stable code that is surfaced to JS as the promise rejection code. */
class GifError(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause) {
  companion object {
    const val CANCELLED = "CANCELLED"
    const val UNSUPPORTED_VIDEO = "UNSUPPORTED_VIDEO"
    const val DECODE_FAILED = "DECODE_FAILED"
    const val OUT_OF_MEMORY = "OUT_OF_MEMORY"
    const val IO_ERROR = "IO_ERROR"
    const val PERMISSION_DENIED = "PERMISSION_DENIED"
    const val INVALID_ARGUMENT = "INVALID_ARGUMENT"
    const val NOT_IMPLEMENTED = "NOT_IMPLEMENTED"

    fun unsupported(msg: String) = GifError(UNSUPPORTED_VIDEO, msg)
    fun decode(msg: String, cause: Throwable? = null) = GifError(DECODE_FAILED, msg, cause)

    /** Normalizes any throwable into a [GifError]. */
    fun from(t: Throwable): GifError = when (t) {
      is GifError -> t
      is CancellationException -> GifError(CANCELLED, "Cancelled", t)
      is OutOfMemoryError -> GifError(OUT_OF_MEMORY, "Not enough memory for this export", t)
      is SecurityException -> GifError(PERMISSION_DENIED, t.message ?: "Permission denied", t)
      is IOException -> GifError(IO_ERROR, t.message ?: "I/O error", t)
      is IllegalArgumentException -> GifError(INVALID_ARGUMENT, t.message ?: "Invalid argument", t)
      else -> GifError(DECODE_FAILED, t.message ?: t.javaClass.simpleName, t)
    }
  }
}
