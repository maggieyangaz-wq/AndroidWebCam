package app.androidwebcam.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.OrientationEventListener
import android.view.Surface
import app.androidwebcam.AndroidLogger
import app.androidwebcam.BuildConfig
import app.androidwebcam.R
import app.androidwebcam.StreamSettings
import app.androidwebcam.camera.BackCameras
import app.androidwebcam.core.Orientation
import app.androidwebcam.core.auth.AccessControl
import app.androidwebcam.core.auth.AiKeys
import app.androidwebcam.core.auth.SecurityEvent
import app.androidwebcam.core.cloud.RelayClient
import app.androidwebcam.core.server.Focus
import app.androidwebcam.core.server.Torch
import app.androidwebcam.core.server.WebCamServer
import app.androidwebcam.core.server.Zoom
import app.androidwebcam.core.stream.StreamHub
import app.androidwebcam.core.tls.IdentityKeyManager
import app.androidwebcam.encoder.AudioEncoder
import app.androidwebcam.encoder.VideoPipeline
import app.androidwebcam.net.LanNetworkMonitor
import app.androidwebcam.security.AiKeyStore
import app.androidwebcam.security.CloudAgentStore
import app.androidwebcam.security.PhoneRelayIdentity
import app.androidwebcam.security.TlsIdentityStore
import java.net.BindException
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

/**
 * One streaming session: network policy, TLS identity, access control, HTTPS server and
 * the camera pipeline. Everything is torn down (and all sessions forgotten) on [stop].
 */
