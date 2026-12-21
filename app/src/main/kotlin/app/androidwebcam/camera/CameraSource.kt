package app.androidwebcam.camera

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.camera2.params.MeteringRectangle
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.os.Handler
import android.os.HandlerThread
import android.util.Range
import android.view.Surface
import app.androidwebcam.core.Logger
import app.androidwebcam.core.server.Focus
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

/**
 * Camera2 wrapper with a single output (the GL SurfaceTexture) — the most widely
 * supported stream configuration. Recovers automatically when another app
 * temporarily takes the camera.
 */
class CameraSource(
    context: Context,
    private val camera: BackCamera,
    private val fpsRange: Range<Int>?,
    private val logger: Logger,
    private val listener: Listener,
) {
    interface Listener {
        fun onCameraRunning()
        /** [recoverable]: the camera is retried automatically. */
        fun onCameraProblem(reason: String, recoverable: Boolean)
        /** The focus changed (focusing, held, or back to autofocus). Called on the camera thread. */
        fun onFocusChanged(focus: Focus) {}
    }

    private val manager = context.getSystemService(CameraManager::class.java)
    private val thread = HandlerThread("awc-camera").apply { start() }
    private val handler = Handler(thread.looper)
    private val executor = Executor { handler.post(it) }
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var target: Surface? = null
    private var availability: CameraManager.AvailabilityCallback? = null
    private var retryDelayMs = 1000L
    @Volatile private var closed = false
    @Volatile private var torchOn = false
    @Volatile private var zoomRatio = 1f
    // Changed on the camera thread only.
    @Volatile private var focus = Focus.AUTO
    private var focusGeneration = 0
    /** Frame number of the request that started the current focusing (-1: not yet known). */
    private var focusStartFrame = -1L

    fun open(surface: Surface) {
        handler.post {
            target = surface
            openDevice()
        }
    }

    fun setTorch(on: Boolean) {
        torchOn = on && camera.hasFlash
        handler.post { applyRequest() }
    }

    fun setZoom(ratio: Float) {
        zoomRatio = ratio.coerceIn(camera.zoomMin, camera.zoomMax)
        handler.post { applyRequest() }
    }

    /**
     * [lock] true: focus once on the middle of the picture and hold that focus (continuous
     * autofocus stops drifting); false: back to continuous autofocus. Returns the focus afterwards
     * (null: a fixed-focus lens, nothing changed). Waits briefly for the camera thread.
     */
    fun setFocus(lock: Boolean): Focus? {
        if (!camera.canFocusOnce || closed) return null
        val done = CountDownLatch(1)
        handler.post {
            try {
                if (closed) return@post
                if (lock) startFocusing() else {
                    focusGeneration++
                    handler.removeCallbacksAndMessages(FOCUS_TOKEN)
                    changeFocus(Focus.AUTO)
                    applyRequest()
                }
            } finally {
                done.countDown()
            }
        }
        done.await(1, TimeUnit.SECONDS)
        return focus
    }

    fun close() {
        closed = true
        val done = CountDownLatch(1)
        handler.post {
            availability?.let { manager.unregisterAvailabilityCallback(it) }
            availability = null
            handler.removeCallbacksAndMessages(RETRY_TOKEN)
            handler.removeCallbacksAndMessages(FOCUS_TOKEN)
            try { session?.close() } catch (_: Exception) {}
            try { device?.close() } catch (_: Exception) {}
            session = null
            device = null
            done.countDown()
        }
        done.await(3, TimeUnit.SECONDS)
        thread.quitSafely()
    }

    @SuppressLint("MissingPermission") // checked before the service starts
    private fun openDevice() {
        if (closed || device != null) return
        try {
            manager.openCamera(camera.id, executor, stateCallback)
        } catch (e: CameraAccessException) {
            logger.w("openCamera failed", e)
            listener.onCameraProblem(e.reason.toString(), recoverable = true)
            waitUntilAvailable()
        } catch (e: SecurityException) {
            listener.onCameraProblem("permission", recoverable = false)
        } catch (e: IllegalArgumentException) {
            listener.onCameraProblem("unknown camera", recoverable = false)
        }
    }

    private val stateCallback = object : CameraDevice.StateCallback() {
        override fun onOpened(d: CameraDevice) {
            if (closed) {
                d.close()
                return
            }
            device = d
            retryDelayMs = 1000L
            createSession(d)
        }

        override fun onDisconnected(d: CameraDevice) {
            d.close()
            if (device === d) {
                device = null
                session = null
            }
            if (!closed) {
                listener.onCameraProblem("in use", recoverable = true)
                waitUntilAvailable()
            }
        }

        override fun onError(d: CameraDevice, error: Int) {
            d.close()
            if (device === d) {
                device = null
                session = null
            }
            if (closed) return
            listener.onCameraProblem("error $error", recoverable = true)
            if (error == ERROR_CAMERA_IN_USE || error == ERROR_MAX_CAMERAS_IN_USE) waitUntilAvailable() else retryLater()
        }
    }

    private fun createSession(d: CameraDevice) {
        val surface = target ?: return
        try {
            val config = SessionConfiguration(
                SessionConfiguration.SESSION_REGULAR,
                listOf(OutputConfiguration(surface)),
                executor,
                object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(s: CameraCaptureSession) {
                        if (closed || device !== d) {
                            s.close()
                            return
                        }
                        session = s
                        // A camera that was reopened starts over: a held focus is gone with it.
                        if (focus != Focus.AUTO) {
                            focusGeneration++
                            handler.removeCallbacksAndMessages(FOCUS_TOKEN)
                            changeFocus(Focus.AUTO)
                        }
                        if (applyRequest()) listener.onCameraRunning()
                    }

                    override fun onConfigureFailed(s: CameraCaptureSession) {
                        listener.onCameraProblem("configuration failed", recoverable = true)
                        retryLater()
                    }
                },
            )
            d.createCaptureSession(config)
        } catch (e: Exception) {
            logger.w("createCaptureSession failed", e)
            listener.onCameraProblem("session", recoverable = true)
            retryLater()
        }
    }

    private fun buildRequest(d: CameraDevice, surface: Surface): CaptureRequest.Builder {
        val b = d.createCaptureRequest(CameraDevice.TEMPLATE_RECORD)
        b.addTarget(surface)
        b.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO)
        b.set(CaptureRequest.CONTROL_AE_MODE, CameraMetadata.CONTROL_AE_MODE_ON)
        if (focus == Focus.AUTO) {
            if (camera.continuousVideoAf) b.set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
        } else {
            // Focus once (on a trigger) and keep the lens there: AUTO mode only moves the lens when triggered.
            b.set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_AUTO)
            centerRegion()?.let { b.set(CaptureRequest.CONTROL_AF_REGIONS, arrayOf(it)) }
        }
        fpsRange?.let { b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, it) }
        // Electronic stabilization adds latency and crops the picture; keep it off.
        b.set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF)
        b.set(CaptureRequest.FLASH_MODE, if (torchOn) CameraMetadata.FLASH_MODE_TORCH else CameraMetadata.FLASH_MODE_OFF)
        applyZoom(b)
        return b
    }

    private fun applyRequest(): Boolean {
        val d = device ?: return false
        val s = session ?: return false
        val surface = target ?: return false
        return try {
            val b = buildRequest(d, surface)
            s.setRepeatingRequest(b.build(), if (focus == Focus.FOCUSING) focusWatcher else null, handler)
            true
        } catch (e: Exception) {
            logger.w("setRepeatingRequest failed", e)
            false
        }
    }

    /**
     * The middle of the picture (a quarter of its width and height). The middle stays the middle
     * whatever the zoom, the crop to 16:9 and the phone's rotation, so no coordinate mapping is needed.
     */
    private fun centerRegion(): MeteringRectangle? {
        if (camera.maxFocusRegions < 1 || camera.activeWidth <= 0 || camera.activeHeight <= 0) return null
        val w = camera.activeWidth / 4
        val h = camera.activeHeight / 4
        return MeteringRectangle((camera.activeWidth - w) / 2, (camera.activeHeight - h) / 2, w, h, MeteringRectangle.METERING_WEIGHT_MAX)
    }

    private fun changeFocus(next: Focus) {
        if (focus == next) return
        focus = next
        listener.onFocusChanged(next)
    }

    /** Focuses once on the middle; the focus is held when the camera reports it done (or after [FOCUS_TIMEOUT_MS]). */
    private fun startFocusing() {
        val d = device
        val s = session
        val surface = target
        if (d == null || s == null || surface == null) return
        val generation = ++focusGeneration
        handler.removeCallbacksAndMessages(FOCUS_TOKEN)
        focusStartFrame = -1L
        changeFocus(Focus.FOCUSING)
        try {
            if (!applyRequest()) throw IllegalStateException("repeating request")
            // Cancel any earlier focusing first, then start a new one.
            val cancel = buildRequest(d, surface)
            cancel.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_CANCEL)
            s.capture(cancel.build(), null, handler)
            val start = buildRequest(d, surface)
            start.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_START)
            s.capture(
                start.build(),
                object : CameraCaptureSession.CaptureCallback() {
                    override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
                        if (generation == focusGeneration) focusStartFrame = result.frameNumber
                    }
                },
                handler,
            )
        } catch (e: Exception) {
            logger.w("focusing failed", e)
            changeFocus(Focus.AUTO)
            applyRequest()
            return
        }
        // Some cameras never report the end of focusing: hold whatever focus they reached.
        handler.postDelayed({ if (generation == focusGeneration) holdFocus() }, FOCUS_TOKEN, FOCUS_TIMEOUT_MS)
    }

    private fun holdFocus() {
        if (focus != Focus.FOCUSING) return
        handler.removeCallbacksAndMessages(FOCUS_TOKEN)
        changeFocus(Focus.LOCKED)
        applyRequest() // the same request, without watching the focus any more
    }

    /** Watches the focus state while focusing; results from before the start of this focusing are ignored. */
    private val focusWatcher = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
            if (focus != Focus.FOCUSING || focusStartFrame < 0 || result.frameNumber <= focusStartFrame) return
            when (result.get(CaptureResult.CONTROL_AF_STATE)) {
                CaptureResult.CONTROL_AF_STATE_FOCUSED_LOCKED, CaptureResult.CONTROL_AF_STATE_NOT_FOCUSED_LOCKED -> holdFocus()
            }
        }
    }

    private fun applyZoom(b: CaptureRequest.Builder) {
        val ratio = zoomRatio
        if (ratio <= 1f && camera.zoomMax <= 1f) return // no zoom support: leave the request untouched
        b.set(CaptureRequest.CONTROL_ZOOM_RATIO, ratio)
    }

    private fun retryLater() {
        if (closed) return
        val delay = retryDelayMs
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(10_000L)
        handler.postDelayed({ openDevice() }, RETRY_TOKEN, delay)
    }

    /** Re-opens the camera as soon as the other app releases it. */
    private fun waitUntilAvailable() {
        if (closed || availability != null) return
        val callback = object : CameraManager.AvailabilityCallback() {
            override fun onCameraAvailable(cameraId: String) {
                if (cameraId != camera.id || closed) return
                manager.unregisterAvailabilityCallback(this)
                availability = null
                // Give the other app a moment to fully let go before reopening.
                handler.postDelayed({ openDevice() }, RETRY_TOKEN, 700)
            }
        }
        availability = callback
        manager.registerAvailabilityCallback(executor, callback)
    }

    private companion object {
        val RETRY_TOKEN = Any()
        val FOCUS_TOKEN = Any()
        const val FOCUS_TIMEOUT_MS = 3_000L
    }
}
