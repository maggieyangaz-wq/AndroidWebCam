package app.androidwebcam.core.server

/**
 * The camera's focus, controlled from the viewer page (the same buttons as in the app on the phone).
 * Continuous autofocus can drift and keep the picture blurry; "focus" makes the camera focus once on
 * the middle of the picture and then holds that focus, "auto" goes back to continuous autofocus.
 * Only logged-in viewers in the network may change it: never AI agents, AI access keys or the cloud relay.
 */
enum class Focus(val json: String) {
    /** Continuous autofocus (the camera refocuses by itself). */
    AUTO("auto"),

    /** Focusing on the middle of the picture right now; becomes [LOCKED] when done. */
    FOCUSING("focusing"),

    /** Focused once and held there until someone focuses again or goes back to [AUTO]. */
    LOCKED("locked");

    /** Reads and changes the camera's focus (from server threads). */
    interface Control {
        /** The focus now; null while this camera cannot focus (or the camera is not running yet). Called often: must be cheap. */
        fun state(): Focus?

        /** [lock] true: focus once on the middle and hold it; false: continuous autofocus. Returns the new [state] (null: nothing changed). */
        fun set(lock: Boolean): Focus?
    }

    companion object {
        /** A camera without autofocus. */
        val NONE: Control = object : Control {
            override fun state(): Focus? = null
            override fun set(lock: Boolean): Focus? = null
        }

        /** {"mode":"locked"} for a camera that can focus, null (JSON) without one. */
        fun json(state: Focus?): String = if (state == null) "null" else "{\"mode\":\"${state.json}\"}"
    }
}
