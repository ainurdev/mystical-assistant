package expo.modules.picturepaste

import android.content.ClipboardManager
import android.content.Context
import androidx.core.view.ContentInfoCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The bridge to JavaScript (src/adapter.ts). It reads when asked and at no other time, listens to nothing and writes nothing. */
class PicturePasteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PicturePaste")

    // The description only: no content, and Android shows no "pasted from your clipboard" for it.
    Function("mark") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClipDescription?.mark()
    }

    // At once, in the press: the clip is a copy of this app's own from here on. Its files are read by `take`.
    Function("hold") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.takeIf { it.hasFile() }?.let {
        val id = Pasted.put(ContentInfoCompat.Builder(it, ContentInfoCompat.SOURCE_CLIPBOARD).build())
        mapOf("id" to id, "mark" to it.description.mark())
      }
    }

    AsyncFunction("take") Coroutine { id: Int, maxBytes: Int ->
      off { context ->
        val payload = Pasted.take(id) ?: throw PasteError("gone")
        try {
          readPicture(context, payload.clip, maxBytes) ?: throw PasteError("kind")
        } finally {
          Pasted.done(id)
        }
      }
    }

    View(PicturePasteBox::class) {
      Events("onPicture")
      Prop("on") { view: PicturePasteBox, on: Boolean -> view.on = on }
    }
  }

  private suspend fun <T> off(work: (Context) -> T): T = withContext(Dispatchers.IO) {
    try {
      work(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    } catch (e: PasteError) {
      throw CodedException(e.code, e.code, null)
    }
  }
}
