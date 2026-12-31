package com.rollidea.cards

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var rootContentView: View? = null

  private fun isSystemDarkMode(): Boolean {
    val mask = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    return mask == Configuration.UI_MODE_NIGHT_YES
  }

  private fun applySystemBars(colorInt: Int, isLightMode: Boolean) {
    rootContentView?.setBackgroundColor(colorInt)
    @Suppress("DEPRECATION")
    window.statusBarColor = colorInt
    @Suppress("DEPRECATION")
    window.navigationBarColor = colorInt
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = isLightMode
    controller.isAppearanceLightNavigationBars = isLightMode
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    val startDark = isSystemDarkMode()
    val initialColor = Color.parseColor(if (startDark) "#141210" else "#F5F2EB")
    val barStyle = if (startDark) {
      SystemBarStyle.dark(initialColor)
    } else {
      SystemBarStyle.light(initialColor, initialColor)
    }
    enableEdgeToEdge(
      statusBarStyle = barStyle,
      navigationBarStyle = barStyle
    )
    super.onCreate(savedInstanceState)

    val rootView: View = findViewById(android.R.id.content)
    rootContentView = rootView
    applySystemBars(initialColor, !startDark)

    // Keep WebView clear of status bar, display cutouts, foldable taskbar, gesture bar, and IME
    ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(rootView)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(
      object {
        @JavascriptInterface
        fun setSystemBars(bgHex: String, isLight: Boolean) {
          runOnUiThread {
            try {
              val parsed = Color.parseColor(bgHex)
              applySystemBars(parsed, isLight)
            } catch (_: Exception) {
              // Ignore malformed color strings
            }
          }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
          runOnUiThread {
            if (enabled) {
              window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
              window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
          }
        }
      },
      "RollideaAndroid"
    )
  }
}
