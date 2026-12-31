package expo.modules.voicemic

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** The bridge to JavaScript (src/adapter.ts). One microphone at a time, open only between `open` and `close`. */
class VoiceMicModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  @Volatile private var ear: Ear? = null
  private var last = 0

  override fun definition() = ModuleDefinition {
    Name("VoiceMic")

    // Says only that there is something to take.
    Events("onVoice")

    Function("has") { context.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE) }

    Function("allowed") { granted(Manifest.permission.RECORD_AUDIO) }

    // The notification's own permission along with it: without it the phone shows only its green dot while
    // you are in another app. Recording works either way, so only the microphone's answer counts.
    AsyncFunction("ask") { promise: Promise ->
      val all = if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS) else arrayOf(Manifest.permission.RECORD_AUDIO)
      val permissions = appContext.permissions ?: throw Exceptions.PermissionsModuleNotFound()
      Permissions.askForPermissionsWithPermissionsManager(permissions, object : Promise {
        override fun resolve(value: Any?) = promise.resolve(granted(Manifest.permission.RECORD_AUDIO))
        override fun reject(code: String?, message: String?, cause: Throwable?) = promise.reject(code, message, cause)
      }, *all)
    }

    AsyncFunction("open") Coroutine { ->
      withContext(Dispatchers.IO) {
        if (!granted(Manifest.permission.RECORD_AUDIO)) throw CodedException("denied", "denied", null)
        ear?.close()
        val id = ++last
        try {
          ear = Ear(context, id) { sendEvent("onVoice", mapOf("id" to id)) }
        } catch (e: IllegalStateException) {
          throw CodedException("broken", "broken", null)
        }
        id
      }
    }

    Function("take") { id: Int -> ear?.takeIf { it.id == id }?.take() ?: emptyList<Map<String, Any>>() }

    // From here on it may go on in another app: asked while this one is on the screen, which Android wants.
    Function("keep") { id: Int, title: String, text: String, finish: String ->
      ear?.takeIf { it.id == id }?.let {
        VoiceMicService.heard = it
        context.startService(
          Intent(context, VoiceMicService::class.java).putExtra("title", title).putExtra("text", text).putExtra("finish", finish)
        )
      }
    }

    Function("close") { id: Int -> shut(id) }

    // JavaScript's own timers stop while the app is off the screen.
    AsyncFunction("delay") Coroutine { ms: Double -> delay(ms.toLong()) }

    OnDestroy { ear?.let { shut(it.id) } }
  }

  private fun shut(id: Int) {
    val e = ear?.takeIf { it.id == id } ?: return
    ear = null
    e.close()
    VoiceMicService.heard = null
    context.stopService(Intent(context, VoiceMicService::class.java))
  }

  private fun granted(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}
