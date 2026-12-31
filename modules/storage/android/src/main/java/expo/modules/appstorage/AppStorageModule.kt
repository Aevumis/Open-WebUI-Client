package expo.modules.appstorage

import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.stream.Collectors
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.InflaterInputStream

private fun inflate(data: ByteArray) =
  InflaterInputStream(data.inputStream()).use { String(it.readBytes()) }

private const val DOWNLOADS = "downloads"

private fun viewIntent(context: Context, uri: Uri) =
  Intent(Intent.ACTION_VIEW)
    .setDataAndType(uri, context.contentResolver.getType(uri))
    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)

/** See lib/native-storage.ts. */
class AppStorageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AppStorage")

    AsyncFunction("deflate") { text: String ->
      val out = ByteArrayOutputStream(text.length / 3 + 64)
      val deflater = Deflater()
      try {
        DeflaterOutputStream(out, deflater).use { it.write(text.toByteArray()) }
      } finally {
        deflater.end()
      }
      out.toByteArray()
    }

    AsyncFunction("inflate") { data: ByteArray -> inflate(data) }

    /** For each text, whether it contains this one, which has to be in lower case. */
    AsyncFunction("contain") { data: List<ByteArray>, needle: String ->
      data.parallelStream()
        .map { inflate(it).lowercase(Locale.ROOT).contains(needle) }
        .collect(Collectors.toList())
    }

    AsyncFunction("saveCookies") {
      CookieManager.getInstance().flush()
    }

    /** Returns where the file is, or null on Android 9 and older, which need a permission for it. */
    AsyncFunction("saveToDownloads") { name: String, type: String, base64: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction null
      val resolver = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).contentResolver
      // Android adds another extension if the type doesn't match the one in the name.
      val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
      val mime = if (extension.isEmpty()) type.substringBefore(';')
        else MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, name)
        put(MediaStore.Downloads.MIME_TYPE, mime)
        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        ?: throw IOException("Can't create the file")
      try {
        (resolver.openOutputStream(uri) ?: throw IOException("Can't write the file")).use {
          it.write(Base64.decode(base64, Base64.DEFAULT))
        }
        resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
      } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
      }
      uri.toString()
    }

    /** Opens a downloaded file in the app for its type. Fails if there is none. */
    AsyncFunction("openDownload") { uri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      context.startActivity(viewIntent(context, Uri.parse(uri)))
    }

    AsyncFunction("shareDownload") { uri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val parsed = Uri.parse(uri)
      val send = Intent(Intent.ACTION_SEND)
        .setType(context.contentResolver.getType(parsed) ?: "application/octet-stream")
        .putExtra(Intent.EXTRA_STREAM, parsed)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      send.clipData = ClipData.newRawUri(null, parsed) // The permission covers only what is in here.
      context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Silent, because the app shows a message too. Does nothing if notifications aren't allowed. */
    AsyncFunction("notifyDownload") { uri: String, name: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(DOWNLOADS, "Downloads", NotificationManager.IMPORTANCE_LOW)
      )
      val view = viewIntent(context, Uri.parse(uri))
      // A tap can't report that no app opens the file, so show the list of downloads then.
      val target = if (view.resolveActivity(context.packageManager) != null) view
        else Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val id = uri.hashCode()
      manager.notify(
        DOWNLOADS,
        id,
        Notification.Builder(context, DOWNLOADS)
          .setSmallIcon(android.R.drawable.stat_sys_download_done)
          .setContentTitle(name)
          .setContentText("Saved to Downloads")
          .setAutoCancel(true)
          // Each on its own. Android's group of several would open this app instead of a file.
          .setGroup(uri)
          .setContentIntent(PendingIntent.getActivity(context, id, target, PendingIntent.FLAG_IMMUTABLE))
          .build()
      )
    }

    /** Files that were only needed to hand them to the page or to another app. */
    AsyncFunction("deleteOldTempFiles") { maxAgeMs: Double ->
      val context = appContext.reactContext ?: return@AsyncFunction 0
      // The WebView component keeps every photo and video taken for an upload here.
      val captured = context.getExternalFilesDir(null)
        ?.listFiles { f -> f.isFile && f.name.matches(Regex("(image|video)-\\d+.*\\.(jpg|mp4)")) }
      val copies = listOf("downloads", "shared").flatMap { name ->
        File(context.cacheDir, name).walkBottomUp().filter { it.name != name }.toList()
      }
      val before = System.currentTimeMillis() - maxAgeMs.toLong()
      (captured.orEmpty().toList() + copies).count { it.lastModified() < before && it.delete() }
    }
  }
}
