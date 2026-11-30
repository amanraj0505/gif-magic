package com.gifmagic.app.gifmaker

import android.graphics.Bitmap
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLUtils
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * Offscreen GL ES 2 renderer owned by a single thread.
 *
 * One draw samples the decoder's external OES texture with rotation + crop + scale folded into
 * per-vertex texture coordinates (multi-tap box filter for clean downscaling), then an optional
 * second quad alpha-blends the overlay PNG. The result is read back with glReadPixels into a
 * reused direct buffer, top row first.
 */
class GlRenderer {
  private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var context: EGLContext = EGL14.EGL_NO_CONTEXT
  private var surface: EGLSurface = EGL14.EGL_NO_SURFACE

  private var videoProgram = 0
  private var overlayProgram = 0
  var oesTexture = 0
    private set
  private var overlayTexture = 0
  private var fbo = 0
  private var fboTexture = 0
  var outWidth = 0
    private set
  var outHeight = 0
    private set
  private var readBuffer: ByteBuffer? = null
  private var eglConfig: EGLConfig? = null
  private var rgbaTexture = 0
  private var rgbaTexW = 0
  private var rgbaTexH = 0
  private var uploadBuffer: ByteBuffer? = null

  private val quad: FloatBuffer = floatBuffer(16)
  private val overlayQuad: FloatBuffer = floatBuffer(16)
  private val texCorners = FloatArray(8)
  private val tmp = FloatArray(4)
  private val tmpOut = FloatArray(4)

  /** An encoder input surface wrapped as an EGL window surface. */
  class WindowTarget(val eglSurface: EGLSurface, val width: Int, val height: Int)

