package app.androidwebcam.core

import app.androidwebcam.core.auth.AccessControl
import app.androidwebcam.core.server.Battery
import app.androidwebcam.core.server.Focus
import app.androidwebcam.core.server.Torch
import app.androidwebcam.core.server.WebCamServer
import app.androidwebcam.core.server.Zoom
import app.androidwebcam.core.stream.AudioConfig
import app.androidwebcam.core.stream.AudioFrame
import app.androidwebcam.core.stream.Avc
import app.androidwebcam.core.stream.EncodedFrame
import app.androidwebcam.core.stream.StreamHub
import app.androidwebcam.core.stream.VideoConfig
import app.androidwebcam.core.tls.IdentityKeyManager
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Development server used for browser end-to-end tests of the viewer. Only loopback
 * clients are accepted; https://dock.test may embed the viewer (stands in for LinkDock). Writes {"code": ..., "pair": ..., "fingerprint": ..., "pin": ...} to the info file.
 * With an AAC file (ADTS), its sound is sent next to the picture like the phone's microphone.
 * The pictures are sent at 30 per second, or at the given rate.
 * The phone's battery is always 76 %, not charging. The phone has a flashlight, off at the start,
 * and zooms from 1× to 8× (1× at the start). Its camera starts in continuous autofocus; focusing
 * takes 0.6 s before the focus is locked.
 */
fun main(args: Array<String>) {
    require(args.size in 4..6) { "usage: <port> <file.h264> <jpegDir> <infoJsonOut> [file.aac] [fps]" }
    val port = args[0].toInt()
    val fps = args.getOrNull(5)?.toInt() ?: 30
    val accessUnits = splitAccessUnits(File(args[1]).readBytes())
    val jpegs = File(args[2]).listFiles { f -> f.name.endsWith(".jpg") }!!.sortedBy { it.name }.map { it.readBytes() }
    val identity = TestSupport.softwareIdentity()
    val access = AccessControl()
    val hub = StreamHub(object : StreamHub.Listener {})
    val server = WebCamServer(
        // tools/embedded-e2e.cjs shows the viewer inside a page of this made-up site (as LinkDock does).
        WebCamServer.Options(port = port, appVersion = "dev", embedder = { it == "https://dock.test" }),
        IdentityKeyManager(identity),
        access,
        hub,
        { _, remote -> remote.isLoopbackAddress },
        battery = { Battery(76, charging = false) },
        torch = object : Torch {
            @Volatile private var on = false

            override fun state(): Boolean = on

            override fun set(on: Boolean): Boolean {
                this.on = on
                return on
            }
        },
        zoom = object : Zoom.Control {
            @Volatile private var ratio = 1f

            override fun state(): Zoom = Zoom(1f, 8f, ratio)

            override fun set(ratio: Float): Zoom {
                this.ratio = ratio.coerceIn(1f, 8f)
                return state()
            }
        },
        focus = object : Focus.Control {
            @Volatile private var mode = Focus.AUTO
            @Volatile private var generation = 0

            override fun state(): Focus = mode

            override fun set(lock: Boolean): Focus {
                val g = ++generation
                mode = if (lock) Focus.FOCUSING else Focus.AUTO
                if (lock) {
                    Thread {
                        Thread.sleep(600)
                        if (generation == g) mode = Focus.LOCKED
                    }.apply { isDaemon = true }.start()
                }
                return mode
            }
        },
    )
    server.start()
    File(args[3]).writeText(
        "{\"code\":\"${access.displayCode}\",\"pair\":\"${access.issuePairingToken()}\",\"fingerprint\":\"${identity.fingerprintSha256}\"," +
            "\"pin\":\"${identity.publicKeyPin}\"}",
    )
    println("dev server on https://127.0.0.1:$port  code=${access.displayCode}")

    // Picture and sound share one clock (µs since start), paced in real time like the phone.
    val startNs = System.nanoTime()
    fun waitUntil(us: Long) {
        val ms = (startNs + us * 1000 - System.nanoTime()) / 1_000_000
        if (ms > 0) Thread.sleep(ms)
    }

    Thread({
        var index = 0L
        var configured = false
        while (true) {
            for (au in accessUnits) {
                val unit = Avc.convertAccessUnit(au)
                if (!configured && unit.sps != null && unit.pps != null) {
                    hub.publishConfig(VideoConfig(Avc.codecString(unit.sps!!), 1280, 720, Avc.decoderConfigurationRecord(unit.sps!!, unit.pps!!), 1))
                    configured = true
                }
                val ts = index * 1_000_000 / fps
                waitUntil(ts)
                hub.publishFrame(EncodedFrame(unit.avcc, ts, unit.isKey, 1))
                index++
            }
        }
    }, "h264-feeder").apply { isDaemon = true }.start()

    if (args.size >= 5) {
        val sound = Adts.parse(File(args[4]).readBytes())
        hub.publishAudioConfig(AudioConfig("mp4a.40.2", sound.rate, sound.channels, sound.asc, 1))
        Thread({
            var index = 0L
            while (true) {
                for (frame in sound.frames) {
                    val ts = index * 1024 * 1_000_000 / sound.rate
                    waitUntil(ts)
                    hub.publishAudio(AudioFrame(frame, ts, 1))
                    index++
                }
            }
        }, "aac-feeder").apply { isDaemon = true }.start()
    }

    Thread({
        while (true) {
            for (jpeg in jpegs) {
                hub.publishJpeg(jpeg)
                Thread.sleep(100)
            }
        }
    }, "mjpeg-feeder").apply { isDaemon = true }.start()

    Thread.currentThread().join()
}

