package app.androidwebcam.encoder

import android.hardware.camera2.CameraCharacteristics
import app.androidwebcam.Quality
import app.androidwebcam.StreamSettings
import app.androidwebcam.camera.BackCameras

/**
 * What "Maximum" in the frame rate setting means on this phone: the highest rate that the camera
 * offers in its normal video mode and that the H.264 encoder keeps up with, both at the full chosen
 * resolution (typically 60 on phones that can, otherwise 30).
 *
 * The camera's separate slow-motion modes (120 or 240 fps) are left out on purpose: they take over
 * the focus control and need a lot of light.
 */
object MaxFrameRate {
    /** Every phone streams at this rate; the maximum is never below it unless the camera itself is slower. */
    private const val BASE = 30

    /** The rate to stream at for the setting [fps]: itself, or this phone's highest one. Not on the main thread. */
    fun resolve(fps: Int, chars: CameraCharacteristics, quality: Quality): Int =
        if (fps == StreamSettings.FPS_MAX) of(chars, quality) else fps

    fun of(chars: CameraCharacteristics, quality: Quality): Int {
        val size = BackCameras.encodedLandscapeSize(BackCameras.chooseCaptureSize(chars, quality, BASE), quality)
        return highest(
            offered = BackCameras.frameRates(chars),
            cameraCan = { fps -> BackCameras.keepsSizeAt(chars, quality, BASE, fps) },
            encoderCan = { fps -> H264Encoder.keepsUp(size.width, size.height, fps) },
        )
    }

    /** The highest of the camera's [offered] rates above [BASE] that both can do; otherwise [BASE], or less if the camera offers less. */
    internal fun highest(offered: Collection<Int>, cameraCan: (Int) -> Boolean, encoderCan: (Int) -> Boolean): Int =
        offered.filter { it > BASE }.sortedDescending().firstOrNull { cameraCan(it) && encoderCan(it) }
            ?: minOf(BASE, offered.maxOrNull() ?: BASE)
}