  /** @param recordable also allow window surfaces that feed a video encoder (MP4 export). */
  fun init(recordable: Boolean = false) {
    display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    if (display == EGL14.EGL_NO_DISPLAY) throw GlException("eglGetDisplay failed")
    val version = IntArray(2)
    if (!EGL14.eglInitialize(display, version, 0, version, 1)) throw GlException("eglInitialize failed")
    val attribs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
      EGL14.EGL_SURFACE_TYPE, if (recordable) EGL14.EGL_PBUFFER_BIT or EGL14.EGL_WINDOW_BIT else EGL14.EGL_PBUFFER_BIT,
      *(if (recordable) intArrayOf(EGL_RECORDABLE_ANDROID, 1) else IntArray(0)),
      EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val num = IntArray(1)
    if (!EGL14.eglChooseConfig(display, attribs, 0, configs, 0, 1, num, 0) || num[0] == 0) {
      throw GlException("eglChooseConfig failed")
    }
    val config = configs[0]!!
    eglConfig = config
    context = EGL14.eglCreateContext(
      display, config, EGL14.EGL_NO_CONTEXT,
      intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0,
    )
    if (context == EGL14.EGL_NO_CONTEXT) throw GlException("eglCreateContext failed")
    surface = EGL14.eglCreatePbufferSurface(
      display, config, intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0,
    )
    if (surface == EGL14.EGL_NO_SURFACE) throw GlException("eglCreatePbufferSurface failed")
    if (!EGL14.eglMakeCurrent(display, surface, surface, context)) throw GlException("eglMakeCurrent failed")

    videoProgram = buildProgram(VERTEX, FRAGMENT_OES)
    overlayProgram = buildProgram(VERTEX, FRAGMENT_2D)

    val tex = IntArray(1)
    GLES20.glGenTextures(1, tex, 0)
    oesTexture = tex[0]
    GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTexture)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    checkGl("init")
  }

  /** (Re)allocates the FBO and readback buffer for an output size. */
  fun setOutputSize(w: Int, h: Int) {
    if (w == outWidth && h == outHeight && fbo != 0) return
    deleteFbo()
    val ids = IntArray(1)
    GLES20.glGenTextures(1, ids, 0)
    fboTexture = ids[0]
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, fboTexture)
    GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glGenFramebuffers(1, ids, 0)
    fbo = ids[0]
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo)
    GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, fboTexture, 0)
    val status = GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER)
    if (status != GLES20.GL_FRAMEBUFFER_COMPLETE) throw GlException("FBO incomplete: $status")
    outWidth = w
    outHeight = h
    val needed = w * h * 4
    val rb = readBuffer
    if (rb == null || rb.capacity() < needed) {
      readBuffer = ByteBuffer.allocateDirect(needed).order(ByteOrder.nativeOrder())
    }
    checkGl("setOutputSize")
  }

  /** Uploads the overlay bitmap once (premultiplied RGBA). */
  fun setOverlay(bitmap: Bitmap?) {
    if (overlayTexture != 0) {
      GLES20.glDeleteTextures(1, intArrayOf(overlayTexture), 0)
      overlayTexture = 0
    }
    if (bitmap == null) return
    val ids = IntArray(1)
    GLES20.glGenTextures(1, ids, 0)
    overlayTexture = ids[0]
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, overlayTexture)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bitmap, 0)
    checkGl("setOverlay")
  }

  /**
   * Draws the current external texture into the FBO and reads it back into [dst] (RGBA, top row first).
   *
   * @param stMatrix SurfaceTexture transform matrix for the latched frame.
   * @param rotation clockwise rotation (0/90/180/270) to apply to the coded frame for display.
   * @param crop normalized crop rect (x, y, w, h) in display space, top-left origin.
   */
  fun renderAndRead(stMatrix: FloatArray, rotation: Int, crop: FloatArray, srcCodedW: Int, srcCodedH: Int, dst: ByteArray) {
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo)
    GLES20.glViewport(0, 0, outWidth, outHeight)
    drawVideo(stMatrix, rotation, crop, srcCodedW, srcCodedH, outWidth, outHeight, displayOrientation = false)
    val buf = readBuffer!!
    buf.clear()
    GLES20.glReadPixels(0, 0, outWidth, outHeight, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf)
    checkGl("readPixels")
    buf.position(0)
    buf.get(dst, 0, outWidth * outHeight * 4)
  }

  fun createWindowTarget(surface: android.view.Surface, width: Int, height: Int): WindowTarget {
    val s = EGL14.eglCreateWindowSurface(display, eglConfig, surface, intArrayOf(EGL14.EGL_NONE), 0)
    if (s == EGL14.EGL_NO_SURFACE) throw GlException("eglCreateWindowSurface failed")
    return WindowTarget(s, width, height)
  }

  fun releaseWindowTarget(t: WindowTarget) {
    EGL14.eglMakeCurrent(display, surface, surface, context)
    EGL14.eglDestroySurface(display, t.eglSurface)
  }

  /** Draws the latched video frame (+ overlay) onto an encoder surface with a presentation time. */
  fun drawVideoToWindow(t: WindowTarget, stMatrix: FloatArray, rotation: Int, crop: FloatArray, srcCodedW: Int, srcCodedH: Int, ptsNs: Long) {
    makeCurrent(t.eglSurface)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    GLES20.glViewport(0, 0, t.width, t.height)
    drawVideo(stMatrix, rotation, crop, srcCodedW, srcCodedH, t.width, t.height, displayOrientation = true)
    present(t, ptsNs)
  }

  /** Uploads an RGBA frame (top row first, overlay already composited) and draws it onto an encoder surface. */
  fun drawRgbaToWindow(t: WindowTarget, rgba: ByteArray, w: Int, h: Int, ptsNs: Long) {
    makeCurrent(t.eglSurface)
    val bytes = w * h * 4
    val up = uploadBuffer?.takeIf { it.capacity() >= bytes } ?: ByteBuffer.allocateDirect(bytes).order(ByteOrder.nativeOrder()).also { uploadBuffer = it }
    up.clear()
    up.put(rgba, 0, bytes)
    up.position(0)
    if (rgbaTexture == 0) {
      val ids = IntArray(1)
      GLES20.glGenTextures(1, ids, 0)
      rgbaTexture = ids[0]
    }
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, rgbaTexture)
    if (rgbaTexW != w || rgbaTexH != h) {
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
      GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
      GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, up)
      rgbaTexW = w
      rgbaTexH = h
    } else {
      GLES20.glTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, w, h, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, up)
    }
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    GLES20.glViewport(0, 0, t.width, t.height)
    GLES20.glDisable(GLES20.GL_BLEND)
    overlayQuad.clear()
    for (corner in 0 until 4) {
      val u = (corner and 1).toFloat()
      val v = (corner shr 1).toFloat()
      // Texture row 0 (t = 0) is the image top; on a window surface the top is clip y = +1.
      overlayQuad.put(2f * u - 1f).put(1f - 2f * v).put(u).put(v)
    }
    overlayQuad.position(0)
    GLES20.glUseProgram(overlayProgram)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(overlayProgram, "uTex"), 0)
    drawQuad(overlayProgram, overlayQuad)
    present(t, ptsNs)
  }

  private fun present(t: WindowTarget, ptsNs: Long) {
    checkGl("drawToWindow")
    EGLExt.eglPresentationTimeANDROID(display, t.eglSurface, ptsNs)
    if (!EGL14.eglSwapBuffers(display, t.eglSurface)) throw GlException("eglSwapBuffers failed")
    makeCurrent(surface)
  }

  private fun makeCurrent(s: EGLSurface) {
    if (!EGL14.eglMakeCurrent(display, s, s, context)) throw GlException("eglMakeCurrent failed")
  }

  /**
   * Draws the external video texture with rotation + crop + filtered scale (+ overlay) into the
   * currently bound framebuffer. [displayOrientation] puts the image top at clip y = +1 (window
   * surfaces); otherwise the top is at y = -1 so glReadPixels returns the top row first.
   */
  private fun drawVideo(
    stMatrix: FloatArray,
    rotation: Int,
    crop: FloatArray,
    srcCodedW: Int,
    srcCodedH: Int,
    outWidth: Int,
    outHeight: Int,
    displayOrientation: Boolean,
  ) {
    GLES20.glDisable(GLES20.GL_BLEND)
    val ySign = if (displayOrientation) -1f else 1f

    // Texture coordinates for output corners (u, v) with v = 0 at the top of the output image.
    // Vertex order: (0,0) (1,0) (0,1) (1,1) in output space; clip y = 2v - 1 so row 0 reads back first.
    for (corner in 0 until 4) {
      val u = (corner and 1).toFloat()
      val v = (corner shr 1).toFloat()
      displayToTex(crop[0] + u * crop[2], crop[1] + v * crop[3], rotation, stMatrix, corner)
    }
    // Footprint of one output pixel in texture space, for the box filter.
    val stepXs = (texCorners[2] - texCorners[0]) / outWidth
    val stepXt = (texCorners[3] - texCorners[1]) / outWidth
    val stepYs = (texCorners[4] - texCorners[0]) / outHeight
    val stepYt = (texCorners[5] - texCorners[1]) / outHeight

    quad.clear()
    for (corner in 0 until 4) {
      val u = (corner and 1).toFloat()
      val v = (corner shr 1).toFloat()
      quad.put(2f * u - 1f).put(ySign * (2f * v - 1f)).put(texCorners[corner * 2]).put(texCorners[corner * 2 + 1])
    }
    quad.position(0)

    GLES20.glUseProgram(videoProgram)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTexture)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(videoProgram, "uTex"), 0)
    GLES20.glUniform4f(GLES20.glGetUniformLocation(videoProgram, "uStep"), stepXs, stepXt, stepYs, stepYt)
    // Taps are only useful when downscaling; collapse them for upscales to avoid blur.
    val texelsPerPixel = maxOf(
      kotlin.math.abs(stepXs) * srcCodedW, kotlin.math.abs(stepXt) * srcCodedH,
      kotlin.math.abs(stepYs) * srcCodedW, kotlin.math.abs(stepYt) * srcCodedH,
    )
    GLES20.glUniform1f(GLES20.glGetUniformLocation(videoProgram, "uSpread"), if (texelsPerPixel > 1.2f) 1f else 0f)
    drawQuad(videoProgram, quad)

    if (overlayTexture != 0) {
      GLES20.glEnable(GLES20.GL_BLEND)
      GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
      overlayQuad.clear()
      for (corner in 0 until 4) {
        val u = (corner and 1).toFloat()
        val v = (corner shr 1).toFloat()
        overlayQuad.put(2f * u - 1f).put(ySign * (2f * v - 1f)).put(u).put(v)
      }
      overlayQuad.position(0)
      GLES20.glUseProgram(overlayProgram)
      GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, overlayTexture)
      GLES20.glUniform1i(GLES20.glGetUniformLocation(overlayProgram, "uTex"), 0)
      drawQuad(overlayProgram, overlayQuad)
      GLES20.glDisable(GLES20.GL_BLEND)
    }
  }


  /** Maps a display-space point to SurfaceTexture coordinates and stores it in texCorners[corner]. */
  private fun displayToTex(dx: Float, dy: Float, rotation: Int, st: FloatArray, corner: Int) {
    // Undo display rotation to get the coded-frame point (top-left origin).
    val fx: Float
    val fy: Float
    when (rotation) {
      90 -> { fx = dy; fy = 1f - dx }
      180 -> { fx = 1f - dx; fy = 1f - dy }
      270 -> { fx = 1f - dy; fy = dx }
      else -> { fx = dx; fy = dy }
    }
    // GL texture convention: t = 0 at the bottom of the image.
    tmp[0] = fx; tmp[1] = 1f - fy; tmp[2] = 0f; tmp[3] = 1f
    android.opengl.Matrix.multiplyMV(tmpOut, 0, st, 0, tmp, 0)
    texCorners[corner * 2] = tmpOut[0]
    texCorners[corner * 2 + 1] = tmpOut[1]
  }

  private fun drawQuad(program: Int, data: FloatBuffer) {
    val aPos = GLES20.glGetAttribLocation(program, "aPos")
    val aTex = GLES20.glGetAttribLocation(program, "aTex")
    data.position(0)
    GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, data)
    GLES20.glEnableVertexAttribArray(aPos)
    data.position(2)
    GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 16, data)
    GLES20.glEnableVertexAttribArray(aTex)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glDisableVertexAttribArray(aPos)
    GLES20.glDisableVertexAttribArray(aTex)
  }

  private fun deleteFbo() {
    if (fbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(fbo), 0)
    if (fboTexture != 0) GLES20.glDeleteTextures(1, intArrayOf(fboTexture), 0)
    fbo = 0
    fboTexture = 0
    outWidth = 0
    outHeight = 0
  }

  fun release() {
    if (display != EGL14.EGL_NO_DISPLAY) {
      if (context != EGL14.EGL_NO_CONTEXT) {
        EGL14.eglMakeCurrent(display, surface, surface, context)
        deleteFbo()
        if (overlayTexture != 0) GLES20.glDeleteTextures(1, intArrayOf(overlayTexture), 0)
        if (rgbaTexture != 0) GLES20.glDeleteTextures(1, intArrayOf(rgbaTexture), 0)
        if (oesTexture != 0) GLES20.glDeleteTextures(1, intArrayOf(oesTexture), 0)
        if (videoProgram != 0) GLES20.glDeleteProgram(videoProgram)
        if (overlayProgram != 0) GLES20.glDeleteProgram(overlayProgram)
      }
      EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
      if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context)
      EGL14.eglReleaseThread()
      EGL14.eglTerminate(display)
    }
    display = EGL14.EGL_NO_DISPLAY
    context = EGL14.EGL_NO_CONTEXT
    surface = EGL14.EGL_NO_SURFACE
    overlayTexture = 0
    oesTexture = 0
    rgbaTexture = 0
    rgbaTexW = 0
    rgbaTexH = 0
    readBuffer = null
    uploadBuffer = null
  }

  private fun buildProgram(vs: String, fs: String): Int {
    val v = compile(GLES20.GL_VERTEX_SHADER, vs)
    val f = compile(GLES20.GL_FRAGMENT_SHADER, fs)
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, v)
    GLES20.glAttachShader(p, f)
    GLES20.glLinkProgram(p)
    val ok = IntArray(1)
    GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
    GLES20.glDeleteShader(v)
    GLES20.glDeleteShader(f)
    if (ok[0] == 0) {
      val log = GLES20.glGetProgramInfoLog(p)
      GLES20.glDeleteProgram(p)
      throw GlException("link failed: $log")
    }
    return p
  }

  private fun compile(type: Int, src: String): Int {
    val s = GLES20.glCreateShader(type)
    GLES20.glShaderSource(s, src)
    GLES20.glCompileShader(s)
    val ok = IntArray(1)
    GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
    if (ok[0] == 0) {
      val log = GLES20.glGetShaderInfoLog(s)
      GLES20.glDeleteShader(s)
      throw GlException("compile failed: $log")
    }
    return s
  }

  private fun checkGl(op: String) {
    val err = GLES20.glGetError()
    if (err != GLES20.GL_NO_ERROR) throw GlException("$op: glError 0x${Integer.toHexString(err)}")
  }

  class GlException(message: String) : RuntimeException(message)

  companion object {
    private const val EGL_RECORDABLE_ANDROID = 0x3142

    private fun floatBuffer(n: Int): FloatBuffer =
      ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

    private const val VERTEX = """
      attribute vec2 aPos;
      attribute vec2 aTex;
      varying vec2 vTex;
      void main() {
        gl_Position = vec4(aPos, 0.0, 1.0);
        vTex = aTex;
      }
    """

    // 3x3 box filter spread across one output pixel's footprint (each tap is bilinear).
    private const val FRAGMENT_OES = """
      #extension GL_OES_EGL_image_external : require
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      varying vec2 vTex;
      uniform samplerExternalOES uTex;
      uniform vec4 uStep;
      uniform float uSpread;
      void main() {
        vec2 sx = uStep.xy * (uSpread / 3.0);
        vec2 sy = uStep.zw * (uSpread / 3.0);
        vec4 c = texture2D(uTex, vTex);
        c += texture2D(uTex, vTex - sx);
        c += texture2D(uTex, vTex + sx);
        c += texture2D(uTex, vTex - sy);
        c += texture2D(uTex, vTex + sy);
        c += texture2D(uTex, vTex - sx - sy);
        c += texture2D(uTex, vTex + sx - sy);
        c += texture2D(uTex, vTex - sx + sy);
        c += texture2D(uTex, vTex + sx + sy);
        gl_FragColor = vec4(c.rgb / 9.0, 1.0);
      }
    """

    private const val FRAGMENT_2D = """
      precision mediump float;
      varying vec2 vTex;
      uniform sampler2D uTex;
      void main() {
        gl_FragColor = texture2D(uTex, vTex);
      }
    """
  }
}
