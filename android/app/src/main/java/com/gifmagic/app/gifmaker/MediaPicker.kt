package com.gifmagic.app.gifmaker

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import java.util.concurrent.atomic.AtomicInteger

/**
 * System photo picker (videos only) via the Activity Result API. No storage permission needed.
 * Must be called on the main thread.
 */
object MediaPicker {
  private val counter = AtomicInteger()

  fun pickVideo(activity: Activity, onResult: (Uri?) -> Unit) {
    val component = activity as? ComponentActivity
      ?: throw GifError(GifError.INVALID_ARGUMENT, "Activity does not support result APIs")
    var launcher: ActivityResultLauncher<PickVisualMediaRequest>? = null
    launcher = component.activityResultRegistry.register(
      "gifmagic-pick-${counter.incrementAndGet()}",
      ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
      launcher?.unregister()
      if (uri != null) {
        // Keep access across restarts when the provider offers it (drafts reference this URI).
        try {
          activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
          // Not persistable for this provider; drafts handle "source no longer available".
        }
      }
      onResult(uri)
    }
    launcher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly))
  }
}
