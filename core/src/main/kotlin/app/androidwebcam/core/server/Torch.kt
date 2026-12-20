package app.androidwebcam.core.server

/**
 * The phone's flashlight, switched from the viewer page (the same switch as in the app on the
 * phone). Only logged-in viewers in the network may switch it: never AI agents, AI access keys or
 * the cloud relay.
 */
interface Torch {
    /** On or off; null while this camera has no flashlight (or the camera is not running yet). Called often: must be cheap. */
    fun state(): Boolean?

    /** Turns the flashlight on or off and returns the new [state] (null: no flashlight, nothing changed). */
    fun set(on: Boolean): Boolean?

    companion object {
        /** No flashlight. */
        val NONE: Torch = object : Torch {
            override fun state(): Boolean? = null
            override fun set(on: Boolean): Boolean? = null
        }

        /** {"on":true} for a flashlight, null (JSON) without one. */
        fun json(state: Boolean?): String = if (state == null) "null" else "{\"on\":$state}"
    }
}
