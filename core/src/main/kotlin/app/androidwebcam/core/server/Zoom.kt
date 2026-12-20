package app.androidwebcam.core.server

import app.androidwebcam.core.Json
import java.math.BigDecimal
import java.math.RoundingMode

/**
 * The camera's zoom as the viewer page shows it (the same slider as in the app on the phone).
 * Only logged-in viewers in the network may change it: never AI agents, AI access keys or the
 * cloud relay (their pictures do show the zoomed picture: it is the camera's own zoom).
 *
 * @property min smallest zoom ratio (1 = the whole picture)
 * @property max largest zoom ratio
 * @property ratio current zoom ratio
 */
data class Zoom(val min: Float, val max: Float, val ratio: Float) {
    init {
        require(min.isFinite() && max.isFinite() && ratio.isFinite() && min > 0f && max > min) { "zoom $min..$max ($ratio)" }
    }

    /** {"min":1,"max":10,"ratio":2.5}: two decimals, so viewers are only told about visible changes. */
    fun json(): String = Json.obj("min" to number(min), "max" to number(max), "ratio" to number(ratio))

    /** Reads and changes the camera's zoom (from server threads). */
    interface Control {
        /** The zoom now; null while this camera cannot zoom (or the camera is not running yet). Called often: must be cheap. */
        fun state(): Zoom?

        /** Zooms to [ratio] (kept within min..max) and returns the new [state] (null: no zoom, nothing changed). */
        fun set(ratio: Float): Zoom?
    }

    companion object {
        /** A camera without zoom. */
        val NONE: Control = object : Control {
            override fun state(): Zoom? = null
            override fun set(ratio: Float): Zoom? = null
        }

        private fun number(value: Float): String =
            BigDecimal(value.toDouble()).setScale(2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
    }
}
