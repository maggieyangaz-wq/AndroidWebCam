package app.androidwebcam

import android.content.Context
import androidx.core.content.edit

enum class Quality(val label: String, val shortSide: Int, val bitrateAt30Fps: Int) {
    P540("540p", 540, 1_800_000),
    P720("720p", 720, 3_500_000),
    P1080("1080p", 1080, 6_500_000),
}

/**
 * User settings. [orientation] is the assumed device rotation in degrees
 * (0/90/180/270, OrientationEventListener convention) or [ORIENTATION_AUTO].
 */
data class StreamSettings(
    val cameraId: String? = null,
    val quality: Quality = Quality.P720,
    /** Pictures per second, or [FPS_MAX]: the highest rate this phone can do (see MaxFrameRate). */
    val fps: Int = 30,
    val orientation: Int = ORIENTATION_AUTO,
    val port: Int = DEFAULT_PORT,
    /**
     * Keep the screen on while streaming (black, lowest brightness after a minute without touch).
     * Systems such as OnePlus/OxygenOS end background apps after the screen has been off for a while.
     */
    val keepAwake: Boolean = true,
    /**
     * Sound from the phone's microphone for live viewers in the network (played and recorded in
     * their browser). Captured only while someone watches the live video; never sent to AI agents
     * or the cloud relay, never stored on the phone.
     */
    val audio: Boolean = true,
    /**
     * Cloud AI access (off by default): while streaming, one outgoing connection to the user's own
     * relay, through which cloud agents take single, end-to-end encrypted pictures.
     */
    val cloudEnabled: Boolean = false,
    val cloudRelay: String = "",
    /** Connect to the relay only over unmetered networks (Wi-Fi, Ethernet). */
    val cloudWifiOnly: Boolean = true,
) {
    /**
     * Bit rate for streaming at [frameRate] (the actual rate, not [FPS_MAX]). Above 30 fps the pictures
     * differ less from one to the next, so 60 fps takes 1.5 times the bits of 30 fps, not twice.
     */
    fun bitrate(frameRate: Int): Int {
        val factor = if (frameRate > 30) 1 + (frameRate - 30) / 60.0 else maxOf(0.6, frameRate / 30.0)
        return (quality.bitrateAt30Fps * factor).toInt()
    }

    companion object {
        const val ORIENTATION_AUTO = -1
        const val DEFAULT_PORT = 8443
        const val FPS_MAX = -1
        val FPS_CHOICES = listOf(15, 24, 30, FPS_MAX)
        val ORIENTATION_CHOICES = listOf(ORIENTATION_AUTO, 0, 270, 90, 180)
        fun isValidPort(port: Int) = port in 1024..65535

        /** A relay address: https, a host name and nothing else (e.g. https://relay.example.workers.dev). */
        fun isValidRelay(relay: String): Boolean =
            Regex("https://[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+/?").matches(relay.trim())
    }
}

class SettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("awc_settings", Context.MODE_PRIVATE)

    fun load(): StreamSettings {
        val defaults = StreamSettings()
        return StreamSettings(
            cameraId = prefs.getString("camera", null),
            quality = runCatching { Quality.valueOf(prefs.getString("quality", defaults.quality.name)!!) }.getOrDefault(defaults.quality),
            fps = prefs.getInt("fps", defaults.fps).takeIf { it in StreamSettings.FPS_CHOICES } ?: defaults.fps,
            orientation = prefs.getInt("orientation", defaults.orientation).takeIf { it in StreamSettings.ORIENTATION_CHOICES } ?: defaults.orientation,
            port = prefs.getInt("port", defaults.port).takeIf { StreamSettings.isValidPort(it) } ?: defaults.port,
            keepAwake = prefs.getBoolean("keep_awake", defaults.keepAwake),
            audio = prefs.getBoolean("audio", defaults.audio),
            cloudEnabled = prefs.getBoolean("cloud_enabled", defaults.cloudEnabled),
            cloudRelay = prefs.getString("cloud_relay", defaults.cloudRelay).orEmpty(),
            cloudWifiOnly = prefs.getBoolean("cloud_wifi_only", defaults.cloudWifiOnly),
        )
    }

    fun save(settings: StreamSettings) {
        prefs.edit {
            putString("camera", settings.cameraId)
            putString("quality", settings.quality.name)
            putInt("fps", settings.fps)
            putInt("orientation", settings.orientation)
            putInt("port", settings.port)
            putBoolean("keep_awake", settings.keepAwake)
            putBoolean("audio", settings.audio)
            putBoolean("cloud_enabled", settings.cloudEnabled)
            putString("cloud_relay", settings.cloudRelay)
            putBoolean("cloud_wifi_only", settings.cloudWifiOnly)
        }
    }
}
