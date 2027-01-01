package app.androidwebcam.encoder

import app.androidwebcam.Quality
import app.androidwebcam.StreamSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MaxFrameRateTest {
    private val all = { _: Int -> true }

    @Test
    fun picksTheHighestRateThatCameraAndEncoderBothDo() {
        val offered = listOf(15, 24, 30, 30, 60)
        assertEquals(60, MaxFrameRate.highest(offered, all, all))
        // The camera has the rate only at smaller pictures, or the encoder is too slow: no smaller picture, no stutter.
        assertEquals(30, MaxFrameRate.highest(offered, { it <= 30 }, all))
        assertEquals(30, MaxFrameRate.highest(offered, all, { it <= 30 }))
        // A rate in between is still better than 30.
        assertEquals(60, MaxFrameRate.highest(listOf(30, 60, 120), all, { it <= 60 }))
        assertEquals(48, MaxFrameRate.highest(listOf(30, 48, 60), { it <= 48 }, all))
    }

    @Test
    fun phonesWithoutAHigherRateStayAtWhatTheyHave() {
        assertEquals(30, MaxFrameRate.highest(listOf(15, 20, 24, 30), all, all))
        assertEquals("camera slower than 30", 20, MaxFrameRate.highest(listOf(10, 20), all, all))
        assertEquals("camera does not say", 30, MaxFrameRate.highest(emptyList(), all, all))
    }

    @Test
    fun bitRateFollowsTheFrameRate() {
        val settings = StreamSettings(quality = Quality.P720, fps = StreamSettings.FPS_MAX)
        // The fixed rates are as before.
        assertEquals(3_500_000, settings.bitrate(30))
        assertEquals(2_800_000, settings.bitrate(24))
        assertEquals(2_100_000, settings.bitrate(15))
        // 60 fps: more than 30 fps, but not twice as much.
        assertEquals(5_250_000, settings.bitrate(60))
        assertTrue(settings.bitrate(31) > settings.bitrate(30))
    }

    @Test
    fun theDefaultIsStill30() {
        assertEquals(30, StreamSettings().fps)
        assertEquals(listOf(15, 24, 30, StreamSettings.FPS_MAX), StreamSettings.FPS_CHOICES)
    }
}
