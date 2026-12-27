package com.mdsilo.app

import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    insetContent()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    this.webView = webView
    // two fingers zoom a PDF or an image, by the page, not the whole app
    webView.settings.setSupportZoom(false)
    handleBack(webView)
  }

  /**
   * The activity stays on a change of the font size of the system, see
   * configChanges: the page follows it here, a WebView reads it once.
   */
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    webView?.settings?.textZoom = Math.round(100 * newConfig.fontScale)
  }

  /**
   * Back is answered by the page, see src/host/android/back.ts: it closes what
   * is open, or shows the view before. With nothing to go back to, the app goes
   * to the background: finishing the activity, Tauri's default, ends the process.
   */
  private fun handleBack(webView: WebView) {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("Boolean(window.mdsiloBack?.())") { done ->
          if (done != "true") moveTaskToBack(true)
        }
      }
    })
  }

  /**
   * Keeps the page clear of the system bars, the display cutout and the
   * keyboard: Android draws apps edge to edge. The area behind the bars shows
   * the background of the content, see HostPlugin.barColor.
   */
  private fun insetContent() {
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val i = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(i.left, i.top, i.right, i.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