/** Raw AAC frames and their AudioSpecificConfig from an ADTS stream (as written by ffmpeg -f adts). */
private class Adts(val asc: ByteArray, val rate: Int, val channels: Int, val frames: List<ByteArray>) {
    companion object {
        private val RATES = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350)

        fun parse(bytes: ByteArray): Adts {
            val frames = ArrayList<ByteArray>()
            var asc: ByteArray? = null
            var rate = 0
            var channels = 0
            var i = 0
            fun at(k: Int) = bytes[i + k].toInt() and 0xFF
            while (i + 7 <= bytes.size) {
                require(at(0) == 0xFF && at(1) and 0xF0 == 0xF0) { "not ADTS at byte $i" }
                val header = if (at(1) and 1 == 1) 7 else 9
                val objectType = (at(2) shr 6) + 1
                val frequency = (at(2) shr 2) and 0xF
                val ch = ((at(2) and 1) shl 2) or (at(3) shr 6)
                val length = ((at(3) and 3) shl 11) or (at(4) shl 3) or (at(5) shr 5)
                require(length > header && i + length <= bytes.size) { "bad ADTS frame at byte $i" }
                frames.add(bytes.copyOfRange(i + header, i + length))
                if (asc == null) {
                    val bits = (objectType shl 11) or (frequency shl 7) or (ch shl 3)
                    asc = byteArrayOf((bits shr 8).toByte(), bits.toByte())
                    rate = RATES[frequency]
                    channels = ch
                }
                i += length
            }
            return Adts(requireNotNull(asc) { "no AAC frames" }, rate, channels, frames)
        }
    }
}

/** Splits an Annex B elementary stream (encoded with AUD NAL units) into access units. */
private fun splitAccessUnits(stream: ByteArray): List<ByteArray> {
    val units = ArrayList<ByteArray>()
    var current = ByteArrayOutputStream()
    for (nal in Avc.splitAnnexB(stream)) {
        if (Avc.nalType(nal) == Avc.NAL_AUD && current.size() > 0) {
            units.add(current.toByteArray())
            current = ByteArrayOutputStream()
        }
        current.write(byteArrayOf(0, 0, 0, 1))
        current.write(nal)
    }
    if (current.size() > 0) units.add(current.toByteArray())
    return units
}
