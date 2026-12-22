package app.androidwebcam.core

import app.androidwebcam.core.auth.AccessControl
import app.androidwebcam.core.http.WebSocket
import app.androidwebcam.core.server.Battery
import app.androidwebcam.core.server.Focus
import app.androidwebcam.core.server.Torch
import app.androidwebcam.core.server.WebCamServer
import app.androidwebcam.core.server.Zoom
import app.androidwebcam.core.stream.AudioConfig
import app.androidwebcam.core.stream.AudioFrame
import app.androidwebcam.core.stream.EncodedFrame
import app.androidwebcam.core.stream.StreamHub
import app.androidwebcam.core.stream.VideoConfig
import app.androidwebcam.core.tls.IdentityKeyManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLSocket

class ServerIntegrationTest {
    private val identity = TestSupport.softwareIdentity()
    private val access = AccessControl()
    private val allow = AtomicBoolean(true)
    private val hub = StreamHub(object : StreamHub.Listener {})
    private val snapshots = java.util.concurrent.CopyOnWriteArrayList<String>()
    private val aiKeys = app.androidwebcam.core.auth.AiKeys()
    @Volatile private var battery: Battery? = null
    /** The phone's flashlight as the app reports it (null: none); switches are recorded. */
    @Volatile private var torchOn: Boolean? = null
    private val torchSwitches = java.util.concurrent.CopyOnWriteArrayList<Boolean>()
    /** The camera's zoom as the app reports it (null: it cannot zoom); requested ratios are recorded. */
    @Volatile private var zoom: Zoom? = null
    private val zoomRequests = java.util.concurrent.CopyOnWriteArrayList<Float>()
    /** The camera's focus as the app reports it (null: no autofocus); requests are recorded. */
    @Volatile private var focus: Focus? = null
    private val focusRequests = java.util.concurrent.CopyOnWriteArrayList<Boolean>()
    private lateinit var server: WebCamServer
    private lateinit var host: String

    @Before
    fun setUp() {
        server = WebCamServer(
            WebCamServer.Options(port = 0, appVersion = "test", maxConnectionsPerAddress = 6, requestHeaderDeadlineMs = 500, snapshotWaitMs = 1500),
            IdentityKeyManager(identity),
            access,
            hub,
            { _, _ -> allow.get() },
            object : WebCamServer.Listener {
                override fun onSnapshot(address: String, client: String) {
                    snapshots.add("$address $client")
                }
            },
            aiKeys = aiKeys,
            battery = { battery },
            torch = object : Torch {
                override fun state(): Boolean? = torchOn

                override fun set(on: Boolean): Boolean? {
                    if (torchOn == null) return null
                    torchSwitches.add(on)
                    torchOn = on
                    return on
                }
            },
            zoom = object : Zoom.Control {
                override fun state(): Zoom? = zoom

                override fun set(ratio: Float): Zoom? {
                    val z = zoom ?: return null
                    zoomRequests.add(ratio)
                    return z.copy(ratio = ratio.coerceIn(z.min, z.max)).also { zoom = it }
                }
            },
            focus = object : Focus.Control {
                override fun state(): Focus? = focus

                override fun set(lock: Boolean): Focus? {
                    if (focus == null) return null
                    focusRequests.add(lock)
                    return (if (lock) Focus.FOCUSING else Focus.AUTO).also { focus = it }
                }
            },
        )
        server.start()
        host = "127.0.0.1:${server.port}"
    }

    @After
    fun tearDown() = server.stop()

    private fun connect(protocol: String = "TLSv1.3"): TestSupport.Client {
        val socket = TestSupport.clientContext(identity, protocol).socketFactory.createSocket() as SSLSocket
        socket.connect(InetSocketAddress("127.0.0.1", server.port), 5000)
        socket.soTimeout = 5000
        if (protocol != "TLSv1.3") socket.enabledProtocols = arrayOf(protocol)
        socket.startHandshake()
        return TestSupport.Client(socket)
    }

    private fun json(body: String) = mapOf("Origin" to "https://$host", "Content-Type" to "application/json") to body

