package expo.modules.appstorage

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Locale
import java.util.stream.Collectors
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.InflaterInputStream

private fun inflate(data: ByteArray) =
  InflaterInputStream(data.inputStream()).use { String(it.readBytes()) }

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

    /** Files that were only needed to hand them to the page or to another app. */
    AsyncFunction("deleteOldTempFiles") { maxAgeMs: Double ->
      val context = appContext.reactContext ?: return@AsyncFunction 0
      // The WebView component keeps every photo and video taken for an upload here.
      val captured = context.getExternalFilesDir(null)
        ?.listFiles { f -> f.isFile && f.name.matches(Regex("(image|video)-\\d+.*\\.(jpg|mp4)")) }
      val downloads = File(context.cacheDir, "downloads").listFiles()
      val before = System.currentTimeMillis() - maxAgeMs.toLong()
      (captured.orEmpty().toList() + downloads.orEmpty()).count { it.lastModified() < before && it.delete() }
    }
  }
}
