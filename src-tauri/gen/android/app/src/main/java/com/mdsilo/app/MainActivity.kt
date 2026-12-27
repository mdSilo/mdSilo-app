package com.mdsilo.app

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    insetContent()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    handleBack(webView)
  }

  /**
   * Back goes back in the page's history, and at its start puts the app in the
   * background: finishing the activity, Tauri's default, ends the process.
   */
  private fun handleBack(webView: WebView) {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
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