    private fun login(client: TestSupport.Client): String {
        val (headers, body) = json("{\"code\":\"${access.displayCode}\"}")
        val r = client.request("POST", "/api/login", host, headers, body)
        assertEquals(204, r.status)
        val cookie = r.header("set-cookie")!!
        assertTrue(cookie.contains("Secure") && cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"))
        return cookie.substringBefore(';')
    }

    @Test
    fun servesViewerPageWithStrictSecurityHeaders() {
        connect().use { c ->
            val r = c.request("GET", "/", host)
            assertEquals(200, r.status)
            assertTrue(r.text.contains("app.js"))
            val csp = r.header("content-security-policy")!!
            assertTrue(csp.contains("default-src 'none'") && csp.contains("frame-ancestors 'none'"))
            assertTrue(csp.contains("connect-src 'self' wss://$host"))
            assertEquals("no-store", r.header("cache-control"))
            assertEquals("nosniff", r.header("x-content-type-options"))
            // keep-alive: a second request on the same TLS connection
            assertEquals(200, c.request("GET", "/app.js", host).status)
        }
    }

    @Test
    fun rejectsForeignHostHeaders() {
        connect().use { c -> assertEquals(421, c.request("GET", "/", "evil.example:${server.port}").status) }
    }

    @Test
    fun refusesTls12() {
        try {
            connect("TLSv1.2").use { }
            fail("TLS 1.2 must be refused")
        } catch (expected: Exception) {
        }
    }

    @Test
    fun deniedNetworksAreDroppedBeforeHandshake() {
        allow.set(false)
        try {
            connect().use { it.request("GET", "/", host) }
            fail("connection should have been closed")
        } catch (expected: Exception) {
        }
    }

    @Test
    fun loginFlowProtectsApi() {
        connect().use { c ->
            assertEquals(401, c.request("GET", "/api/status", host).status)
            // Missing Origin -> CSRF protection
            assertEquals(403, c.request("POST", "/api/login", host, mapOf("Content-Type" to "application/json"), "{\"code\":\"x\"}").status)
            val (headers, _) = json("")
            val wrong = c.request("POST", "/api/login", host, headers, "{\"code\":\"00000000\"}")
            assertEquals(401, wrong.status)
            assertTrue(wrong.text.contains("attemptsLeft"))
            val cookie = login(c)
            val status = c.request("GET", "/api/status", host, mapOf("Cookie" to cookie))
            assertEquals(200, status.status)
            assertTrue(status.text.contains("\"version\":\"test\""))
            assertEquals(204, c.request("POST", "/api/logout", host, mapOf("Origin" to "https://$host", "Cookie" to cookie), "").status)
            assertEquals(401, c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).status)
        }
    }

    @Test
    fun pairingTokenLogsIn() {
        val token = access.issuePairingToken()
        connect().use { c ->
            val (headers, body) = json("{\"token\":\"$token\"}")
            assertEquals(204, c.request("POST", "/api/pair", host, headers, body).status)
            assertEquals(401, c.request("POST", "/api/pair", host, headers, body).status)
        }
    }

