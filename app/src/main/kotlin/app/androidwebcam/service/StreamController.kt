package app.androidwebcam.service

import android.annotation.SuppressLint
import android.view.Surface
import app.androidwebcam.core.cloud.RelayClient
import app.androidwebcam.core.server.Focus
import app.androidwebcam.core.server.WebCamServer
import app.androidwebcam.net.LanNetworkMonitor
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class Phase { IDLE, STARTING, RUNNING, ERROR }

enum class ErrorKind { CAMERA_PERMISSION, PORT_IN_USE, NO_CAMERA, CAMERA, ENCODER, OTHER }

/**
 * Sound for live viewers: OFF (setting off), NO_PERMISSION (microphone refused: picture only),
 * STANDBY (on, microphone unused until someone watches the live video), LIVE (microphone in use),
 * UNAVAILABLE (the microphone could not be used, e.g. taken by a call).
 */
enum class AudioState { OFF, NO_PERMISSION, STANDBY, LIVE, UNAVAILABLE }

/** The latest single picture taken by a logged-in client such as an AI tool (/api/snapshot). */
data class SnapshotRecord(val address: String, val client: String, val atEpochMs: Long)

/** An AI access key (only its computer's address and times are shown). */
data class AiKeyInfo(val address: String, val createdAtEpochMs: Long, val lastUsedAtEpochMs: Long)

data class StreamState(
    val phase: Phase = Phase.IDLE,
    val error: ErrorKind? = null,
    val errorDetail: String? = null,
    val cameraBusy: Boolean = false,
    val port: Int = 0,
    val endpoints: List<LanNetworkMonitor.Endpoint> = emptyList(),
    val accessCode: String? = null,
    val pairingToken: String? = null,
    val fingerprint: String? = null,
    /** SHA-256 of the phone's LAN CA certificate (installed once on an iPhone/iPad), or null if self-signed. */
    val caFingerprint: String? = null,
    /** Name of that CA as the iPhone/iPad lists it, or null. */
    val caName: String? = null,
    val hardwareKey: Boolean = false,
    val viewers: List<WebCamServer.Viewer> = emptyList(),
    val maxViewers: Int = 4,
    val streamWidth: Int = 0,
    val streamHeight: Int = 0,
    val streamFps: Int = 0,
    val previewAspect: Float = 9f / 16f,
    val torchAvailable: Boolean = false,
    val torchOn: Boolean = false,
    val zoomMin: Float = 1f,
    val zoomMax: Float = 1f,
    val zoom: Float = 1f,
    /** The camera can focus once and hold it (focus buttons shown); [focus] is where it stands. */
    val focusAvailable: Boolean = false,
    val focus: Focus = Focus.AUTO,
    val alerts: List<String> = emptyList(),
    val snapshotCount: Int = 0,
    val lastSnapshot: SnapshotRecord? = null,
    val aiKeys: List<AiKeyInfo> = emptyList(),
    /** Connection to the cloud relay (null: cloud access is off for this session). */
    val cloudStatus: RelayClient.Status? = null,
    /** The phone key's pin (set up on the cloud relay), known while streaming. */
    val phonePin: String? = null,
    val cloudDetail: String? = null,
    val audio: AudioState = AudioState.OFF,
)

/**
 * Process-wide bridge between the UI and the running [StreamSession]. Holds the UI
 * state and the current preview surface (which may appear before or after streaming starts).
 */
object StreamController {
    private val mutableState = MutableStateFlow(StreamState())
    val state: StateFlow<StreamState> = mutableState.asStateFlow()

    // Cleared in StreamSession.stop(), so it never outlives the foreground service.
    @SuppressLint("StaticFieldLeak")
    @Volatile
    private var session: StreamSession? = null
    private var previewSurface: Surface? = null
    private var previewWidth = 0
    private var previewHeight = 0

    internal fun update(transform: (StreamState) -> StreamState) = mutableState.update(transform)

    internal fun attachSession(s: StreamSession?) {
        session = s
        if (s != null) currentPreview()?.let { (surface, w, h) -> s.attachPreview(surface, w, h) }
    }

    @Synchronized
    private fun currentPreview(): Triple<Surface, Int, Int>? =
        previewSurface?.takeIf { it.isValid }?.let { Triple(it, previewWidth, previewHeight) }

    fun attachPreview(surface: Surface, width: Int, height: Int) {
        synchronized(this) {
            previewSurface = surface
            previewWidth = width
            previewHeight = height
        }
        session?.attachPreview(surface, width, height)
    }

    fun detachPreview() {
        synchronized(this) { previewSurface = null }
        session?.detachPreview()
    }

    fun setTorch(on: Boolean) { session?.setTorch(on) }

    fun setZoom(ratio: Float) { session?.setZoom(ratio) }

    /** [lock] true: focus once on the middle and hold it; false: continuous autofocus. */
    fun setFocus(lock: Boolean) { session?.setFocus(lock) }

    fun disconnectAllAndRotateCode() { session?.disconnectAllAndRotateCode() }

    fun revokeAiKeys() { session?.revokeAiKeys() }

    fun clearError() = update { if (it.phase == Phase.ERROR) StreamState() else it }
}