class StreamSession(
    private val context: Context,
    private val settings: StreamSettings,
    private val host: Host,
) : StreamHub.Listener {
    interface Host {
        fun onViewerCountChanged(viewers: Int, url: String?)
        fun onSecurityAlert(text: String)
        fun onFatalError()
    }

    private val logger = AndroidLogger
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "awc-session").apply { isDaemon = true } }
    private val identityStore = TlsIdentityStore(context, logger)
    private val aiKeyStore = AiKeyStore(context)
    @Volatile private var aiKeys: AiKeys? = null
    private var network: LanNetworkMonitor? = null
    private val battery = BatteryMonitor(context, logger)
    private var keyManager: IdentityKeyManager? = null
    private var access: AccessControl? = null
    @Volatile private var server: WebCamServer? = null
    @Volatile private var pipeline: VideoPipeline? = null
    @Volatile private var hub: StreamHub? = null
    private var orientationListener: OrientationEventListener? = null
    @Volatile private var stopped = false
    /** LAN addresses viewers could reach this phone at (see [onEndpointsChanged]). */
    private var servedAddresses: Set<InetAddress> = emptySet()
    private val cloudAgents = CloudAgentStore.get(context)
    @Volatile private var relay: RelayClient? = null
    // Created or revoked cloud agents: tell the relay at once (off the caller's thread: network I/O).
    private val onCloudAgentsChanged: () -> Unit = {
        relay?.let { client -> Thread({ client.agentsChanged() }, "awc-relay-agents").apply { isDaemon = true }.start() }
    }

    /** Sound for live viewers: turned on in the settings and the microphone allowed. */
    private val audioAllowed = settings.audio &&
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    private val audioControl = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "awc-audio-control").apply { isDaemon = true } }
    private var audio: AudioEncoder? = null // audioControl thread only
    private var audioGeneration = 0
    private var audioWanted = false

    fun start() {
        val audioState = when {
            !settings.audio -> AudioState.OFF
            !audioAllowed -> AudioState.NO_PERMISSION
            else -> AudioState.STANDBY
        }
        StreamController.update { StreamState(phase = Phase.STARTING, port = settings.port, audio = audioState) }
        worker.execute { startInternal() }
    }

    private fun startInternal() {
        try {
            val net = LanNetworkMonitor(context, logger) { endpoints -> onEndpointsChanged(endpoints) }
            network = net
            main.post { if (!stopped) net.start() }
            net.refresh()
            main.post { if (!stopped) battery.start() }

            val identity = identityStore.obtain(net.endpoints.map { it.address })
            val km = IdentityKeyManager(identity)
            keyManager = km
            val ac = AccessControl(onEvent = { event -> main.post { onSecurityEvent(event) } })
            access = ac
            val keys = AiKeys(aiKeyStore.load(), onChange = { records ->
                aiKeyStore.save(records)
                StreamController.update { it.copy(aiKeys = records.toInfo()) }
            })
            aiKeys = keys
            val hub = StreamHub(this)
            this.hub = hub

            val srv = WebCamServer(
                WebCamServer.Options(port = settings.port, appVersion = BuildConfig.VERSION_NAME),
                km, ac, hub, net,
                object : WebCamServer.Listener {
                    override fun onViewersChanged(viewers: List<WebCamServer.Viewer>) {
                        StreamController.update { it.copy(viewers = viewers) }
                        main.post { host.onViewerCountChanged(viewers.size, primaryUrl()) }
                    }

                    override fun onSnapshot(address: String, client: String) {
                        val record = SnapshotRecord(address, client, System.currentTimeMillis())
                        StreamController.update { it.copy(snapshotCount = it.snapshotCount + 1, lastSnapshot = record) }
                    }

                    override fun onAiKeyCreated(address: String) {
                        main.post { if (!stopped) alert(context.getString(R.string.alert_ai_key, address)) }
                    }
                },
                logger,
                aiKeys = keys,
                battery = { battery.current },
                torch = viewerTorch,
                zoom = viewerZoom,
                focus = viewerFocus,
            )
            // A previous session may still be releasing the port for a moment.
            var bound = false
            for (attempt in 1..6) {
                try {
                    srv.start()
                    bound = true
                    break
                } catch (e: BindException) {
                    if (stopped) return
                    Thread.sleep(300)
                }
            }
            if (!bound) {
                fail(ErrorKind.PORT_IN_USE, settings.port.toString())
                return
            }
            if (stopped) {
                srv.stop()
                return
            }
            server = srv

            val cameras = BackCameras.list(context)
            val camera = cameras.firstOrNull { it.id == settings.cameraId } ?: cameras.firstOrNull()
            if (camera == null) {
                fail(ErrorKind.NO_CAMERA, null)
                return
            }
            val initialRotation = if (settings.orientation == StreamSettings.ORIENTATION_AUTO) 0 else settings.orientation
            val p = VideoPipeline(context, camera, settings, hub, logger, pipelineListener)
            pipeline = p
            p.start(initialRotation)
            // Viewers that connected while the pipeline was being created.
            p.setVideoDemand(hub.videoViewers > 0)
            p.setMjpegDemand(hub.mjpegViewers > 0)
            setAudioDemand(hub.videoViewers > 0)
            val natural = p.naturalSize

            StreamController.update {
                // Never overwrite an error (or a stop) that happened while starting.
                if (it.phase != Phase.STARTING || stopped) return@update it
                it.copy(
                    phase = Phase.RUNNING,
                    port = srv.port,
                    endpoints = net.endpoints,
                    accessCode = ac.displayCode,
                    pairingToken = ac.issuePairingToken(),
                    fingerprint = identity.fingerprintSha256,
                    caFingerprint = identity.caFingerprintSha256,
                    caName = identity.caName,
                    hardwareKey = identity.hardwareBacked,
                    maxViewers = 4,
                    streamFps = settings.fps,
                    previewAspect = natural.width.toFloat() / natural.height,
                    torchAvailable = camera.hasFlash,
                    torchOn = false,
                    zoomMin = camera.zoomMin,
                    zoomMax = camera.zoomMax,
                    zoom = 1f,
                    focusAvailable = camera.canFocusOnce,
                    focus = Focus.AUTO,
                    aiKeys = keys.list().toInfo(),
                    phonePin = identity.publicKeyPin,
                )
            }
            main.post {
                if (stopped) return@post
                StreamController.attachSession(this)
                startOrientationTracking()
                schedulePairingRefresh()
                host.onViewerCountChanged(0, primaryUrl())
            }
            if (settings.cloudEnabled && StreamSettings.isValidRelay(settings.cloudRelay) && !stopped) startRelay(hub, km)
        } catch (e: Exception) {
            logger.e("start failed", e)
            fail(ErrorKind.OTHER, e.message ?: e.javaClass.simpleName)
        }
    }

    private fun fail(kind: ErrorKind, detail: String?) {
        StreamController.update { StreamState(phase = Phase.ERROR, error = kind, errorDetail = detail, port = settings.port) }
        main.post { host.onFatalError() }
    }

    private val pipelineListener = object : VideoPipeline.Listener {
        override fun onStreamSize(width: Int, height: Int) {
            StreamController.update { it.copy(streamWidth = width, streamHeight = height) }
        }

        override fun onCameraRunning() {
            StreamController.update { it.copy(cameraBusy = false) }
        }

        override fun onCameraProblem(reason: String, recoverable: Boolean) {
            if (recoverable) {
                StreamController.update { it.copy(cameraBusy = true) }
            } else {
                fail(ErrorKind.CAMERA, reason)
            }
        }

        override fun onEncoderProblem(reason: String) = fail(ErrorKind.ENCODER, reason)

        override fun onFocusChanged(focus: Focus) {
            StreamController.update { it.copy(focus = focus) }
        }
    }

    // StreamHub.Listener — called from server threads.
    override fun onKeyframeNeeded() { pipeline?.requestKeyframe() }
    override fun onVideoDemandChanged(active: Boolean) {
        pipeline?.setVideoDemand(active)
        setAudioDemand(active)
    }
    override fun onMjpegDemandChanged(active: Boolean) { pipeline?.setMjpegDemand(active) }

    private fun startOrientationTracking() {
        if (settings.orientation != StreamSettings.ORIENTATION_AUTO) return
        val tracker = Orientation.Tracker()
        val listener = object : OrientationEventListener(context) {
            override fun onOrientationChanged(orientation: Int) {
                val degrees = if (orientation == ORIENTATION_UNKNOWN) -1 else orientation
                tracker.onReading(degrees, SystemClock.elapsedRealtime())?.let { device ->
                    pipeline?.setRotation(Orientation.streamRotationForDevice(device))
                }
            }
        }
        if (listener.canDetectOrientation()) {
            listener.enable()
            orientationListener = listener
        }
    }

    private val refreshPairing = object : Runnable {
        override fun run() {
            if (stopped) return
            access?.let { ac -> StreamController.update { it.copy(pairingToken = ac.issuePairingToken()) } }
            main.postDelayed(this, PAIRING_REFRESH_MS)
        }
    }

    private fun schedulePairingRefresh() {
        main.removeCallbacks(refreshPairing)
        main.postDelayed(refreshPairing, PAIRING_REFRESH_MS)
    }

    private fun onSecurityEvent(event: SecurityEvent) {
        if (stopped) return
        val text = when (event) {
            is SecurityEvent.ViewerAuthorized -> {
                if (event.viaPairing) {
                    // The QR token was used: show a fresh one right away.
                    access?.let { ac -> StreamController.update { it.copy(pairingToken = ac.issuePairingToken()) } }
                    schedulePairingRefresh()
                    context.getString(R.string.alert_viewer_qr, event.address, event.client)
                } else {
                    context.getString(R.string.alert_viewer, event.address, event.client)
                }
            }
            is SecurityEvent.AddressLocked -> context.getString(R.string.alert_locked, event.address, event.seconds.toInt())
            is SecurityEvent.CodeRotatedAfterAttack -> {
                access?.let { ac -> StreamController.update { it.copy(accessCode = ac.displayCode, pairingToken = ac.issuePairingToken()) } }
                context.getString(R.string.alert_rotated)
            }
            is SecurityEvent.LoginFailed -> return
        }
        alert(text)
    }

    private fun alert(text: String) {
        StreamController.update { it.copy(alerts = (listOf(text) + it.alerts).take(5)) }
        host.onSecurityAlert(text)
    }

    private fun List<AiKeys.Record>.toInfo() = map { AiKeyInfo(it.address, it.createdAt, it.lastUsedAt) }

    private fun onEndpointsChanged(endpoints: List<LanNetworkMonitor.Endpoint>) {
        if (stopped) return
        val addresses = endpoints.map { it.address }.toSet<InetAddress>()
        val lost = synchronized(this) {
            val gone = servedAddresses.any { it !in addresses }
            servedAddresses = addresses
            gone
        }
        if (lost) main.post { onNetworkLost() }
        StreamController.update { it.copy(endpoints = endpoints) }
        main.post { if (!stopped) host.onViewerCountChanged(server?.currentViewers()?.size ?: 0, primaryUrl()) }
        val km = keyManager ?: return
        try {
            worker.execute {
                if (stopped) return@execute
                // New LAN address (e.g. another Wi-Fi): re-issue the certificate with the same hardware key.
                val refreshed = identityStore.refreshFor(km.identity, endpoints.map { it.address }) ?: return@execute
                km.identity = refreshed
                StreamController.update { it.copy(fingerprint = refreshed.fingerprintSha256, caFingerprint = refreshed.caFingerprintSha256, caName = refreshed.caName, hardwareKey = refreshed.hardwareBacked) }
            }
        } catch (_: java.util.concurrent.RejectedExecutionException) {
            // session is shutting down
        }
    }

    /**
     * The phone left a network viewers watched it on (Wi-Fi lost, other network or address): its
     * viewers are cut off. End every session and change the access code and QR link at once, so
     * nobody silently resumes with the old code: viewers show "signal lost" and need the new code.
     * (AI access keys and cloud agents stay: they are revoked separately.)
     */
    private fun onNetworkLost() {
        if (stopped) return
        val ac = access ?: return
        ac.revokeAll()
        server?.disconnectAllViewers()
        val text = context.getString(R.string.alert_network_lost)
        StreamController.update {
            it.copy(accessCode = ac.displayCode, pairingToken = ac.issuePairingToken(), alerts = (listOf(text) + it.alerts).take(5))
        }
        schedulePairingRefresh()
    }

    private fun primaryUrl(): String? {
        val endpoint = StreamController.state.value.endpoints.firstOrNull() ?: return null
        return "https://${endpoint.address.hostAddress}:${server?.port ?: settings.port}"
    }

    fun attachPreview(surface: Surface, width: Int, height: Int) {
        pipeline?.attachPreview(surface, width, height)
    }

    fun detachPreview() {
        pipeline?.detachPreview()
    }

    fun setTorch(on: Boolean) {
        if (stopped) return
        pipeline?.setTorch(on)
        StreamController.update { it.copy(torchOn = on && it.torchAvailable) }
    }

    /**
     * The flashlight for the viewer page: the same switch as in the app (both show the same state).
     * Called from server threads, only for logged-in viewers in the network.
     */
    private val viewerTorch = object : Torch {
        override fun state(): Boolean? {
            if (stopped) return null
            val s = StreamController.state.value
            return if (s.phase == Phase.RUNNING && s.torchAvailable) s.torchOn else null
        }

        override fun set(on: Boolean): Boolean? {
            if (state() == null) return null
            setTorch(on)
            return state()
        }
    }

    fun setZoom(ratio: Float) {
        if (stopped) return
        pipeline?.setZoom(ratio)
        StreamController.update { it.copy(zoom = ratio.coerceIn(it.zoomMin, it.zoomMax)) }
    }

    /**
     * The zoom for the viewer page: the same slider as in the app (both show the same value).
     * Called from server threads, only for logged-in viewers in the network.
     */
    private val viewerZoom = object : Zoom.Control {
        override fun state(): Zoom? {
            if (stopped) return null
            val s = StreamController.state.value
            if (s.phase != Phase.RUNNING || s.zoomMax <= s.zoomMin + 0.01f) return null
            return Zoom(s.zoomMin, s.zoomMax, s.zoom.coerceIn(s.zoomMin, s.zoomMax))
        }

        override fun set(ratio: Float): Zoom? {
            if (state() == null || !ratio.isFinite()) return null
            setZoom(ratio)
            return state()
        }
    }

    /** Returns the focus afterwards (null: this camera cannot focus, or streaming is not running). */
    fun setFocus(lock: Boolean): Focus? {
        if (stopped) return null
        // The camera reports every change through onFocusChanged (before this returns), which updates the state.
        return pipeline?.setFocus(lock)
    }

    /**
     * The focus for the viewer page: the same buttons as in the app (both show the same state).
     * Called from server threads, only for logged-in viewers in the network.
     */
    private val viewerFocus = object : Focus.Control {
        override fun state(): Focus? {
            if (stopped) return null
            val s = StreamController.state.value
            return if (s.phase == Phase.RUNNING && s.focusAvailable) s.focus else null
        }

        override fun set(lock: Boolean): Focus? {
            if (state() == null) return null
            setFocus(lock)
            return state()
        }
    }

    fun disconnectAllAndRotateCode() {
        val ac = access ?: return
        ac.revokeAll()
        aiKeys?.revokeAll() // "disconnect all" also ends AI access, in the network and in the cloud
        cloudAgents.revokeAll()
        server?.disconnectAllViewers()
        StreamController.update { it.copy(accessCode = ac.displayCode, pairingToken = ac.issuePairingToken()) }
        schedulePairingRefresh()
    }

    fun revokeAiKeys() {
        aiKeys?.revokeAll()
    }

    /** Stops everything; safe to call from the main thread. */
    fun stop() {
        if (stopped) return
        stopped = true
        StreamController.attachSession(null)
        main.removeCallbacks(refreshPairing)
        orientationListener?.disable()
        orientationListener = null
        network?.stop()
        battery.stop()
        cloudAgents.removeListener(onCloudAgentsChanged)
        setAudioDemand(false)
        audioControl.shutdown()
        worker.execute {
            try { relay?.stop() } catch (_: Exception) {}
            relay = null
            try { server?.stop() } catch (_: Exception) {}
            try { pipeline?.stop() } catch (_: Exception) {}
            access?.revokeAll()
            server = null
            pipeline = null
        }
        worker.shutdown()
    }

    // ---------------------------------------------------------------- sound

    /**
     * The microphone runs only while someone watches the live video (H.264 viewers in the network).
     * Single pictures (MJPEG, AI agents, the cloud relay) never start it and never get sound.
     */
    private fun setAudioDemand(active: Boolean) {
        if (!audioAllowed) return
        try {
            audioControl.execute {
                audioWanted = active && !stopped
                if (audioWanted) startAudio() else stopAudio()
            }
        } catch (_: RejectedExecutionException) {
            // session is shutting down
        }
    }

    /** audioControl thread only. */
    private fun startAudio() {
        if (audio != null || !audioWanted) return
        val h = hub ?: return
        val clock = pipeline?.clock ?: return
        val encoder = AudioEncoder(h, ++audioGeneration, clock, logger) { failed ->
            try {
                audioControl.execute { if (audio === failed) onAudioFailed() }
            } catch (_: RejectedExecutionException) {
            }
        }
        try {
            encoder.start()
        } catch (e: Exception) {
            logger.w("microphone unavailable", e)
            onAudioFailed()
            return
        }
        audio = encoder
        setAudioState(AudioState.LIVE)
    }

    /** audioControl thread only. */
    private fun stopAudio() {
        audio?.stop()
        audio = null
        hub?.publishAudioConfig(null)
        setAudioState(AudioState.STANDBY)
    }

    /** audioControl thread only: picture without sound for now, another try in a few seconds. */
    private fun onAudioFailed() {
        audio?.stop()
        audio = null
        hub?.publishAudioConfig(null)
        setAudioState(AudioState.UNAVAILABLE)
        try {
            audioControl.schedule({ startAudio() }, AUDIO_RETRY_MS, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
        }
    }

    private fun setAudioState(state: AudioState) {
        var changed = false
        StreamController.update {
            if (it.phase != Phase.RUNNING && it.phase != Phase.STARTING || it.audio == state || stopped) return@update it
            changed = true
            it.copy(audio = state)
        }
        if (changed) main.post { if (!stopped) host.onViewerCountChanged(server?.currentViewers()?.size ?: 0, primaryUrl()) }
    }

    // ---------------------------------------------------------------- cloud relay

    /**
     * The only outgoing connection the app ever makes, and only with cloud access turned on: to the
     * user's own relay. The phone signs the relay's challenge with its TLS key (Android Keystore).
     */
    private fun startRelay(hub: StreamHub, km: IdentityKeyManager) {
        val identity = PhoneRelayIdentity { km.identity }
        val client = RelayClient(
            settings.cloudRelay,
            identity,
            cloudAgents.directory,
            camera = { takePicture(hub) },
            listener = object : RelayClient.Listener {
                override fun onStatus(status: RelayClient.Status, detail: String?) {
                    if (stopped) return
                    StreamController.update { if (it.phase == Phase.RUNNING) it.copy(cloudStatus = status, cloudDetail = detail) else it }
                    main.post { if (!stopped) host.onViewerCountChanged(server?.currentViewers()?.size ?: 0, primaryUrl()) }
                }

                override fun onPicture(agentId: String) {
                    val record = SnapshotRecord("cloud", "Cloud · " + (cloudAgents.nameOf(agentId) ?: agentId), System.currentTimeMillis())
                    StreamController.update { it.copy(snapshotCount = it.snapshotCount + 1, lastSnapshot = record) }
                }
            },
            logger = logger,
            canConnect = { !settings.cloudWifiOnly || onUnmeteredNetwork() },
        )
        relay = client
        cloudAgents.addListener(onCloudAgentsChanged)
        StreamController.update { it.copy(cloudStatus = RelayClient.Status.CONNECTING) }
        client.start()
    }

    /** One fresh picture for a cloud agent (JPEG encoding runs only for that moment). */
    private fun takePicture(hub: StreamHub): ByteArray? {
        val subscription = hub.subscribeMjpeg()
        return try {
            subscription.next(10_000)
        } finally {
            subscription.close()
        }
    }

    private fun onUnmeteredNetwork(): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
    }

    private companion object {
        const val PAIRING_REFRESH_MS = 4 * 60_000L
        const val AUDIO_RETRY_MS = 5_000L
    }
}
