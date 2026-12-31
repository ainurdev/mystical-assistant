package expo.modules.voicemic

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * What lets a recording go on while you are in another app: Android gives the microphone and the
 * network only to an app with a notification that says so. It records nothing itself (Ear does), and
 * it is there exactly as long as a recording that may go on.
 *
 * Started with startService and not startForegroundService: this app is on the screen at that moment, and
 * a recording let go of at once would else crash it for a notification that never came.
 */
class VoiceMicService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == FINISH) {
      heard?.finish()
      return START_NOT_STICKY
    }
    if (heard == null || intent == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      ServiceCompat.startForeground(
        this, NOTIFICATION, shown(intent), if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
      )
    } catch (e: RuntimeException) {
      // Refused, as when you left the app in that very moment. It records on until Android silences it, which Ear hears.
      stopSelf()
    }
    return START_NOT_STICKY
  }

  /** Swiped away from the recent apps: that ends it, and the words so far are in the draft. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    heard?.gone("closed")
    stopSelf()
  }

  private fun shown(words: Intent): Notification {
    val title = words.getStringExtra("title").orEmpty()
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) }
      )
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, FLAGS) }
    val finish = PendingIntent.getService(this, 1, Intent(this, VoiceMicService::class.java).setAction(FINISH), FLAGS)
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.voice_mic)
      .setContentTitle(title)
      .setContentText(words.getStringExtra("text"))
      .setContentIntent(open)
      .addAction(0, words.getStringExtra("finish"), finish)
      .setOngoing(true)
      .setSilent(true)
      .setUsesChronometer(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  companion object {
    /** The microphone this is for. Null: there is none, and the service has nothing to do. */
    @Volatile internal var heard: Ear? = null
    private const val CHANNEL = "voice-mic"
    private const val NOTIFICATION = 8101
    private const val FINISH = "expo.modules.voicemic.FINISH"
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  }
}
