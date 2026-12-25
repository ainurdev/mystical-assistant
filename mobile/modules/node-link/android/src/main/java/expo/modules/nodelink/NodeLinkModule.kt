package expo.modules.nodelink

import android.os.Build
import android.provider.Settings
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.nodelink.core.NodeLink
import expo.modules.nodelink.core.NodeLinkError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The bridge to JavaScript (src/adapter.ts). Everything it does is in core/. */
class NodeLinkModule : Module() {
  private val links = lazy {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    // What its owner called this phone, else its model: how the desktop's list shows it.
    val name = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
    NodeLink(KeystoreVault(context), name?.trim()?.ifEmpty { null } ?: Build.MODEL ?: "Android phone")
  }

  override fun definition() = ModuleDefinition {
    Name("NodeLink")

    AsyncFunction("self") Coroutine { -> off { self() } }

    AsyncFunction("list") Coroutine { -> off { list() } }

    AsyncFunction("pair") Coroutine { transport: String, address: String, port: Int?, code: String ->
      off { pair(transport, address, port, code) }
    }

    AsyncFunction("move") Coroutine { id: String, transport: String, address: String, port: Int? ->
      off { move(id, transport, address, port) }
    }

    AsyncFunction("request") Coroutine { id: String, method: String, path: String, body: String? ->
      off { request(id, method, path, body).let { mapOf("status" to it.status, "body" to String(it.body)) } }
    }

    AsyncFunction("bytes") Coroutine { id: String, path: String, maxBytes: Int ->
      off {
        val r = bytes(id, path, maxBytes)
        if (r.status == 200) {
          mapOf("status" to 200, "contentType" to r.contentType, "base64" to Base64.encodeToString(r.body, Base64.NO_WRAP))
        } else {
          mapOf("status" to r.status, "body" to String(r.body))
        }
      }
    }

    AsyncFunction("disconnect") Coroutine { id: String? -> off { disconnect(id) } }

    AsyncFunction("forget") Coroutine { id: String -> off { forget(id) } }

    AsyncFunction("forgetAll") Coroutine { -> off { forgetAll() } }

    OnDestroy {
      if (links.isInitialized()) links.value.disconnect()
    }
  }

  private suspend fun <T> off(work: NodeLink.() -> T): T = withContext(Dispatchers.IO) {
    try {
      links.value.work()
    } catch (e: NodeLinkError) {
      throw CodedException(e.code, e.message, null)
    }
  }
}
