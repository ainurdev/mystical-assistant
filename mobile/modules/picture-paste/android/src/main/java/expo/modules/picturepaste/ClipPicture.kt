package expo.modules.picturepaste

import android.content.ClipData
import android.content.ClipDescription
import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream

/** `code`: PasteCode in src/adapter.ts. It carries no words of the system's, which can hold a path. */
internal class PasteError(val code: String) : Exception(code)

/** What the app can also show. src/adapter.ts checks the bytes themselves. */
private val KINDS = listOf("image/png", "image/jpeg", "image/gif", "image/webp")

/** When it was copied, by the system's clock. 0 before Android 8, which doesn't say. */
internal fun ClipDescription.mark(): Double = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) timestamp.toDouble() else 0.0

internal fun ClipData.hasFile(): Boolean = (0 until itemCount).any { getItemAt(it).uri != null }

/** By the clip's own description, so that nobody is asked on the main thread. Words win: with them it is an ordinary paste. */
internal fun ClipData.isPictureOnly(): Boolean =
  description.hasMimeType("image/*") &&
    (0 until itemCount).map(::getItemAt).let { all -> all.any { it.uri != null } && all.all { it.text.isNullOrEmpty() && it.htmlText.isNullOrEmpty() } }

/** The first picture in it as base64, or null when it holds none. Not on the main thread: another app answers. */
internal fun readPicture(context: Context, clip: ClipData, maxBytes: Int): String? {
  try {
    val resolver = context.contentResolver
    val uri = (0 until clip.itemCount).firstNotNullOfOrNull { i -> clip.getItemAt(i).uri?.takeIf { isPicture(resolver, clip.description, it) } } ?: return null
    if (isOwn(context, uri)) throw PasteError("denied")
    val type = resolver.getStreamTypes(uri, "image/*")?.firstOrNull { it in KINDS }
      ?: KINDS.firstOrNull { clip.description.hasMimeType(it) }
      ?: throw PasteError("kind")
    val file = resolver.openTypedAssetFileDescriptor(uri, type, null) ?: throw PasteError("gone")
    return file.use {
      if (it.length > maxBytes) throw PasteError("too_big") // -1 when the other app doesn't say
      Base64.encodeToString(it.createInputStream().use { s -> s.upTo(maxBytes) }, Base64.NO_WRAP)
    }
  } catch (e: SecurityException) {
    throw PasteError("denied")
  } catch (e: IOException) {
    throw PasteError("gone")
  }
}

/** Only what another app's provider hands over: never a path or an address on the internet. */
private fun isPicture(resolver: ContentResolver, said: ClipDescription, uri: Uri): Boolean =
  uri.scheme == ContentResolver.SCHEME_CONTENT && (said.hasMimeType("image/*") || resolver.getType(uri)?.startsWith("image/") == true)

/** An app could name one of this app's own private files, which this app may open and that one may not. */
private fun isOwn(context: Context, uri: Uri): Boolean {
  val authority = uri.authority?.substringAfterLast('@') ?: return true // "10@name" is another user's
  return context.packageManager.resolveContentProvider(authority, 0)?.packageName == context.packageName
}

private fun InputStream.upTo(max: Int): ByteArray {
  val out = ByteArrayOutputStream()
  val part = ByteArray(64 * 1024)
  while (true) {
    val n = read(part)
    if (n < 0) return out.toByteArray()
    if (out.size() + n > max) throw PasteError("too_big")
    out.write(part, 0, n)
  }
}
