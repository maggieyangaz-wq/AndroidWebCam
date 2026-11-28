package app.androidwebcam.encoder

import android.media.AudioTimestamp
import android.os.SystemClock
import kotlin.math.abs

/**
 * The clock of the camera's frame timestamps (MONOTONIC or BOOTTIME, depending on the phone), so
 * the sound gets timestamps on the same clock and stays in sync with the picture. Starts with what
 * the camera reports ([bootTime]) and follows what the frames actually show.
 */
class MediaClock {
    /** Set from the camera's SENSOR_INFO_TIMESTAMP_SOURCE (REALTIME means BOOTTIME), then corrected by [onFrame]. */
    @Volatile
    var bootTime: Boolean = false

    /** Called for each camera frame (GL thread). */
    fun onFrame(timestampNs: Long) {
        val mono = System.nanoTime()
        val boot = SystemClock.elapsedRealtimeNanos()
        // Equal until the phone sleeps for the first time: then either clock fits.
        if (abs(boot - mono) < CLOCKS_EQUAL_NS) return
        bootTime = abs(boot - timestampNs) < abs(mono - timestampNs)
    }

    fun nowNs(): Long = if (bootTime) SystemClock.elapsedRealtimeNanos() else System.nanoTime()

    val audioTimebase: Int get() = if (bootTime) AudioTimestamp.TIMEBASE_BOOTTIME else AudioTimestamp.TIMEBASE_MONOTONIC

    private companion object {
        const val CLOCKS_EQUAL_NS = 50_000_000L
    }
}