    @Test
    fun streamsH264OverWebSocket() {
        val cookie = connect().use { login(it) }
        hub.publishConfig(VideoConfig("avc1.64001f", 1280, 720, byteArrayOf(1, 2, 3), generation = 7))
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            val upgrade = c.readResponse(readBody = false)
            assertEquals(101, upgrade.status)
            assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", upgrade.header("sec-websocket-accept"))

            val config = readServerFrame(c)
            assertEquals(WebSocket.OP_TEXT, config.first)
            val text = String(config.second)
            assertTrue(text.contains("\"type\":\"config\"") && text.contains("avc1.64001f"))
            assertTrue(text.contains(Base64.getEncoder().encodeToString(byteArrayOf(1, 2, 3))))

            // Give the server a moment to register the subscriber, then publish a keyframe.
            Thread.sleep(200)
            hub.publishFrame(EncodedFrame(byteArrayOf(9, 8, 7), 0x0102030405L, isKey = true, generation = 7))
            val frame = readServerFrame(c)
            assertEquals(WebSocket.OP_BINARY, frame.first)
            val data = frame.second
            assertEquals(13, data.size)
            assertEquals(1, data[0].toInt())
            assertEquals(1, data[1].toInt())
            var ts = 0L
            for (i in 2 until 10) ts = (ts shl 8) or (data[i].toLong() and 0xFF)
            assertEquals(0x0102030405L, ts)
            assertEquals(1, server.currentViewers().size)

            // Sound: its configuration as text, then raw AAC frames with type 2 and the same clock.
            hub.publishAudioConfig(AudioConfig("mp4a.40.2", 48000, 1, byteArrayOf(0x11, 0x88.toByte()), generation = 3))
            val audioConfig = String(readServerFrame(c).second)
            assertTrue(audioConfig, audioConfig.contains("\"type\":\"audio-config\"") && audioConfig.contains("\"codec\":\"mp4a.40.2\""))
            assertTrue(audioConfig.contains("\"sampleRate\":48000") && audioConfig.contains("\"channels\":1"))
            assertTrue(audioConfig.contains(Base64.getEncoder().encodeToString(byteArrayOf(0x11, 0x88.toByte()))))
            hub.publishAudio(AudioFrame(byteArrayOf(5, 6), 0x0102030999L, generation = 3))
            val sound = readServerFrame(c)
            assertEquals(WebSocket.OP_BINARY, sound.first)
            assertEquals(12, sound.second.size)
            assertEquals(2, sound.second[0].toInt())
            assertEquals(0, sound.second[1].toInt())
            ts = 0L
            for (i in 2 until 10) ts = (ts shl 8) or (sound.second[i].toLong() and 0xFF)
            assertEquals(0x0102030999L, ts)
            hub.publishAudioConfig(null)
            assertEquals("{\"type\":\"audio-off\"}", String(readServerFrame(c).second))
        }
    }

    @Test
    fun answersViewerPingsEvenWithoutPictures() {
        // No decoder config and no frames (e.g. the camera is busy): the phone still answers each
        // ping, so the viewer can tell "no picture right now" from "the phone is gone".
        val cookie = connect().use { login(it) }
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            repeat(2) {
                WebSocket.writeMaskedFrame(c.output, WebSocket.OP_TEXT, "{\"type\":\"ping\"}".toByteArray(), java.security.SecureRandom())
                c.output.flush()
                val pong = readServerFrame(c)
                assertEquals(WebSocket.OP_TEXT, pong.first)
                assertEquals("{\"type\":\"pong\"}", String(pong.second))
            }
        }
    }

    @Test
    fun revokedSessionsEndTheStreamAndTheOldCode() {
        // What the phone does when it loses its network: viewers are told the session ended, and
        // neither the old session nor the old code work afterwards.
        val oldCode = access.displayCode
        val cookie = connect().use { login(it) }
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            access.revokeAll()
            val close = readServerFrame(c)
            assertEquals(WebSocket.OP_CLOSE, close.first)
            assertEquals(4401, ((close.second[0].toInt() and 0xFF) shl 8) or (close.second[1].toInt() and 0xFF))
        }
        assertTrue(access.displayCode != oldCode)
        connect().use { c ->
            assertEquals(401, c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).status)
            val (headers, _) = json("")
            assertEquals(401, c.request("POST", "/api/login", host, headers, "{\"code\":\"$oldCode\"}").status)
        }
    }

    @Test
    fun webSocketRequiresSameOrigin() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://evil.example\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(403, c.readResponse().status)
        }
    }

    @Test
    fun streamsMjpeg() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            c.send("GET /mjpeg HTTP/1.1\r\nHost: $host\r\nCookie: $cookie\r\n\r\n")
            val head = c.readResponse(readBody = false)
            assertEquals(200, head.status)
            assertTrue(head.header("content-type")!!.startsWith("multipart/x-mixed-replace"))
            Thread.sleep(200)
            val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 1, 2, 0xFF.toByte(), 0xD9.toByte())
            hub.publishJpeg(jpeg)
            assertEquals("--awcframe", TestSupport.readLine(c.input))
            assertEquals("Content-Type: image/jpeg", TestSupport.readLine(c.input))
            assertEquals("Content-Length: 6", TestSupport.readLine(c.input))
            assertEquals("", TestSupport.readLine(c.input))
            val body = ByteArray(6)
            var n = 0
            while (n < 6) n += c.input.read(body, n, 6 - n)
            assertEquals(jpeg.toList(), body.toList())
        }
    }

    @Test
    fun snapshotReturnsOneFreshPictureToLoggedInClients() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            assertEquals(401, c.request("GET", "/api/snapshot", host).status)
            assertEquals(403, c.request("GET", "/api/snapshot", host, mapOf("Cookie" to cookie, "Sec-Fetch-Site" to "cross-site")).status)
            // Only a picture published after the request counts (subscribing starts JPEG encoding).
            hub.publishJpeg(byteArrayOf(1, 2, 3))
            val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 7, 7, 0xFF.toByte(), 0xD9.toByte())
            val publishing = java.util.concurrent.atomic.AtomicBoolean(true)
            val publisher = Thread {
                while (publishing.get()) {
                    hub.publishJpeg(jpeg)
                    Thread.sleep(50)
                }
            }.apply { start() }
            val headers = mapOf("Cookie" to cookie, "User-Agent" to "AndroidWebCam-AI/1.0.0 (Linux)")
            val r = c.request("GET", "/api/snapshot", host, headers)
            publishing.set(false)
            publisher.join()
            assertEquals(200, r.status)
            assertEquals("image/jpeg", r.header("content-type"))
            assertEquals("no-store", r.header("cache-control"))
            assertEquals(jpeg.toList(), r.body.toList())
            assertEquals(listOf("127.0.0.1 Unknown"), snapshots) // client as described at login
            assertEquals(0, hub.mjpegViewers) // JPEG encoding stops again
            // At most one picture per second and address: not an unlimited extra stream.
            val again = c.request("GET", "/api/snapshot", host, headers)
            assertEquals(429, again.status)
            assertEquals("1", again.header("retry-after"))
        }
    }

    @Test
    fun aiKeyLetsAgentsTakePicturesWithoutLoggingIn() {
        val cookie = connect().use { login(it) }
        var issued = ""
        connect().use { c ->
            // Only logged-in viewers can create a key, and only from the viewer page (same origin).
            assertEquals(401, c.request("POST", "/api/ai-key", host, mapOf("Origin" to "https://$host", "Content-Type" to "application/json"), "{}").status)
            assertEquals(403, c.request("POST", "/api/ai-key", host, mapOf("Cookie" to cookie, "Content-Type" to "application/json"), "{}").status)
            val created = c.request("POST", "/api/ai-key", host, mapOf("Cookie" to cookie, "Origin" to "https://$host", "Content-Type" to "application/json"), "{}")
            assertEquals(200, created.status)
            val key = Regex("\"key\":\"(awc_[A-Za-z0-9_-]{43})\"").find(created.text)!!.groupValues[1]
            issued = key

            assertEquals(401, c.request("GET", "/api/snapshot", host, mapOf("Authorization" to "Bearer awc_${"x".repeat(43)}")).status)
            val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 9, 0xFF.toByte(), 0xD9.toByte())
            val publishing = java.util.concurrent.atomic.AtomicBoolean(true)
            val publisher = Thread {
                while (publishing.get()) {
                    hub.publishJpeg(jpeg)
                    Thread.sleep(50)
                }
            }.apply { start() }
            val r = c.request("GET", "/api/snapshot", host, mapOf("Authorization" to "Bearer $key", "User-Agent" to "curl/8.5.0"))
            publishing.set(false)
            publisher.join()
            assertEquals(200, r.status)
            assertEquals(jpeg.toList(), r.body.toList())
            assertEquals(listOf("127.0.0.1 AI key · curl"), snapshots)
            // The key never opens the live stream.
            c.send("GET /mjpeg HTTP/1.1\r\nHost: $host\r\nAuthorization: Bearer $key\r\n\r\n")
            assertEquals(401, c.readResponse().status)
        }
        // Revoked on the phone (e.g. "disconnect all"): the key stops working.
        aiKeys.revokeAll()
        Thread.sleep(1100) // one picture per second and address
        connect().use { c -> assertEquals(401, c.request("GET", "/api/snapshot", host, mapOf("Authorization" to "Bearer $issued")).status) }
    }

    @Test
    fun snapshotWithoutPictureFailsCleanly() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            val r = c.request("GET", "/api/snapshot", host, mapOf("Cookie" to cookie))
            assertEquals(503, r.status)
            assertEquals(0, hub.mjpegViewers)
        }
    }

    @Test
    fun statusTellsLoggedInViewersTheKeyPinAndOffersTheAiBridge() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            val status = c.request("GET", "/api/status", host, mapOf("Cookie" to cookie))
            assertTrue(status.text.contains("\"pin\":\"${identity.publicKeyPin}\""))
            assertTrue(status.text.contains("\"fingerprint\":\"${identity.fingerprintSha256}\""))
            val bridge = c.request("GET", "/awc-ai.mjs", host)
            assertEquals(200, bridge.status)
            assertEquals("attachment; filename=\"awc-ai.mjs\"", bridge.header("content-disposition"))
            assertTrue(bridge.text.contains("camera_snapshot"))
        }
    }

    @Test
    fun viewersSeeThePhonesBattery() {
        val cookie = connect().use { login(it) }
        connect().use { c ->
            // Unknown (e.g. the system did not report it yet): nothing shown.
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"battery\":null"))
            battery = Battery(57, charging = false)
            val status = c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text
            assertTrue(status, status.contains("\"battery\":{\"percent\":57,\"charging\":false}"))
            // Only for logged-in viewers.
            val anonymous = c.request("GET", "/api/status", host)
            assertEquals(401, anonymous.status)
            assertTrue(!anonymous.text.contains("percent"))
        }
        // Live (H.264) viewers get it pushed: at once, then only when it changes.
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            val first = readServerFrame(c)
            assertEquals(WebSocket.OP_TEXT, first.first)
            assertEquals("{\"type\":\"battery\",\"percent\":57,\"charging\":false}", String(first.second))
            battery = Battery(58, charging = true)
            assertEquals("{\"type\":\"battery\",\"percent\":58,\"charging\":true}", String(readServerFrame(c).second))
            // Unchanged: nothing more is sent (the next message is the answer to a ping 1.5 s later).
            Thread.sleep(1_500)
            WebSocket.writeMaskedFrame(c.output, WebSocket.OP_TEXT, "{\"type\":\"ping\"}".toByteArray(), java.security.SecureRandom())
            c.output.flush()
            assertEquals("{\"type\":\"pong\"}", String(readServerFrame(c).second))
            // A battery that cannot be read hides nothing else: the stream goes on.
            battery = null
            hub.publishConfig(VideoConfig("avc1.64001f", 1280, 720, byteArrayOf(1, 2, 3), generation = 1))
            assertTrue(String(readServerFrame(c).second).contains("\"type\":\"config\""))
        }
    }

    @Test
    fun batteryValuesAreChecked() {
        assertEquals("{\"percent\":100,\"charging\":true}", Battery(100, true).json())
        for (bad in listOf(-1, 101)) {
            try {
                Battery(bad, false)
                fail("percent $bad must be refused")
            } catch (expected: IllegalArgumentException) {
            }
        }
    }

    @Test
    fun viewersSwitchThePhonesFlashlight() {
        val cookie = connect().use { login(it) }
        val viewer = mapOf("Cookie" to cookie, "Origin" to "https://$host", "Content-Type" to "application/json")
        connect().use { c ->
            // No flashlight: no button, nothing to switch.
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"torch\":null"))
            assertEquals(409, c.request("POST", "/api/torch", host, viewer, "{\"on\":true}").status)
            torchOn = false
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"torch\":{\"on\":false}"))

            val on = c.request("POST", "/api/torch", host, viewer, "{\"on\":true}")
            assertEquals(200, on.status)
            assertEquals("{\"on\":true}", on.text)
            assertEquals(true, torchOn)
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"torch\":{\"on\":true}"))
            assertEquals("{\"on\":false}", c.request("POST", "/api/torch", host, viewer, "{ \"on\" : false }").text)
            assertEquals(false, torchOn)
            assertEquals(listOf(true, false), torchSwitches.toList())

            // Only logged-in viewers, from the viewer page itself, with a clear request.
            assertEquals(401, c.request("POST", "/api/torch", host, viewer - "Cookie", "{\"on\":true}").status)
            assertEquals(403, c.request("POST", "/api/torch", host, viewer - "Origin", "{\"on\":true}").status)
            assertEquals(403, c.request("POST", "/api/torch", host, viewer + ("Origin" to "https://evil.example"), "{\"on\":true}").status)
            assertEquals(403, c.request("POST", "/api/torch", host, viewer + ("Sec-Fetch-Site" to "cross-site"), "{\"on\":true}").status)
            assertEquals(415, c.request("POST", "/api/torch", host, viewer + ("Content-Type" to "text/plain"), "{\"on\":true}").status)
            for (bad in listOf("{}", "{\"on\":\"true\"}", "{\"on\":1}", "{\"on\":truex}", "{\"off\":true}")) {
                assertEquals(bad, 400, c.request("POST", "/api/torch", host, viewer, bad).status)
            }
            assertEquals(405, c.request("GET", "/api/torch", host, mapOf("Cookie" to cookie)).status)
            // An AI access key takes single pictures only: it cannot switch the flashlight.
            val key = aiKeys.create(java.net.InetAddress.getByName("127.0.0.1"))
            val ai = mapOf("Authorization" to "Bearer $key", "Origin" to "https://$host", "Content-Type" to "application/json")
            assertEquals(401, c.request("POST", "/api/torch", host, ai, "{\"on\":true}").status)
            assertEquals(listOf(true, false), torchSwitches.toList())

            // Inside LinkDock (no cookies): the page's own token in the header.
            val embedded = c.request("POST", "/api/login", host, viewer - "Cookie" + ("X-AWC-Embedded" to "1"), "{\"code\":\"${access.displayCode}\"}")
            val token = Regex("\"session\":\"([A-Za-z0-9_-]+)\"").find(embedded.text)!!.groupValues[1]
            assertEquals("{\"on\":true}", c.request("POST", "/api/torch", host, viewer - "Cookie" + ("X-AWC-Session" to token), "{\"on\":true}").text)
            assertEquals(true, torchOn)
        }
        // Live (H.264) viewers see every change, also one made on the phone: at once, then when it changes.
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            assertEquals("{\"type\":\"torch\",\"on\":true}", String(readServerFrame(c).second))
            torchOn = false // switched off on the phone
            assertEquals("{\"type\":\"torch\",\"on\":false}", String(readServerFrame(c).second))
            torchOn = null // the camera has no flashlight any more: the button goes away
            assertEquals("{\"type\":\"torch\",\"on\":null}", String(readServerFrame(c).second))
            // Unchanged: nothing more is sent (the next message is the answer to a ping 1.5 s later).
            Thread.sleep(1_500)
            WebSocket.writeMaskedFrame(c.output, WebSocket.OP_TEXT, "{\"type\":\"ping\"}".toByteArray(), java.security.SecureRandom())
            c.output.flush()
            assertEquals("{\"type\":\"pong\"}", String(readServerFrame(c).second))
        }
    }

    @Test
    fun viewersZoomTheCamera() {
        val cookie = connect().use { login(it) }
        val viewer = mapOf("Cookie" to cookie, "Origin" to "https://$host", "Content-Type" to "application/json")
        connect().use { c ->
            // A camera without zoom: no zoom control, nothing to change.
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"zoom\":null"))
            assertEquals(409, c.request("POST", "/api/zoom", host, viewer, "{\"ratio\":2}").status)
            zoom = Zoom(1f, 10f, 1f)
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"zoom\":{\"min\":1,\"max\":10,\"ratio\":1}"))

            val zoomed = c.request("POST", "/api/zoom", host, viewer, "{\"ratio\":2.5}")
            assertEquals(200, zoomed.status)
            assertEquals("{\"min\":1,\"max\":10,\"ratio\":2.5}", zoomed.text)
            assertEquals(2.5f, zoom!!.ratio)
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"ratio\":2.5}"))
            // Kept within the camera's range; two decimals are enough for every viewer.
            assertEquals("{\"min\":1,\"max\":10,\"ratio\":10}", c.request("POST", "/api/zoom", host, viewer, "{\"ratio\":40}").text)
            assertEquals("{\"min\":1,\"max\":10,\"ratio\":1}", c.request("POST", "/api/zoom", host, viewer, "{ \"ratio\" : 0.5 }").text)
            assertEquals("{\"min\":1,\"max\":10,\"ratio\":3.33}", c.request("POST", "/api/zoom", host, viewer, "{\"ratio\":3.3333}").text)
            assertEquals(listOf(2.5f, 40f, 0.5f, 3.3333f), zoomRequests.toList())

            // Only logged-in viewers, from the viewer page itself, with a clear request.
            assertEquals(401, c.request("POST", "/api/zoom", host, viewer - "Cookie", "{\"ratio\":2}").status)
            assertEquals(403, c.request("POST", "/api/zoom", host, viewer - "Origin", "{\"ratio\":2}").status)
            assertEquals(403, c.request("POST", "/api/zoom", host, viewer + ("Origin" to "https://evil.example"), "{\"ratio\":2}").status)
            assertEquals(415, c.request("POST", "/api/zoom", host, viewer + ("Content-Type" to "text/plain"), "{\"ratio\":2}").status)
            for (bad in listOf("{}", "{\"ratio\":\"2\"}", "{\"ratio\":0}", "{\"ratio\":-2}", "{\"ratio\":NaN}", "{\"ratio\":1e9}", "{\"ratio\":2x}", "{\"zoom\":2}")) {
                assertEquals(bad, 400, c.request("POST", "/api/zoom", host, viewer, bad).status)
            }
            assertEquals(405, c.request("GET", "/api/zoom", host, mapOf("Cookie" to cookie)).status)
            // An AI access key takes single pictures only: it cannot zoom.
            val key = aiKeys.create(java.net.InetAddress.getByName("127.0.0.1"))
            val ai = mapOf("Authorization" to "Bearer $key", "Origin" to "https://$host", "Content-Type" to "application/json")
            assertEquals(401, c.request("POST", "/api/zoom", host, ai, "{\"ratio\":2}").status)
            assertEquals(4, zoomRequests.size)

            // Inside LinkDock (no cookies): the page's own token in the header.
            val embedded = c.request("POST", "/api/login", host, viewer - "Cookie" + ("X-AWC-Embedded" to "1"), "{\"code\":\"${access.displayCode}\"}")
            val token = Regex("\"session\":\"([A-Za-z0-9_-]+)\"").find(embedded.text)!!.groupValues[1]
            assertEquals(200, c.request("POST", "/api/zoom", host, viewer - "Cookie" + ("X-AWC-Session" to token), "{\"ratio\":2}").status)
            assertEquals(2f, zoom!!.ratio)
        }
        // Live (H.264) viewers see every change, also one made on the phone: at once, then when it changes.
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            assertEquals("{\"type\":\"zoom\",\"min\":1,\"max\":10,\"ratio\":2}", String(readServerFrame(c).second))
            zoom = Zoom(1f, 10f, 4.001f) // moved on the phone
            assertEquals("{\"type\":\"zoom\",\"min\":1,\"max\":10,\"ratio\":4}", String(readServerFrame(c).second))
            zoom = Zoom(1f, 10f, 4.002f) // too small a change to show: nothing is sent
            Thread.sleep(1_500)
            WebSocket.writeMaskedFrame(c.output, WebSocket.OP_TEXT, "{\"type\":\"ping\"}".toByteArray(), java.security.SecureRandom())
            c.output.flush()
            assertEquals("{\"type\":\"pong\"}", String(readServerFrame(c).second))
            zoom = null // the camera cannot zoom any more: the control goes away
            assertEquals("{\"type\":\"zoom\",\"ratio\":null}", String(readServerFrame(c).second))
        }
    }

    @Test
    fun viewersFocusTheCamera() {
        val cookie = connect().use { login(it) }
        val viewer = mapOf("Cookie" to cookie, "Origin" to "https://$host", "Content-Type" to "application/json")
        connect().use { c ->
            // A camera without autofocus: no focus buttons, nothing to change.
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"focus\":null"))
            assertEquals(409, c.request("POST", "/api/focus", host, viewer, "{\"lock\":true}").status)
            focus = Focus.AUTO
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"focus\":{\"mode\":\"auto\"}"))

            val focusing = c.request("POST", "/api/focus", host, viewer, "{\"lock\":true}")
            assertEquals(200, focusing.status)
            assertEquals("{\"mode\":\"focusing\"}", focusing.text)
            focus = Focus.LOCKED // the camera finished focusing
            assertTrue(c.request("GET", "/api/status", host, mapOf("Cookie" to cookie)).text.contains("\"focus\":{\"mode\":\"locked\"}"))
            assertEquals("{\"mode\":\"auto\"}", c.request("POST", "/api/focus", host, viewer, "{ \"lock\" : false }").text)
            assertEquals(Focus.AUTO, focus)
            assertEquals(listOf(true, false), focusRequests.toList())

            // Only logged-in viewers, from the viewer page itself, with a clear request.
            assertEquals(401, c.request("POST", "/api/focus", host, viewer - "Cookie", "{\"lock\":true}").status)
            assertEquals(403, c.request("POST", "/api/focus", host, viewer - "Origin", "{\"lock\":true}").status)
            assertEquals(403, c.request("POST", "/api/focus", host, viewer + ("Origin" to "https://evil.example"), "{\"lock\":true}").status)
            assertEquals(403, c.request("POST", "/api/focus", host, viewer + ("Sec-Fetch-Site" to "cross-site"), "{\"lock\":true}").status)
            assertEquals(415, c.request("POST", "/api/focus", host, viewer + ("Content-Type" to "text/plain"), "{\"lock\":true}").status)
            for (bad in listOf("{}", "{\"lock\":\"true\"}", "{\"lock\":1}", "{\"lock\":truex}", "{\"focus\":true}")) {
                assertEquals(bad, 400, c.request("POST", "/api/focus", host, viewer, bad).status)
            }
            assertEquals(405, c.request("GET", "/api/focus", host, mapOf("Cookie" to cookie)).status)
            // An AI access key takes single pictures only: it cannot change the focus.
            val key = aiKeys.create(java.net.InetAddress.getByName("127.0.0.1"))
            val ai = mapOf("Authorization" to "Bearer $key", "Origin" to "https://$host", "Content-Type" to "application/json")
            assertEquals(401, c.request("POST", "/api/focus", host, ai, "{\"lock\":true}").status)
            assertEquals(listOf(true, false), focusRequests.toList())

            // Inside LinkDock (no cookies): the page's own token in the header.
            val embedded = c.request("POST", "/api/login", host, viewer - "Cookie" + ("X-AWC-Embedded" to "1"), "{\"code\":\"${access.displayCode}\"}")
            val token = Regex("\"session\":\"([A-Za-z0-9_-]+)\"").find(embedded.text)!!.groupValues[1]
            assertEquals("{\"mode\":\"focusing\"}", c.request("POST", "/api/focus", host, viewer - "Cookie" + ("X-AWC-Session" to token), "{\"lock\":true}").text)
            assertEquals(Focus.FOCUSING, focus)
        }
        // Live (H.264) viewers see every change, also one made on the phone: at once, then when it changes.
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Origin: https://$host\r\nCookie: $cookie\r\n\r\n",
            )
            assertEquals(101, c.readResponse(readBody = false).status)
            assertEquals("{\"type\":\"focus\",\"mode\":\"focusing\"}", String(readServerFrame(c).second))
            focus = Focus.LOCKED // done focusing
            assertEquals("{\"type\":\"focus\",\"mode\":\"locked\"}", String(readServerFrame(c).second))
            focus = Focus.AUTO // back to autofocus on the phone
            assertEquals("{\"type\":\"focus\",\"mode\":\"auto\"}", String(readServerFrame(c).second))
            focus = null // the camera cannot focus any more: the buttons go away
            assertEquals("{\"type\":\"focus\",\"mode\":null}", String(readServerFrame(c).second))
            Thread.sleep(1_500)
            WebSocket.writeMaskedFrame(c.output, WebSocket.OP_TEXT, "{\"type\":\"ping\"}".toByteArray(), java.security.SecureRandom())
            c.output.flush()
            assertEquals("{\"type\":\"pong\"}", String(readServerFrame(c).second))
        }
    }

    @Test
    fun zoomValuesAreChecked() {
        assertEquals("{\"min\":1,\"max\":8.5,\"ratio\":1.25}", Zoom(1f, 8.5f, 1.25f).json())
        for ((min, max, ratio) in listOf(Triple(1f, 1f, 1f), Triple(0f, 2f, 1f), Triple(1f, Float.NaN, 1f), Triple(1f, 2f, Float.POSITIVE_INFINITY))) {
            try {
                Zoom(min, max, ratio)
                fail("zoom $min..$max ($ratio) must be refused")
            } catch (expected: IllegalArgumentException) {
            }
        }
    }

    @Test
    fun limitsConcurrentViewers() {
        val cookie = connect().use { login(it) }
        val clients = (1..5).map { connect() }
        try {
            val statuses = clients.map { c ->
                c.send("GET /mjpeg HTTP/1.1\r\nHost: $host\r\nCookie: $cookie\r\n\r\n")
                c.readResponse(readBody = false).status
            }
            assertEquals(4, statuses.count { it == 200 })
            assertEquals(1, statuses.count { it == 503 })
        } finally {
            clients.forEach { it.close() }
        }
    }

    @Test
    fun slowHeadersAreCutOff() {
        connect().use { c ->
            c.send("GET / HTTP/1.1\r\nHost: $host\r\n")
            Thread.sleep(800)
            c.send("X-Slow: 1\r\n\r\n")
            assertEquals(408, c.readResponse().status)
        }
    }

    @Test
    fun oneDeviceCannotTakeAllConnectionSlots() {
        val clients = ArrayList<TestSupport.Client>()
        try {
            repeat(6) { clients.add(connect()) }
            try {
                connect().use { it.request("GET", "/", host) }
                fail("7th connection from the same address must be refused")
            } catch (expected: Exception) {
            }
        } finally {
            clients.forEach { it.close() }
        }
        Thread.sleep(300)
        connect().use { assertEquals(200, it.request("GET", "/", host).status) }
    }

    /** Reads one unmasked server frame: (opcode, payload). */
    private fun readServerFrame(c: TestSupport.Client): Pair<Int, ByteArray> {
        val input = c.input
        val b0 = input.read()
        val b1 = input.read()
        assertNotNull(b0)
        var len = (b1 and 0x7F).toLong()
        if (len == 126L) len = ((input.read() shl 8) or input.read()).toLong()
        else if (len == 127L) { len = 0; repeat(8) { len = (len shl 8) or input.read().toLong() } }
        val out = ByteArrayOutputStream()
        val buf = ByteArray(len.toInt())
        var read = 0
        while (read < buf.size) read += input.read(buf, read, buf.size - read)
        out.write(buf)
        return (b0 and 0x0F) to out.toByteArray()
    }
}
