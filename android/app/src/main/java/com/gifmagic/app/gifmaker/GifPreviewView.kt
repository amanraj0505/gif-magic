package com.gifmagic.app.gifmaker

import android.content.Context
import android.graphics.ImageDecoder
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.os.Build
import android.util.Log
import android.widget.ImageView
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.GifPreviewManagerDelegate
import com.facebook.react.viewmanagers.GifPreviewManagerInterface
import java.io.File
import java.util.concurrent.Executors

/**
 * Plays a GIF file with the platform decoder (AnimatedImageDrawable, API 28+). It decodes frames
 * as they are shown, so memory doesn't grow with the frame count. Fresco (<Image>) refuses GIFs
 * above a fixed width × height × frames total, which long or full-size exports exceed.
 */
class GifPreviewView(context: Context) : ImageView(context) {
  private var path: String? = null
  /** Bumped per load so a slow decode of an old path is dropped. */
  private var generation = 0

  init {
    scaleType = ScaleType.FIT_CENTER
  }

  fun setPath(value: String?) {
    val p = value?.removePrefix("file://")?.takeIf { it.isNotEmpty() }
    if (p == path) return
    path = p
    val gen = ++generation
    clear()
    if (p == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    val maxSide = resources.displayMetrics.let { maxOf(it.widthPixels, it.heightPixels) }
    loader.execute {
      val drawable = try {
        ImageDecoder.decodeDrawable(ImageDecoder.createSource(File(p))) { decoder, info, _ ->
          // Never decode above screen size (e.g. a 4K GIF): every frame would cost 4x the pixels.
          var sample = 1
          while (maxOf(info.size.width, info.size.height) / (sample * 2) >= maxSide) sample *= 2
          if (sample > 1) decoder.setTargetSampleSize(sample)
        }
      } catch (e: Exception) {
        Log.w(TAG, "GIF preview failed for $p", e)
        null
      }
      post {
        if (gen == generation && drawable != null) show(drawable)
        else (drawable as? Animatable)?.stop()
      }
    }
  }

  private fun show(drawable: Drawable) {
    setImageDrawable(drawable)
    if (isAttachedToWindow) (drawable as? Animatable)?.start()
  }

  private fun clear() {
    (drawable as? Animatable)?.stop()
    setImageDrawable(null)
  }

  /** The view is going away for good. */
  fun release() {
    generation++
    path = null
    clear()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    (drawable as? Animatable)?.start()
  }

  override fun onDetachedFromWindow() {
    (drawable as? Animatable)?.stop()
    super.onDetachedFromWindow()
  }

  companion object {
    private const val TAG = "GifPreview"
    private val loader = Executors.newSingleThreadExecutor()
  }
}

@ReactModule(name = GifPreviewManager.NAME)
class GifPreviewManager : SimpleViewManager<GifPreviewView>(), GifPreviewManagerInterface<GifPreviewView> {
  private val delegate = GifPreviewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<GifPreviewView> = delegate

  override fun getName() = NAME

  override fun createViewInstance(context: ThemedReactContext) = GifPreviewView(context)

  @ReactProp(name = "path")
  override fun setPath(view: GifPreviewView, value: String?) = view.setPath(value)

  override fun onDropViewInstance(view: GifPreviewView) {
    view.release()
    super.onDropViewInstance(view)
  }

  companion object {
    const val NAME = "GifPreview"
  }
}
