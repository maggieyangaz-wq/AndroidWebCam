package app.androidwebcam.core.server

import app.androidwebcam.core.Json

/**
 * The phone's battery as shown in the viewer page (logged-in viewers in the network only; never
 * sent to AI agents or the cloud relay).
 *
 * @property percent charge level, 0–100
 * @property charging connected to power and charging (or full)
 */
data class Battery(val percent: Int, val charging: Boolean) {
    init {
        require(percent in 0..100) { "percent $percent" }
    }

    /** {"percent":85,"charging":false} */
    fun json(): String = Json.obj("percent" to percent.toString(), "charging" to charging.toString())
}
