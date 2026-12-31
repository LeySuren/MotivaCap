package com.rollidea.cards

import android.app.StatusBarManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.Icon
import android.os.Build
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
  private var attachedWebView: WebView? = null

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

    QuickCaptureInbox.setOnInboxUpdatedListener {
      runOnUiThread {
        attachedWebView?.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('motivacap:android-inbox-updated'));",
          null
        )
      }
    }
  }

  override fun onDestroy() {
    QuickCaptureInbox.setOnInboxUpdatedListener(null)
    attachedWebView = null
    super.onDestroy()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    attachedWebView = webView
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

        @JavascriptInterface
        fun drainQuickCaptureInbox(): String {
          return QuickCaptureInbox.drainAsJson(applicationContext)
        }

        @JavascriptInterface
        fun requestAddQuickSettingsTile(): Boolean {
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
          return try {
            val sbm = getSystemService(StatusBarManager::class.java) ?: return false
            val component = ComponentName(applicationContext, QuickCaptureTileService::class.java)
            val icon = Icon.createWithResource(applicationContext, R.drawable.ic_qs_quick_capture)
            sbm.requestAddTileService(
              component,
              getString(R.string.qs_tile_quick_capture),
              icon,
              mainExecutor
            ) { _ -> }
            true
          } catch (_: Exception) {
            false
          }
        }

        @JavascriptInterface
        fun requestPinQuickCaptureWidget(): Boolean {
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
          return try {
            val awm = AppWidgetManager.getInstance(applicationContext)
            if (!awm.isRequestPinAppWidgetSupported) return false
            val provider = ComponentName(applicationContext, QuickCaptureWidgetProvider::class.java)
            awm.requestPinAppWidget(provider, null, null)
          } catch (_: Exception) {
            false
          }
        }

        @JavascriptInterface
        fun openQuickCaptureDialog(): Boolean {
          return try {
            runOnUiThread {
              val intent = Intent(this@MainActivity, QuickCaptureActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
              }
              startActivity(intent)
            }
            true
          } catch (_: Exception) {
            false
          }
        }
      },
      "RollideaAndroid"
    )
  }
}
