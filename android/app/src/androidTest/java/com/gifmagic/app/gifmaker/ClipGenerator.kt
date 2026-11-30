package com.gifmagic.app.gifmaker

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.opengl.EGL14
import android.opengl.EGLExt
import android.opengl.GLES20
import android.util.Log
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Generates deterministic synthetic test clips on device (no third-party content): a procedural
 * GL scene with gradients, moving shapes, fine texture and film grain, encoded with the hardware
 * encoder through an EGL input surface with explicit presentation timestamps.
 */
object ClipGenerator {
  private const val TAG = "ClipGenerator"

  class Clip(val file: File, val width: Int, val height: Int, val mime: String)

  /**
   * @return the clip actually produced; dimensions may be reduced if the device encoder cannot do
   * the requested size (logged), mime may fall back from HEVC to AVC.
   */
  fun generate(
    file: File,
    width: Int,
    height: Int,
    seconds: Double,
    fps: Int = 30,
    mime: String = MediaFormat.MIMETYPE_VIDEO_AVC,
    rotation: Int = 0,
    /** Variable frame rate: explicit presentation times (ms) instead of a fixed fps grid. */
    ptsMs: DoubleArray? = null,
    /** Paint frame i's index into the left 30 % as gray level [stampLevel](i). */
    stamp: Boolean = false,
  ): Clip {
    var m = mime
    var w = width
    var h = height
    if (!supports(m, w, h)) {
      // Prefer the requested size with AVC over a smaller HEVC clip.
      if (m != MediaFormat.MIMETYPE_VIDEO_AVC && supports(MediaFormat.MIMETYPE_VIDEO_AVC, w, h)) {
        m = MediaFormat.MIMETYPE_VIDEO_AVC
      } else {
        m = MediaFormat.MIMETYPE_VIDEO_AVC
        while (!supports(m, w, h) && w > 320) {
          w = (w * 3 / 4) and -16
          h = (h * 3 / 4) and -16
        }
      }
      Log.w(TAG, "Encoder can't do $mime ${width}x$height; using $m ${w}x$h")
    }
    if (file.exists() && file.length() > 0) return Clip(file, w, h, m)
    file.parentFile?.mkdirs()
    val tmp = File(file.path + ".part")

    val format = MediaFormat.createVideoFormat(m, w, h).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, (w * h * fps * 0.12).toInt().coerceAtMost(60_000_000))
      setInteger(MediaFormat.KEY_FRAME_RATE, fps)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    }
    val codec = MediaCodec.createEncoderByType(m)
    codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    val inputSurface = codec.createInputSurface()
    codec.start()

    val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    val ver = IntArray(2)
    EGL14.eglInitialize(display, ver, 0, ver, 1)
    val configs = arrayOfNulls<android.opengl.EGLConfig>(1)
    val num = IntArray(1)
    EGL14.eglChooseConfig(
      display,
      intArrayOf(
        EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
        EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL_RECORDABLE_ANDROID, 1, EGL14.EGL_NONE,
      ),
      0, configs, 0, 1, num, 0,
    )
    val ctx = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
    val surf = EGL14.eglCreateWindowSurface(display, configs[0], inputSurface, intArrayOf(EGL14.EGL_NONE), 0)
    EGL14.eglMakeCurrent(display, surf, surf, ctx)
    val program = program()
    val quad = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer()
      .put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)).also { it.position(0) }

    val muxer = MediaMuxer(tmp.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    muxer.setOrientationHint(rotation)
    var track = -1
    val info = MediaCodec.BufferInfo()
    val frames = ptsMs?.size ?: (seconds * fps).toInt().coerceAtLeast(1)

    fun drain(end: Boolean) {
      if (end) codec.signalEndOfInputStream()
      while (true) {
        val idx = codec.dequeueOutputBuffer(info, if (end) 10_000 else 0)
        if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) { if (!end) return else continue }
        if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { track = muxer.addTrack(codec.outputFormat); muxer.start(); continue }
        if (idx < 0) continue
        val buf = codec.getOutputBuffer(idx)!!
        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
        if (info.size > 0 && track >= 0) {
          buf.position(info.offset); buf.limit(info.offset + info.size)
          muxer.writeSampleData(track, buf, info)
        }
        codec.releaseOutputBuffer(idx, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
      }
    }

    try {
      GLES20.glViewport(0, 0, w, h)
      GLES20.glUseProgram(program)
      val aPos = GLES20.glGetAttribLocation(program, "aPos")
      GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 8, quad)
      GLES20.glEnableVertexAttribArray(aPos)
      val uT = GLES20.glGetUniformLocation(program, "uT")
      val uRes = GLES20.glGetUniformLocation(program, "uRes")
      val uStamp = GLES20.glGetUniformLocation(program, "uStamp")
      val uIndex = GLES20.glGetUniformLocation(program, "uIndex")
      for (i in 0 until frames) {
        drain(false)
        val tMs = ptsMs?.get(i) ?: (i * 1000.0 / fps)
        GLES20.glUniform1f(uT, (tMs / 1000.0).toFloat())
        GLES20.glUniform2f(uRes, w.toFloat(), h.toFloat())
        GLES20.glUniform1f(uStamp, if (stamp) 1f else 0f)
        GLES20.glUniform1f(uIndex, stampLevel(i) / 255f)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        EGLExt.eglPresentationTimeANDROID(display, surf, (tMs * 1_000_000).toLong())
        EGL14.eglSwapBuffers(display, surf)
      }
      drain(true)
    } finally {
      runCatching { muxer.stop() }
      muxer.release()
      codec.stop()
      codec.release()
      EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      EGL14.eglDestroySurface(display, surf)
      EGL14.eglDestroyContext(display, ctx)
      EGL14.eglTerminate(display)
      inputSurface.release()
    }
    tmp.renameTo(file)
    return Clip(file, w, h, m)
  }

  fun supports(mime: String, w: Int, h: Int): Boolean =
    MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
      info.isEncoder && info.supportedTypes.any { it.equals(mime, true) } &&
        runCatching { info.getCapabilitiesForType(mime).videoCapabilities?.isSizeSupported(w, h) == true }.getOrDefault(false)
    }

  private const val EGL_RECORDABLE_ANDROID = 0x3142

  /** Gray level stamped for frame [i] (widely spaced so quantization can't confuse neighbours). */
  fun stampLevel(i: Int): Int = (16 + i * 28).coerceAtMost(255)

  private fun program(): Int {
    fun shader(type: Int, src: String) = GLES20.glCreateShader(type).also {
      GLES20.glShaderSource(it, src); GLES20.glCompileShader(it)
    }
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0);}"))
    GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, SCENE))
    GLES20.glLinkProgram(p)
    return p
  }

  private const val SCENE = """
    precision highp float;
    varying vec2 vUv;
    uniform float uT;
    uniform vec2 uRes;
    uniform float uStamp;
    uniform float uIndex;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      float a = uRes.x / uRes.y;
      vec2 p = vec2(uv.x * a, uv.y);
      // Sky-to-ground gradient that slowly shifts hue.
      vec3 col = mix(vec3(0.95,0.55,0.25), vec3(0.15,0.35,0.75), uv.y + 0.1*sin(uT*0.7));
      // Fine "foliage" texture.
      float tex = sin(p.x*140.0 + sin(p.y*90.0)) * sin(p.y*120.0 + uT*0.5);
      col *= 0.85 + 0.15*tex;
      // Moving soft shapes.
      for (int i = 0; i < 5; i++) {
        float fi = float(i);
        vec2 c = vec2(0.5*a + 0.4*a*sin(uT*(0.4+0.13*fi) + fi*1.7), 0.5 + 0.35*cos(uT*(0.5+0.11*fi) + fi));
        float d = length(p - c);
        vec3 sc = 0.5 + 0.5*cos(vec3(0.0,2.0,4.0) + fi*1.3 + uT*0.2);
        col = mix(col, sc, smoothstep(0.16, 0.14, d));
      }
      // Camera-like grain.
      col += (hash(gl_FragCoord.xy + fract(uT)*97.0) - 0.5) * 0.06;
      if (uStamp > 0.5 && uv.x < 0.3) col = vec3(uIndex);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  """
}
