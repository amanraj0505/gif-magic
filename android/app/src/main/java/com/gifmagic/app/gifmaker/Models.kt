package com.gifmagic.app.gifmaker

/** Kotlin mirror of the JS ProjectSpec (validated). Crop is normalized display space. */
data class ProjectSpec(
  val sourceUri: String,
  val sourceDurationMs: Double,
  val sourceWidth: Int,
  val sourceHeight: Int,
  val trimStartMs: Double,
  val trimEndMs: Double,
  /** Normalized crop (x, y, w, h); doubles so output sizes match the JS computation exactly. */
  val crop: DoubleArray?,
  val speed: Double,
  val direction: Direction,
  val fps: Double,
  val excludedFrames: IntArray,
  val overlayPngPath: String?,
) {
  fun validate() {
    require(sourceUri.isNotBlank()) { "sourceUri is empty" }
    require(trimEndMs > trimStartMs) { "trim end must be after start" }
    require(speed in 0.25..4.0) { "speed out of range" }
    require(fps in 1.0..60.0) { "fps out of range" }
    crop?.let {
      require(it.size == 4) { "crop must have 4 values" }
      require(it[2] > 0.0 && it[3] > 0.0 && it[0] >= 0.0 && it[1] >= 0.0) { "invalid crop" }
      require(it[0] + it[2] <= 1.0001 && it[1] + it[3] <= 1.0001) { "crop outside frame" }
    }
  }

  /** Crop for the renderer (floats are plenty for texture coordinates). */
  fun cropOrFull(): FloatArray = crop?.let { c -> FloatArray(4) { c[it].toFloat() } } ?: floatArrayOf(0f, 0f, 1f, 1f)

  fun plan(): TimelinePlan = Timeline.plan(trimStartMs, trimEndMs, speed, fps, excludedFrames, direction)
}

data class GifOptions(val width: Int, val maxColors: Int, val dither: Boolean, val loopCount: Int) {
  fun validate() {
    require(width in 16..4096) { "width out of range" }
    require(maxColors in 2..256) { "maxColors out of range" }
    require(loopCount >= 0) { "loopCount must be >= 0" }
  }
}

data class EncodeResult(
  val path: String,
  val bytes: Long,
  val width: Int,
  val height: Int,
  val frames: Int,
  val durationMs: Double,
  val posterPath: String,
)

/**
 * Output dimensions for a crop of the display-size source, never upscaling past the crop.
 * Mirrors outputSize() in src/features/export/presets.ts operation for operation (doubles), so the
 * JS overlay PNG is rendered at exactly the size the encoder produces.
 */
object OutputSize {
  fun compute(sourceW: Int, sourceH: Int, crop: DoubleArray?, requestedWidth: Int): IntArray {
    val c = crop ?: doubleArrayOf(0.0, 0.0, 1.0, 1.0)
    val cropW = maxOf(1.0, c[2] * sourceW)
    val cropH = maxOf(1.0, c[3] * sourceH)
    val w = maxOf(2, minOf(requestedWidth.toDouble(), cropW).toInt())
    val h = maxOf(2, Math.round((w * cropH) / cropW).toInt())
    return intArrayOf(w, h)
  }
}
