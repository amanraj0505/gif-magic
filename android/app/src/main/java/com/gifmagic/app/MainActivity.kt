package com.gifmagic.app

import android.os.Bundle
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    // Brand splash (Theme.GIFMagic.Starting) until the first frame; no hold, so cold start stays fast.
    installSplashScreen()
    // react-native-screens: don't restore fragments the JS side no longer knows about.
    super.onCreate(null)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "GIFMagic"

  /** New Architecture is always on in RN 0.88; the delegate no longer takes a Fabric flag. */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName)
}
