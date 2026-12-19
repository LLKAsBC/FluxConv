package io.github.fluxconv

import android.Manifest
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.system.Os
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : TauriActivity() {
  private var bridgeWebView: WebView? = null
  private lateinit var folderPickerLauncher: ActivityResultLauncher<Uri?>
  private var pendingFolderCallbackId: String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    Os.setenv("FLUXCONV_NATIVE_LIB_DIR", applicationInfo.nativeLibraryDir, true)
    updateDefaultOutputEnv()

    folderPickerLauncher = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      val cbId = pendingFolderCallbackId
      pendingFolderCallbackId = null
      val resolved = if (uri != null) resolveTreeUriToPath(uri) else null
      if (cbId != null) {
        sendCallbackToWeb(cbId, resolved)
      }
    }

    super.onCreate(savedInstanceState)

    // 首次启动时若缺少 Android 10 及以下运行时权限，主动弹出系统授权对话框
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R && !checkStorageGranted()) {
      ActivityCompat.requestPermissions(
        this,
        arrayOf(
          Manifest.permission.READ_EXTERNAL_STORAGE,
          Manifest.permission.WRITE_EXTERNAL_STORAGE
        ),
        1001
      )
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    bridgeWebView = webView
    webView.addJavascriptInterface(FluxAndroidBridge(), "FluxAndroid")
  }

  override fun onResume() {
    super.onResume()
    updateDefaultOutputEnv()
    bridgeWebView?.post {
      bridgeWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('flux-android-resume'));",
        null
      )
    }
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    updateDefaultOutputEnv()
    bridgeWebView?.post {
      bridgeWebView?.evaluateJavascript(
        "window.dispatchEvent(new Event('flux-android-resume'));",
        null
      )
    }
  }

  private fun checkStorageGranted(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) ==
        PackageManager.PERMISSION_GRANTED &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
        PackageManager.PERMISSION_GRANTED
    }
  }

  private fun computeDefaultOutputDir(): File {
    val dir = if (checkStorageGranted()) {
      File(
        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
        "FluxConv"
      )
    } else {
      File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir, "FluxConv")
    }
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }

  private fun updateDefaultOutputEnv() {
    try {
      val dir = computeDefaultOutputDir()
      Os.setenv("FLUXCONV_DEFAULT_OUTPUT_DIR", dir.absolutePath, true)
    } catch (_: Exception) {
    }
  }

  private fun sendCallbackToWeb(callbackId: String, value: String?) {
    val quotedId = JSONObject.quote(callbackId)
    val quotedVal = if (value != null) JSONObject.quote(value) else "null"
    bridgeWebView?.post {
      bridgeWebView?.evaluateJavascript(
        "window.__fluxAndroidCallback && window.__fluxAndroidCallback($quotedId, $quotedVal);",
        null
      )
    }
  }

  private fun resolveTreeUriToPath(treeUri: Uri): String? {
    return try {
      val docId = DocumentsContract.getTreeDocumentId(treeUri)
      val parts = docId.split(":", limit = 2)
      val volume = parts.getOrNull(0) ?: return null
      val rel = parts.getOrNull(1) ?: ""
      val base = if (volume.equals("primary", ignoreCase = true)) {
        Environment.getExternalStorageDirectory().absolutePath
      } else {
        "/storage/$volume"
      }
      if (rel.isEmpty()) base else "$base/$rel"
    } catch (_: Exception) {
      null
    }
  }

  private fun queryDataColumn(uri: Uri, selection: String? = null, selectionArgs: Array<String>? = null): String? {
    val projection = arrayOf(MediaStore.MediaColumns.DATA)
    return try {
      contentResolver.query(uri, projection, selection, selectionArgs, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(MediaStore.MediaColumns.DATA)
          if (idx >= 0) cursor.getString(idx) else null
        } else null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun resolveContentUriDirect(uri: Uri): String? {
    try {
      if (DocumentsContract.isDocumentUri(this, uri)) {
        val docId = DocumentsContract.getDocumentId(uri)
        when (uri.authority) {
          "com.android.externalstorage.documents" -> {
            val parts = docId.split(":", limit = 2)
            val volume = parts.getOrNull(0) ?: ""
            val rel = parts.getOrNull(1) ?: ""
            val base = if (volume.equals("primary", ignoreCase = true)) {
              Environment.getExternalStorageDirectory().absolutePath
            } else {
              "/storage/$volume"
            }
            return if (rel.isEmpty()) base else "$base/$rel"
          }
          "com.android.providers.downloads.documents" -> {
            if (docId.startsWith("raw:")) {
              return docId.removePrefix("raw:")
            }
            if (docId.startsWith("msf:")) {
              val id = docId.removePrefix("msf:")
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                queryDataColumn(
                  MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                  "_id=?",
                  arrayOf(id)
                )?.let { return it }
              }
              queryDataColumn(
                MediaStore.Files.getContentUri("external"),
                "_id=?",
                arrayOf(id)
              )?.let { return it }
            }
            val numericId = docId.toLongOrNull()
            if (numericId != null) {
              val contentUri = ContentUris.withAppendedId(
                Uri.parse("content://downloads/public_downloads"),
                numericId
              )
              queryDataColumn(contentUri)?.let { return it }
            }
          }
          "com.android.providers.media.documents" -> {
            val parts = docId.split(":", limit = 2)
            val type = parts.getOrNull(0)
            val id = parts.getOrNull(1) ?: return null
            val contentUri = when (type) {
              "image" -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
              "video" -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
              "audio" -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
              else -> MediaStore.Files.getContentUri("external")
            }
            queryDataColumn(contentUri, "_id=?", arrayOf(id))?.let { return it }
          }
        }
      }
      if ("content".equals(uri.scheme, ignoreCase = true)) {
        queryDataColumn(uri)?.let { return it }
      }
      if ("file".equals(uri.scheme, ignoreCase = true)) {
        return uri.path
      }
    } catch (_: Exception) {
    }
    return null
  }

  private fun getDisplayName(uri: Uri): String {
    try {
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) {
            val name = c.getString(idx)
            if (!name.isNullOrBlank()) return name
          }
        }
      }
    } catch (_: Exception) {
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')
      ?: "file_${System.currentTimeMillis()}"
  }

  private fun copyContentUriToCache(uri: Uri): String? {
    return try {
      val importDir = File(externalCacheDir ?: cacheDir, "flux_imports")
      if (!importDir.exists()) importDir.mkdirs()
      val safeName = getDisplayName(uri).replace(Regex("[\\\\/:*?\"<>|]"), "_")
      val dst = File(importDir, safeName)
      contentResolver.openInputStream(uri)?.use { input ->
        FileOutputStream(dst).use { output ->
          input.copyTo(output, bufferSize = 64 * 1024)
        }
      } ?: return null
      dst.absolutePath
    } catch (_: Exception) {
      null
    }
  }

  inner class FluxAndroidBridge {
    @JavascriptInterface
    fun isAndroid(): Boolean = true

    @JavascriptInterface
    fun hasStoragePermission(): Boolean = checkStorageGranted()

    @JavascriptInterface
    fun requestStoragePermission() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          try {
            val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
              data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
          } catch (_: Exception) {
            try {
              startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
            } catch (_: Exception) {
            }
          }
        } else {
          ActivityCompat.requestPermissions(
            this@MainActivity,
            arrayOf(
              Manifest.permission.READ_EXTERNAL_STORAGE,
              Manifest.permission.WRITE_EXTERNAL_STORAGE
            ),
            1001
          )
        }
      }
    }

    @JavascriptInterface
    fun resolvePath(rawPath: String): String {
      if (rawPath.startsWith("file://")) {
        return Uri.parse(rawPath).path ?: rawPath.removePrefix("file://")
      }
      if (!rawPath.startsWith("content://")) {
        return rawPath
      }
      val uri = Uri.parse(rawPath)
      val direct = resolveContentUriDirect(uri)
      if (!direct.isNullOrBlank()) {
        val f = File(direct)
        if (f.exists() && f.canRead()) {
          return direct
        }
      }
      // 无直接路径可读权限时（或云端/虚拟文档），自动流式缓存到本地可读目录
      return copyContentUriToCache(uri) ?: direct ?: rawPath
    }

    @JavascriptInterface
    fun pickFolder(callbackId: String) {
      runOnUiThread {
        pendingFolderCallbackId = callbackId
        folderPickerLauncher.launch(null)
      }
    }

    @JavascriptInterface
    fun getDefaultOutputDir(): String {
      return computeDefaultOutputDir().absolutePath
    }

    @JavascriptInterface
    fun scanMediaFile(path: String) {
      if (path.isNotBlank()) {
        MediaScannerConnection.scanFile(this@MainActivity, arrayOf(path), null, null)
      }
    }
  }
}
