package expo.modules.voicemic

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import java.util.concurrent.Executors

/**
 * The open microphone: PCM16 mono at 16 kHz in tenths of a second, and the one word that it was
 * taken away. What it heard waits here for `take`, so nothing is lost while JavaScript is busy.
 *
 * shortcut: the phone's own microphone, or a wired headset's, which Android picks by itself. A
 * Bluetooth headset's needs its call mode, which spoils what plays on it and drops the first second.
 * Add AudioManager.setCommunicationDevice when somebody asks to dictate through one.
 */
@SuppressLint("MissingPermission") // asked for by the module right before
internal class Ear(context: Context, val id: Int, private val heard: () -> Unit) {
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val waiting = ArrayDeque<Map<String, Any>>()
  @Volatile private var over = false
  private val record: AudioRecord
  private val focus: AudioFocusRequest?
  private val callbacks = Executors.newSingleThreadExecutor()
  private var watch: Any? = null

  init {
    val least = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    check(least > 0)
    record = try {
      AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, CHUNK * 10)
      )
    } catch (e: IllegalArgumentException) {
      throw IllegalStateException(e)
    }
    try {
      check(record.state == AudioRecord.STATE_INITIALIZED)
      if (Build.VERSION.SDK_INT >= 29) watchSilence()
      record.startRecording()
      check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING)
    } catch (e: IllegalStateException) {
      record.release()
      callbacks.shutdown()
      throw e
    }
    focus = quieten()
    Thread(::listen, "voice-mic").start()
  }

  private fun listen() {
    val buffer = ByteArray(CHUNK)
    var at = 0
    while (!over) {
      val n = record.read(buffer, at, CHUNK - at)
      if (over) break
      if (n <= 0) { gone("broken"); break }
      if (Build.VERSION.SDK_INT < 29 && audio.mode == AudioManager.MODE_IN_CALL) { gone("taken"); break }
      at += n
      if (at < CHUNK) continue
      say(mapOf("kind" to "sound", "bytes" to buffer.copyOf()))
      at = 0
    }
    // The thread that reads lets go: a release under a read crashes some phones.
    record.release()
  }

  /** A call, or an app that goes first, gets the sound and this one silence. */
  @androidx.annotation.RequiresApi(29)
  private fun watchSilence() {
    val cb = object : AudioManager.AudioRecordingCallback() {
      override fun onRecordingConfigChanged(configs: List<AudioRecordingConfiguration>) {
        if (!over && configs.any { it.clientAudioSessionId == record.audioSessionId && it.isClientSilenced }) gone("taken")
      }
    }
    watch = cb
    record.registerAudioRecordingCallback(callbacks, cb)
  }

  /** Music stops while you talk and goes on after. Losing this says nothing: a video you start in another app is yours to start. */
  private fun quieten(): AudioFocusRequest? {
    if (Build.VERSION.SDK_INT < 26) return null
    val ask = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
      .setOnAudioFocusChangeListener { }
      .build()
    audio.requestAudioFocus(ask)
    return ask
  }

  /** `why`: Gone in src/adapter.ts. Once, and nothing after it. */
  fun gone(why: String) {
    synchronized(waiting) {
      if (over) return
      over = true
      waiting += mapOf("kind" to "gone", "why" to why)
    }
    heard()
  }

  /** The notification's button. */
  fun finish() = say(mapOf("kind" to "finish"))

  private fun say(what: Map<String, Any>) {
    synchronized(waiting) { if (over) return; waiting += what }
    heard()
  }

  fun take(): List<Map<String, Any>> = synchronized(waiting) { waiting.toList().also { waiting.clear() } }

  fun close() {
    synchronized(waiting) { over = true; waiting.clear() }
    if (Build.VERSION.SDK_INT >= 29) (watch as? AudioManager.AudioRecordingCallback)?.let { runCatching { record.unregisterAudioRecordingCallback(it) } }
    callbacks.shutdown()
    runCatching { record.stop() } // ends the read; its thread releases it
    if (Build.VERSION.SDK_INT >= 26) focus?.let(audio::abandonAudioFocusRequest)
  }

  private companion object {
    const val RATE = 16_000
    /** Bytes in a tenth of a second. */
    const val CHUNK = RATE / 10 * 2
  }
}
