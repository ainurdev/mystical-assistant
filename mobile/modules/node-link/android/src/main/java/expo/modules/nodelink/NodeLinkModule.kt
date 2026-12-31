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
import expo.modules.nodelink.core.TerminalEvent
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

    AsyncFunction("upload") Coroutine { id: String, path: String, data: ByteArray ->
      off { upload(id, path, data).let { mapOf("status" to it.status, "body" to String(it.body)) } }
    }

    // A terminal's stream (src/terminals.ts). These four return at once: the network has threads
    // of its own. "onTerminal" says only that there is something to take.
    Events("onTerminal")

    Function("terminalOpen") { id: String, path: String ->
      links.value.openTerminal(id, path) { sendEvent("onTerminal", mapOf("stream" to it)) }
    }

    Function("terminalTake") { stream: Int -> links.value.takeTerminal(stream).map(::shown) }

    Function("terminalSend") { stream: Int, message: ByteArray -> links.value.sendTerminal(stream, message) }

    Function("terminalClose") { stream: Int -> links.value.closeTerminal(stream) }

    OnActivityEntersBackground { if (links.isInitialized()) links.value.onScreen(false) }

    OnActivityEntersForeground { if (links.isInitialized()) links.value.onScreen(true) }

    AsyncFunction("disconnect") Coroutine { id: String? -> off { disconnect(id) } }

    AsyncFunction("forget") Coroutine { id: String -> off { forget(id) } }

    AsyncFunction("forgetAll") Coroutine { -> off { forgetAll() } }

    OnDestroy {
      if (links.isInitialized()) links.value.disconnect()
    }
  }

  private fun shown(e: TerminalEvent): Map<String, Any> = when (e) {
    is TerminalEvent.Opened -> mapOf("kind" to "opened")
    is TerminalEvent.Output -> mapOf("kind" to "output", "bytes" to e.bytes)
    is TerminalEvent.Control -> mapOf("kind" to "control", "text" to e.text)
    is TerminalEvent.Closed -> mapOf("kind" to "closed", "code" to e.code, "reason" to e.reason)
    is TerminalEvent.Refused -> mapOf("kind" to "refused", "status" to e.reply.status, "body" to String(e.reply.body))
    is TerminalEvent.Failed -> mapOf("kind" to "failed", "code" to e.error.code, "message" to e.error.message.orEmpty())
    is TerminalEvent.Dropped -> mapOf("kind" to "dropped")
  }

  private suspend fun <T> off(work: NodeLink.() -> T): T = withContext(Dispatchers.IO) {
    try {
      links.value.work()
    } catch (e: NodeLinkError) {
      throw CodedException(e.code, e.message, null)
    }
  }
}
