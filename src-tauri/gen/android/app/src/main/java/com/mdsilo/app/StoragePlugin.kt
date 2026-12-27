package com.mdsilo.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import androidx.activity.result.ActivityResult
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class PathOfArgs {
  lateinit var uri: String
}

/**
 * The files of the device by their paths, as on desktop: with the access to all
 * files (Android 11 and later), or the storage permission before it.
 */
@TauriPlugin(
  permissions = [
    Permission(
      strings = [Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE],
      alias = "storage",
    ),
  ],
)
class StoragePlugin(private val activity: Activity) : Plugin(activity) {
  private val granted
    get() =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
      else getPermissionState("storage") == PermissionState.GRANTED

  /** Whether the files can be accessed, and where they are. */
  @Command
  fun state(invoke: Invoke) = invoke.resolve(stateNow())

  private fun stateNow() = JSObject().apply {
    put("granted", granted)
    put("volumes", JSArray().also { list -> volumes().forEach(list::put) })
  }

  /** The storage of the device first, then e.g. an SD card. */
  private fun volumes(): List<JSObject> {
    val shared = Environment.getExternalStorageDirectory()
    val found = mutableListOf(volume(Build.MODEL, shared))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val manager = activity.getSystemService(Context.STORAGE_SERVICE) as StorageManager
      for (v in manager.storageVolumes) {
        val dir = v.directory ?: continue
        if (dir != shared) found += volume(v.getDescription(activity), dir)
      }
    }
    return found
  }

  private fun volume(name: String, dir: File) = JSObject().apply {
    put("name", name)
    put("path", dir.absolutePath)
  }

  /** Asks for the access: a page of the system's settings, or its dialog. */
  @Command
  fun request(invoke: Invoke) {
    if (granted) return invoke.resolve(stateNow())
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      return requestPermissionForAlias("storage", invoke, "requested")
    }
    val app = Uri.parse("package:${activity.packageName}")
    try {
      startActivityForResult(
        invoke,
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, app),
        "returned",
      )
    } catch (_: Exception) {
      // no page for one app on some devices: the list of apps
      startActivityForResult(
        invoke,
        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION),
        "returned",
      )
    }
  }

  @ActivityCallback
  fun returned(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) =
    invoke.resolve(stateNow())

  @PermissionCallback
  fun requested(invoke: Invoke) = invoke.resolve(stateNow())

  /** The path of a file picked, none if it is not on the device or not to be written. */
  @Command
  fun pathOf(invoke: Invoke) {
    val uri = Uri.parse(invoke.parseArgs(PathOfArgs::class.java).uri)
    val path = if (granted) {
      try {
        findPath(uri)
      } catch (_: Exception) {
        null
      }
    } else {
      null
    }
    invoke.resolve(JSObject().apply { put("path", path) })
  }

  private fun findPath(uri: Uri): String? {
    if (!DocumentsContract.isDocumentUri(activity, uri)) return null
    val id = DocumentsContract.getDocumentId(uri)
    val value = id.substringAfter(':')
    val path = when (uri.authority) {
      "com.android.externalstorage.documents" -> {
        val volume = id.substringBefore(':')
        val root = when (volume) {
          "primary" -> Environment.getExternalStorageDirectory()
          "home" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
          else -> File("/storage/$volume")
        }
        File(root, value).path
      }
      "com.android.providers.downloads.documents" ->
        if (id.startsWith("raw:")) value else mediaPath(value)
      "com.android.providers.media.documents" -> mediaPath(value)
      else -> null
    } ?: return null
    val file = File(path).canonicalFile
    // the name is checked too: an id of another table must not give another file
    val name = column(uri, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
    return file.path.takeIf { file.isFile && file.canRead() && file.canWrite() && file.name == name }
  }

  private fun mediaPath(id: String): String? {
    val number = id.toLongOrNull() ?: return null
    val file = MediaStore.Files.getContentUri("external", number)
    @Suppress("DEPRECATION")
    return column(file, MediaStore.MediaColumns.DATA)
  }

  private fun column(uri: Uri, name: String) =
    activity.contentResolver.query(uri, arrayOf(name), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }
}
