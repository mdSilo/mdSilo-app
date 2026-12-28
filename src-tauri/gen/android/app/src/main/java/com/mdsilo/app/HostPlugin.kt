package com.mdsilo.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.provider.Settings
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.View
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import kotlin.concurrent.thread

@InvokeArg
class CopyInArgs {
  lateinit var uri: String
  lateinit var dir: String
  /** without the dot; any if none */
  var extensions: List<String> = emptyList()
}

@InvokeArg
class WriteUriArgs {
  lateinit var uri: String
  lateinit var path: String
}

@InvokeArg
class OpenArgs {
  lateinit var target: String
}

@InvokeArg
class InstallArgs {
  lateinit var path: String
}

/** they update their apps themselves */
private val STORES = setOf("com.android.vending", "org.fdroid.fdroid")

@InvokeArg
class BarColorArgs {
  lateinit var color: String
}

/** What only the system can do for the app, called by src/android.rs. */
@TauriPlugin
class HostPlugin(private val activity: Activity) : Plugin(activity) {
  private val resolver get() = activity.contentResolver
  private var webView: WebView? = null

  override fun load(webView: WebView) {
    this.webView = webView
  }

  /** Copies the file of a URI picked into the dir, by its name; nothing if it is of another type. */
  @Command
  fun copyIn(invoke: Invoke) {
    val args = invoke.parseArgs(CopyInArgs::class.java)
    background(invoke) {
      val uri = Uri.parse(args.uri)
      val name = nameOf(uri)
      val type = name.substringAfterLast('.', "")
      if (args.extensions.isNotEmpty() && args.extensions.none { it.equals(type, ignoreCase = true) }) {
        return@background
      }
      val input = resolver.openInputStream(uri) ?: error("can't read the file")
      input.use { from ->
        File(args.dir, name).outputStream().use { from.copyTo(it) }
      }
    }
  }

  /** Writes the file of the path to a URI created in the save dialog. */
  @Command
  fun writeUri(invoke: Invoke) {
    val args = invoke.parseArgs(WriteUriArgs::class.java)
    background(invoke) {
      // truncated: the user may have chosen a longer file to replace
      val output = resolver.openOutputStream(Uri.parse(args.uri), "wt")
        ?: error("can't write the file")
      output.use { to -> File(args.path).inputStream().use { it.copyTo(to) } }
    }
  }

  /** Opens a link, or a file by its path. */
  @Command
  fun open(invoke: Invoke) {
    val target = invoke.parseArgs(OpenArgs::class.java).target.trim()
    try {
      val intent = Intent(Intent.ACTION_VIEW)
      if (target.startsWith("/") || target.startsWith("file://", ignoreCase = true)) {
        val file = File(if (target.startsWith("/")) target else Uri.parse(target).path ?: "")
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
        intent.setDataAndType(uri, type ?: "*/*")
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      } else {
        intent.data = Uri.parse(target)
      }
      activity.startActivity(intent)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject("can't open it: ${e.message}")
    }
  }

  /** Whether the app may replace itself: not a build a store updates. */
  @Command
  fun canUpdate(invoke: Invoke) {
    val from = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        activity.packageManager.getInstallSourceInfo(activity.packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        activity.packageManager.getInstallerPackageName(activity.packageName)
      }
    } catch (_: Exception) {
      null
    }
    invoke.resolve(JSObject().apply { put("can", from !in STORES) })
  }

  /**
   * Opens the installer of the system for the APK, which asks the user; first
   * the page to allow this app to install, if it is not yet. Android itself
   * refuses an APK not signed by the key of the app installed.
   */
  @Command
  fun install(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      val app = Uri.parse("package:${activity.packageName}")
      startActivityForResult(invoke, Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, app), "allowed")
    } else {
      openInstaller(invoke)
    }
  }

  @ActivityCallback
  fun allowed(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      invoke.reject("mdSilo is not allowed to install apps")
    } else {
      openInstaller(invoke)
    }
  }

  private fun openInstaller(invoke: Invoke) {
    try {
      val apk = File(invoke.parseArgs(InstallArgs::class.java).path)
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
      activity.startActivity(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      )
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject("can't open the installer: ${e.message}")
    }
  }

  /** The area behind the system bars, and their icons to be seen on it. */
  @Command
  fun barColor(invoke: Invoke) {
    val color = try {
      Color.parseColor(invoke.parseArgs(BarColorArgs::class.java).color)
    } catch (e: IllegalArgumentException) {
      return invoke.reject("not a color")
    }
    activity.runOnUiThread {
      activity.findViewById<View>(android.R.id.content).setBackgroundColor(color)
      val light = ColorUtils.calculateLuminance(color) > 0.5
      WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
        isAppearanceLightStatusBars = light
        isAppearanceLightNavigationBars = light
      }
      invoke.resolve()
    }
  }

  /** The print dialog for the page, where it can be saved as a PDF. */
  @Command
  fun print(invoke: Invoke) {
    activity.runOnUiThread {
      val page = webView ?: return@runOnUiThread invoke.reject("no page to print")
      val printer = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
        ?: return@runOnUiThread invoke.reject("no printing on this device")
      printer.print("mdSilo", page.createPrintDocumentAdapter("mdSilo"), PrintAttributes.Builder().build())
      invoke.resolve()
    }
  }

  /** The name of the file, given by another app: never a path. */
  private fun nameOf(uri: Uri): String {
    val shown = resolver
      .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }
    val name = (shown ?: uri.lastPathSegment ?: "")
      .replace(Regex("[/\\\\\\u0000]"), "_")
      .trimStart('.')
    return name.ifBlank { "file" }
  }

  private fun background(invoke: Invoke, work: () -> Unit) {
    thread(name = "host-files") {
      try {
        work()
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.javaClass.simpleName)
      }
    }
  }
}
