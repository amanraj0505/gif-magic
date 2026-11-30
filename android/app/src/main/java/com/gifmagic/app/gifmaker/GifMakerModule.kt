package com.gifmagic.app.gifmaker

import android.content.ComponentCallbacks2
import android.content.res.Configuration
import android.net.Uri
import android.util.Base64
import android.util.Log
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.gifmagic.app.BuildConfig
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * GIFMagic Turbo Native Module. All heavy work runs on a module-owned coroutine scope
 * (cancelled in [invalidate]); the JS and UI threads are never blocked.
 */
class GifMakerModule(context: ReactApplicationContext) : NativeGifMakerSpec(context) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val jobs = ConcurrentHashMap<String, Job>()
  private var previewJob: Job? = null
  private var estimateJob: Job? = null
  private val workDir: File get() = File(reactApplicationContext.cacheDir, "gifmagic")
  private val thumbnailer by lazy { Thumbnailer(reactApplicationContext, workDir) }
  private val previewer by lazy { FramePreviewer(reactApplicationContext, workDir) }
  private val estimator by lazy { SizeEstimator(reactApplicationContext) }

  // Under memory pressure, drop caches that are cheap to rebuild (decoded estimate samples,
  // preview/thumbnail indexes); running exports are left alone.
  private val memoryCallbacks = object : ComponentCallbacks2 {
    override fun onTrimMemory(level: Int) {
      if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND || level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
        estimator.clear()
        previewer.clear()
        thumbnailer.clear()
      }
    }

    override fun onConfigurationChanged(newConfig: Configuration) = Unit

    @Deprecated("Superseded by onTrimMemory")
    override fun onLowMemory() = onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND)
  }

  init {
    context.registerComponentCallbacks(memoryCallbacks)
  }

  override fun invalidate() {
    runCatching { reactApplicationContext.unregisterComponentCallbacks(memoryCallbacks) }
    scope.cancel()
    jobs.clear()
    super.invalidate()
  }

  // ---- media ----------------------------------------------------------------------------------

  override fun pickVideo(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject(GifError.INVALID_ARGUMENT, "No foreground activity")
      return
    }
    activity.runOnUiThread {
      try {
        MediaPicker.pickVideo(activity) { uri ->
          if (uri == null) {
            promise.resolve(null)
          } else {
            run(promise) { videoInfoMap(MediaProbe.probe(reactApplicationContext, uri.toString())) }
          }
        }
      } catch (t: Throwable) {
        reject(promise, t)
      }
    }
  }

  override fun getVideoInfo(uri: String, promise: Promise) {
    run(promise) { videoInfoMap(MediaProbe.probe(reactApplicationContext, uri)) }
  }

  override fun getThumbnails(uri: String, count: Double, heightPx: Double, startMs: Double, endMs: Double, promise: Promise) {
    run(promise) {
      val t = thumbnailer.get(uri, count.toInt(), heightPx.toInt(), startMs, endMs)
      Arguments.createMap().apply {
        putArray("uris", Arguments.createArray().also { a -> t.uris.forEach { a.pushString(it) } })
        putInt("width", t.width)
        putInt("height", t.height)
      }
    }
  }

  override fun getFramePreviews(requestId: String, spec: ReadableMap, heightPx: Double, promise: Promise) {
    val parsed = try {
      parseSpec(spec)
    } catch (t: Throwable) {
      reject(promise, t)
      return
    }
    // A newer request cancels the older one still running.
    previewJob?.cancel()
    previewJob = scope.launch {
      try {
        val t0 = System.nanoTime()
        val paths = previewer.get(parsed, heightPx.toInt())
        if (BuildConfig.DEBUG || BuildConfig.BENCHMARK_ENABLED) {
          Log.i(Perf.TAG, "previews ${paths.size} frames (${paths.toSet().size} unique) in ${(System.nanoTime() - t0) / 1_000_000} ms")
        }
        promise.resolve(Arguments.createArray().also { a -> paths.forEach { a.pushString(it) } })
      } catch (t: Throwable) {
        reject(promise, t)
      }
    }
  }

  // ---- estimate & encode ----------------------------------------------------------------------

  override fun estimateGifSize(spec: ReadableMap, opts: ReadableMap, promise: Promise) {
    val parsedSpec: ProjectSpec
    val parsedOpts: GifOptions
    try {
      parsedSpec = parseSpec(spec)
      parsedOpts = parseGifOptions(opts)
    } catch (t: Throwable) {
      reject(promise, t)
      return
    }
    // A newer estimate cancels any older one still running.
    estimateJob?.cancel()
    estimateJob = scope.launch {
      try {
        val t0 = System.nanoTime()
        val bytes = estimator.estimateGif(parsedSpec, parsedOpts)
        if (BuildConfig.DEBUG || BuildConfig.BENCHMARK_ENABLED) {
          Log.i(Perf.TAG, "estimateGif ${bytes / 1024} KB in ${(System.nanoTime() - t0) / 1_000_000} ms")
        }
        promise.resolve(bytes.toDouble())
      } catch (t: Throwable) {
        reject(promise, t)
      }
    }
  }

  override fun estimateMp4Size(spec: ReadableMap, opts: ReadableMap, promise: Promise) {
    run(promise) { estimator.estimateMp4(parseSpec(spec), opts.getDouble("bitrate")).toDouble() }
  }

  override fun encodeGif(jobId: String, spec: ReadableMap, opts: ReadableMap, promise: Promise) {
    val parsedSpec: ProjectSpec
    val parsedOpts: GifOptions
    try {
      parsedSpec = parseSpec(spec)
      parsedOpts = parseGifOptions(opts)
    } catch (t: Throwable) {
      reject(promise, t)
      return
    }
    val job = scope.launch {
      try {
        val result = runGifJob(jobId, parsedSpec, parsedOpts, Perf(BuildConfig.DEBUG)).first
        promise.resolve(encodeResultMap(result))
      } catch (t: Throwable) {
        reject(promise, t)
      } finally {
        jobs.remove(jobId)
      }
    }
    jobs[jobId] = job
  }

  private suspend fun runGifJob(jobId: String, spec: ProjectSpec, opts: GifOptions, perf: Perf): Pair<EncodeResult, Perf> {
    val stamp = SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date())
    val out = File(workDir, "out/GIFMagic_$stamp.gif")
    val poster = File(workDir, "out/GIFMagic_$stamp.poster.jpg")
    val throttle = ProgressThrottle { p, stage -> emitProgress(jobId, p, stage) }
    try {
      val result = GifJob(reactApplicationContext, spec, opts, out, poster, File(workDir, "tmp"), perf, throttle::report).run()
      throttle.flush(1.0, GifJob.STAGE_WRITING)
      perf.log("encodeGif")
      return result to perf
    } catch (e: OutOfMemoryError) {
      // Buffers are unreachable once the job unwinds; surface a friendly error.
      System.gc()
      throw GifError(GifError.OUT_OF_MEMORY, "Not enough memory for this export. Try a smaller size.", e)
    }
  }

  override fun encodeMp4(jobId: String, spec: ReadableMap, opts: ReadableMap, promise: Promise) {
    val parsedSpec: ProjectSpec
    val parsedOpts: Mp4Options
    try {
      parsedSpec = parseSpec(spec)
      parsedOpts = Mp4Options(width = opts.getDouble("width").toInt(), bitrate = opts.getDouble("bitrate").toInt())
    } catch (t: Throwable) {
      reject(promise, t)
      return
    }
    val job = scope.launch {
      val stamp = SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date())
      val throttle = ProgressThrottle { p, stage -> emitProgress(jobId, p, stage) }
      val perf = Perf(BuildConfig.DEBUG || BuildConfig.BENCHMARK_ENABLED)
      try {
        val result = Mp4Job(
          reactApplicationContext, parsedSpec, parsedOpts,
          File(workDir, "out/GIFMagic_$stamp.mp4"), File(workDir, "out/GIFMagic_$stamp.poster.jpg"),
          File(workDir, "tmp"), perf, throttle::report,
        ).run()
        throttle.flush(1.0, GifJob.STAGE_WRITING)
        perf.log("encodeMp4")
        promise.resolve(encodeResultMap(result))
      } catch (e: OutOfMemoryError) {
        reject(promise, GifError(GifError.OUT_OF_MEMORY, "Not enough memory for this export. Try a smaller size.", e))
      } catch (t: Throwable) {
        reject(promise, t)
      } finally {
        jobs.remove(jobId)
      }
    }
    jobs[jobId] = job
  }

  private fun parseGifOptions(opts: ReadableMap) = GifOptions(
    width = opts.getDouble("width").toInt(),
    maxColors = opts.getDouble("maxColors").toInt(),
    dither = opts.getBoolean("dither"),
    loopCount = opts.getDouble("loopCount").toInt(),
  )

  override fun cancel(jobId: String) {
    jobs.remove(jobId)?.cancel()
  }

  // ---- output ---------------------------------------------------------------------------------

  override fun saveToGallery(path: String, mimeType: String, promise: Promise) {
    run(promise, io = true) { MediaSaver.save(reactApplicationContext, path, mimeType) }
  }

  override fun share(path: String, mimeType: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    val runner = Runnable {
      try {
        Sharer.share(reactApplicationContext, activity, path, mimeType)
        promise.resolve(null)
      } catch (t: Throwable) {
        reject(promise, t)
      }
    }
    if (activity != null) activity.runOnUiThread(runner) else runner.run()
  }

  // ---- files & system -------------------------------------------------------------------------

  override fun getDocumentsDir(): String = reactApplicationContext.filesDir.absolutePath

  override fun copyFile(fromUri: String, toPath: String, promise: Promise) {
    run(promise, io = true) {
      val dst = File(toPath.removePrefix("file://"))
      dst.parentFile?.mkdirs()
      val input = when {
        fromUri.startsWith("/") -> FileInputStream(fromUri)
        fromUri.startsWith("file://") -> FileInputStream(fromUri.removePrefix("file://"))
        else -> reactApplicationContext.contentResolver.openInputStream(Uri.parse(fromUri))
          ?: throw GifError(GifError.IO_ERROR, "Could not open $fromUri")
      }
      input.use { i -> FileOutputStream(dst).use { o -> i.copyTo(o, 64 * 1024) } }
      null
    }
  }

  override fun deleteFile(path: String, promise: Promise) {
    run(promise, io = true) {
      val f = File(path.removePrefix("file://"))
      if (f.isDirectory) f.deleteRecursively() else f.delete()
      null
    }
  }

  override fun fileExists(path: String, promise: Promise) {
    run(promise, io = true) { File(path.removePrefix("file://")).exists() }
  }

  override fun writeBase64File(path: String, base64: String, promise: Promise) {
    run(promise, io = true) {
      val f = File(path.removePrefix("file://"))
      f.parentFile?.mkdirs()
      FileOutputStream(f).use { it.write(Base64.decode(base64, Base64.DEFAULT)) }
      null
    }
  }

  override fun clearTempCache(promise: Promise) {
    run(promise, io = true) {
      val cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000
      val root = workDir
      if (root.exists()) {
        root.walkBottomUp().forEach { f ->
          if (f != root && f.lastModified() < cutoff) {
            if (f.isFile || (f.isDirectory && f.list().isNullOrEmpty())) f.delete()
          }
        }
      }
      // Drop session caches whose files may have been deleted.
      thumbnailer.clear()
      previewer.clear()
      estimator.clear()
      null
    }
  }

  override fun setKeepScreenOn(on: Boolean) {
    val activity = reactApplicationContext.currentActivity ?: return
    activity.runOnUiThread {
      if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  // ---- benchmark ------------------------------------------------------------------------------

  /** Standard encode (first 5 s, 480 px, 15 fps, 128 colors, dither) returning the timing JSON. */
  override fun benchmark(uri: String, promise: Promise) {
    if (!BuildConfig.DEBUG && !BuildConfig.BENCHMARK_ENABLED) {
      promise.reject(GifError.NOT_IMPLEMENTED, "benchmark is only available in debug/benchmark builds")
      return
    }
    val jobId = "benchmark-${System.nanoTime()}"
    val job = scope.launch {
      try {
        val meta = MediaProbe.probe(reactApplicationContext, uri)
        val spec = ProjectSpec(
          sourceUri = uri, sourceDurationMs = meta.durationMs, sourceWidth = meta.width, sourceHeight = meta.height,
          trimStartMs = 0.0, trimEndMs = minOf(5000.0, meta.durationMs), crop = null, speed = 1.0,
          direction = Direction.FORWARD, fps = 15.0, excludedFrames = IntArray(0), overlayPngPath = null,
        )
        val (result, perf) = runGifJob(jobId, spec, GifOptions(480, 128, true, 0), Perf(true))
        val json = perf.toJson().put("path", result.path)
        promise.resolve(json.toString())
      } catch (t: Throwable) {
        reject(promise, t)
      } finally {
        jobs.remove(jobId)
      }
    }
    jobs[jobId] = job
  }

  override fun isBenchmarkBuild(): Boolean = BuildConfig.DEBUG || BuildConfig.BENCHMARK_ENABLED

  // ---- helpers --------------------------------------------------------------------------------

  private fun run(promise: Promise, io: Boolean = false, block: suspend () -> Any?) {
    scope.launch(if (io) Dispatchers.IO else Dispatchers.Default) {
      try {
        promise.resolve(block())
      } catch (t: Throwable) {
        reject(promise, t)
      }
    }
  }

  private fun reject(promise: Promise, t: Throwable) {
    val e = GifError.from(t)
    if (e.code != GifError.CANCELLED) Log.w(TAG, "${e.code}: ${e.message}", t)
    promise.reject(e.code, e.message, e)
  }

  private fun emitProgress(jobId: String, progress: Double, stage: String) {
    emitOnProgress(Arguments.createMap().apply {
      putString("jobId", jobId)
      putDouble("progress", progress.coerceIn(0.0, 1.0))
      putString("stage", stage)
    })
  }

  private fun parseSpec(m: ReadableMap): ProjectSpec {
    val crop = if (m.hasKey("crop") && !m.isNull("crop")) {
      val c = m.getMap("crop")!!
      doubleArrayOf(c.getDouble("x"), c.getDouble("y"), c.getDouble("w"), c.getDouble("h"))
    } else {
      null
    }
    val excludedArr = if (m.hasKey("excludedFrames") && !m.isNull("excludedFrames")) m.getArray("excludedFrames") else null
    val excluded = IntArray(excludedArr?.size() ?: 0) { excludedArr!!.getDouble(it).toInt() }
    val overlay = if (m.hasKey("overlayPngPath") && !m.isNull("overlayPngPath")) m.getString("overlayPngPath") else null
    return ProjectSpec(
      sourceUri = m.getString("sourceUri") ?: throw IllegalArgumentException("sourceUri missing"),
      sourceDurationMs = m.getDouble("sourceDurationMs"),
      sourceWidth = m.getDouble("sourceWidth").toInt(),
      sourceHeight = m.getDouble("sourceHeight").toInt(),
      trimStartMs = m.getDouble("trimStartMs"),
      trimEndMs = m.getDouble("trimEndMs"),
      crop = crop,
      speed = m.getDouble("speed"),
      direction = Direction.parse(m.getString("direction") ?: "forward"),
      fps = m.getDouble("fps"),
      excludedFrames = excluded,
      overlayPngPath = overlay,
    ).also { it.validate() }
  }

  private fun videoInfoMap(meta: VideoMeta): WritableMap = Arguments.createMap().apply {
    putString("uri", meta.uri)
    putDouble("durationMs", meta.durationMs)
    putInt("width", meta.width)
    putInt("height", meta.height)
    putInt("rotation", meta.rotation)
    putDouble("frameRate", meta.frameRate)
  }

  private fun encodeResultMap(r: EncodeResult): WritableMap = Arguments.createMap().apply {
    putString("path", r.path)
    putDouble("bytes", r.bytes.toDouble())
    putInt("width", r.width)
    putInt("height", r.height)
    putInt("frames", r.frames)
    putDouble("durationMs", r.durationMs)
    putString("posterPath", r.posterPath)
  }

  companion object {
    private const val TAG = "GIFMagic"
  }
}

/** Limits progress events to <= 20/s, always letting the first and final updates through. */
class ProgressThrottle(private val sink: (Double, String) -> Unit) {
  private var lastMs = 0L
  private var lastStage = ""

  @Synchronized
  fun report(progress: Double, stage: String) {
    val now = System.currentTimeMillis()
    if (stage != lastStage || now - lastMs >= 50) {
      lastMs = now
      lastStage = stage
      sink(progress, stage)
    }
  }

  @Synchronized
  fun flush(progress: Double, stage: String) {
    lastMs = System.currentTimeMillis()
    lastStage = stage
    sink(progress, stage)
  }
}
