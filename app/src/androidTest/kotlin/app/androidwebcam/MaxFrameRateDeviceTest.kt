package app.androidwebcam

import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.HardwareBuffer
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.androidwebcam.camera.BackCameras
import app.androidwebcam.core.Orientation
import app.androidwebcam.core.stream.EncodedFrame
import app.androidwebcam.core.stream.StreamHub
import app.androidwebcam.encoder.H264Encoder
import app.androidwebcam.encoder.MaxFrameRate
import app.androidwebcam.encoder.MediaClock
import app.androidwebcam.gl.GlRenderer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger

/** The frame rate setting "Maximum": what it means on this device, choosing it in the app, and 60 fps through GL and the encoder. */
@RunWith(AndroidJUnit4::class)
class MaxFrameRateDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val scale = InstrumentationRegistry.getArguments().getString("timeoutScale")?.toDoubleOrNull()?.coerceAtLeast(1.0) ?: 1.0

    private fun t(ms: Long): Long = (ms * scale).toLong()

    private fun log(message: String) = println("AWC-TEST $message")

    private fun characteristics(id: String): CameraCharacteristics =
        context.getSystemService(CameraManager::class.java).getCameraCharacteristics(id)

    @Test
    fun theMaximumIsARateTheCameraOffersAtTheFullResolution() {
        val cameras = BackCameras.list(context)
        assertTrue("no rear camera", cameras.isNotEmpty())
        for (camera in cameras) {
            val chars = characteristics(camera.id)
            val ranges = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)!!.toList()
            log("camera ${camera.id}: frame rate ranges $ranges")
            for (quality in Quality.entries) {
                val max = MaxFrameRate.of(chars, quality)
                log("camera ${camera.id} ${quality.label}: maximum $max fps")
                assertTrue("the camera offers $max fps", ranges.any { it.upper == max } || max == 30)
                assertTrue("never below 30 if the camera can", max >= minOf(30, ranges.maxOf { it.upper }))
                assertEquals(
                    "the same picture size as at 30 fps",
                    BackCameras.encodedLandscapeSize(BackCameras.chooseCaptureSize(chars, quality, 30), quality),
                    BackCameras.encodedLandscapeSize(BackCameras.chooseCaptureSize(chars, quality, max), quality),
                )
                assertEquals(max, MaxFrameRate.resolve(StreamSettings.FPS_MAX, chars, quality))
                assertEquals("the fixed rates stay as chosen", 24, MaxFrameRate.resolve(24, chars, quality))
                val range = BackCameras.chooseFpsRange(chars, max)!!
                assertTrue("the camera is asked for up to $max fps: $range", range.upper == max || max == 30)
            }
        }
    }

    /** Taps "Maximum (.. fps)" in the app's settings, found by its text like a screen reader would. */
    @Test
    fun theMaximumCanBeChosenInTheApp() {
        SettingsStore(context).save(StreamSettings(quality = Quality.P720, fps = 30))
        val max = MaxFrameRate.of(characteristics(BackCameras.list(context).first().id), Quality.P720)
        val label = context.getString(R.string.fps_max_value, max)
        val activity = launchMainActivity(t(60_000))
        try {
            val chip = scrollTo(label)
            assertNotNull("\"$label\" in the settings", chip)
            var target = chip!!
            while (!target.isClickable) target = target.parent ?: break
            assertTrue("tap \"$label\"", target.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            val deadline = SystemClock.uptimeMillis() + t(10_000)
            while (SettingsStore(context).load().fps != StreamSettings.FPS_MAX && SystemClock.uptimeMillis() < deadline) Thread.sleep(100)
            assertEquals("saved as \"maximum\"", StreamSettings.FPS_MAX, SettingsStore(context).load().fps)
            assertNotNull("explanation below the choices", scrollTo(context.getString(R.string.fps_max_desc)))
            log("settings: chose \"$label\"")
        } finally {
            SettingsStore(context).save(StreamSettings())
            instrumentation.runOnMainSync { activity.finish() }
        }
    }

    /**
     * Emulators have no 60 fps camera, so this feeds 60 pictures per second in place of the camera's:
     * all of them must come out of the H.264 encoder, with the phone's own preview open (which shows
     * only every other one, so it cannot hold up the stream).
     */
    @Test
    fun sixtyPicturesPerSecondReachTheViewers() {
        val width = 640
        val height = 360
        val hub = StreamHub(object : StreamHub.Listener {}, queueCapacity = 2_000)
        val gl = GlRenderer(AndroidLogger, MediaClock())
        val previewThread = HandlerThread("test-preview").apply { start() }
        val previewed = AtomicInteger()
        val preview = ImageReader.newInstance(
            width, height, PixelFormat.RGBA_8888, 3, HardwareBuffer.USAGE_CPU_READ_OFTEN or HardwareBuffer.USAGE_GPU_COLOR_OUTPUT,
        )
        preview.setOnImageAvailableListener({ r -> r.acquireLatestImage()?.let { it.close(); previewed.incrementAndGet() } }, Handler(previewThread.looper))
        var encoder: H264Encoder? = null
        try {
            val camera = gl.start(width, height, Orientation.naturalContentSize(width, height, 0))
            val enc = H264Encoder(width, height, 60, 2_000_000, 1, hub, AndroidLogger) {}
            enc.start()
            encoder = enc
            gl.setEncoderSurface(enc.inputSurface, enc.width, enc.height)
            gl.setPreviewSurface(preview.surface, width, height)
            val viewer = hub.subscribeVideo()
            gl.encoderEnabled = true

            val sent = 300
            val start = System.nanoTime()
            for (i in 0 until sent) {
                val wait = start + i * 1_000_000_000L / 60 - System.nanoTime()
                if (wait > 0) Thread.sleep(wait / 1_000_000, (wait % 1_000_000).toInt())
                val canvas = camera.lockCanvas(null)
                canvas.drawColor(Color.rgb(i % 256, 255 - i % 256, 128))
                camera.unlockCanvasAndPost(canvas)
            }
            val frames = ArrayList<EncodedFrame>()
            while (true) {
                val item = viewer.next(t(1_500)) ?: break
                if (item is EncodedFrame) frames.add(item)
            }
            assertTrue("pictures encoded: ${frames.size}", frames.size > 30)
            for (i in 1 until frames.size) assertTrue("timestamps increase", frames[i].timestampUs > frames[i - 1].timestampUs)
            val rate = (frames.size - 1) * 1e6 / (frames.last().timestampUs - frames.first().timestampUs)
            log("60 fps: $sent pictures sent, ${frames.size} encoded (${"%.1f".format(rate)} fps), ${previewed.get()} in the preview")
            assertTrue("the preview shows pictures", previewed.get() > 5)
            assertTrue("the preview shows at most every other picture", previewed.get() <= frames.size * 0.65)
            // A software-emulated device (timeoutScale above 1) is too slow for real time.
            if (scale <= 1.0) assertTrue("about 60 pictures per second: $rate", rate > 50)
        } finally {
            gl.encoderEnabled = false
            gl.setEncoderSurface(null, 0, 0)
            gl.setPreviewSurface(null, 0, 0)
            encoder?.release()
            gl.release()
            preview.close()
            previewThread.quitSafely()
        }
    }

    /** Scrolls the app's page down, then up again, until [text] shows up; null if it never does. */
    private fun scrollTo(text: String): AccessibilityNodeInfo? {
        val deadline = SystemClock.uptimeMillis() + t(60_000)
        var direction = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        while (SystemClock.uptimeMillis() < deadline) {
            // After a tap or a scroll the screen takes a moment to change.
            val lookUntil = SystemClock.uptimeMillis() + t(2_000)
            while (SystemClock.uptimeMillis() < lookUntil) {
                val root = instrumentation.uiAutomation.rootInActiveWindow
                if (root != null) find(root) { it.text?.toString() == text }?.let { return it }
                Thread.sleep(t(200))
            }
            val page = instrumentation.uiAutomation.rootInActiveWindow?.let { root -> find(root) { it.isScrollable } } ?: continue
            if (!page.performAction(direction)) {
                direction = if (direction == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            }
        }
        return null
    }

    private fun find(node: AccessibilityNodeInfo, matches: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
        if (matches(node)) return node
        for (i in 0 until node.childCount) node.getChild(i)?.let { child -> find(child, matches)?.let { return it } }
        return null
    }
}
