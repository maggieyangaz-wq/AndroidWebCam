package app.androidwebcam.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import app.androidwebcam.core.Logger
import app.androidwebcam.core.server.Battery

/**
 * The phone's battery while streaming, for the viewer page. Android announces every change
 * (ACTION_BATTERY_CHANGED, sent only by the system); the latest value is kept here, so the server
 * reads it without any system call. Main thread for [start] and [stop].
 */
class BatteryMonitor(private val context: Context, private val logger: Logger) {
    @Volatile var current: Battery? = null
        private set
    private var started = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            parse(intent)?.let { current = it }
        }
    }

    fun start() {
        if (started) return
        started = true
        try {
            // A protected system broadcast: no other app can send it. The current value comes back at once.
            context.registerReceiver(receiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { sticky ->
                parse(sticky)?.let { current = it }
            }
        } catch (e: RuntimeException) {
            started = false
            logger.w("battery level unavailable", e)
        }
    }

    fun stop() {
        if (!started) return
        started = false
        try { context.unregisterReceiver(receiver) } catch (_: IllegalArgumentException) {}
        current = null
    }

    companion object {
        /** Charge level in percent (like the status bar) and whether the phone is charging on power. */
        fun parse(intent: Intent): Battery? {
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            if (level < 0 || scale <= 0) return null
            val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
            val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)
            val charging = plugged != 0 &&
                (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)
            return Battery((level * 100 / scale).coerceIn(0, 100), charging)
        }
    }
}
