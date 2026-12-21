package app.androidwebcam.core

import app.androidwebcam.core.auth.AccessControl
import app.androidwebcam.core.server.WebCamServer
import app.androidwebcam.core.stream.StreamHub
import app.androidwebcam.core.tls.Der
import app.androidwebcam.core.tls.IdentityKeyManager
import app.androidwebcam.core.tls.LanCertificateAuthority
import app.androidwebcam.core.tls.SelfSignedCertificate
import app.androidwebcam.core.tls.ServerIdentity
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.time.Instant
import java.util.Base64
import javax.net.ssl.SSLSocket
import javax.xml.parsers.DocumentBuilderFactory

/**
 * The phone's LAN CA (installed once on an iPhone/iPad) and the viewer inside LinkDock: only
 * LinkDock may embed the page, and an embedded viewer logs in without cookies.
 */
class LinkDockEmbeddingTest {
    private val lan = InetAddress.getByName("192.168.1.20")

    private fun ecKeyPair(): KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    private class Ca(val keys: KeyPair, val certificate: X509Certificate) {
        val signer = SelfSignedCertificate.softwareSigner(keys.private)
    }

    private fun newCa(): Ca {
        val keys = ecKeyPair()
        return Ca(keys, LanCertificateAuthority.createCa(keys.public, SelfSignedCertificate.softwareSigner(keys.private)))
    }

    /**
     * Validates [leaf] against [ca] like a TLS client that trusts the CA, with OpenSSL (Java's PKIX
     * does not apply a trust anchor's name constraints). Returns OpenSSL's verdict.
     */
    private fun opensslAccepts(leaf: X509Certificate, ca: X509Certificate, ip: String? = null): Boolean {
        val dir = java.nio.file.Files.createTempDirectory("awc-ca").toFile()
        try {
            fun pem(c: X509Certificate) = "-----BEGIN CERTIFICATE-----\n" +
                Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(c.encoded) + "\n-----END CERTIFICATE-----\n"
            java.io.File(dir, "ca.pem").writeText(pem(ca))
            java.io.File(dir, "leaf.pem").writeText(pem(leaf))
            val command = mutableListOf("openssl", "verify", "-x509_strict", "-purpose", "sslserver", "-CAfile", "ca.pem")
            if (ip != null) command += listOf("-verify_ip", ip)
            command += "leaf.pem"
            val process = ProcessBuilder(command).directory(dir).redirectErrorStream(true).start()
            val output = process.inputStream.bufferedReader().readText()
            return process.waitFor() == 0 && output.contains("leaf.pem: OK")
        } finally {
            dir.deleteRecursively()
        }
    }

    /** GnuTLS (WebKitGTK uses it) checks the subject's common name against DNS name constraints. */
    private fun gnutlsAccepts(leaf: X509Certificate, ca: X509Certificate): Boolean {
        val dir = java.nio.file.Files.createTempDirectory("awc-gnutls").toFile()
        try {
            fun pem(c: X509Certificate) = "-----BEGIN CERTIFICATE-----\n" +
                Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(c.encoded) + "\n-----END CERTIFICATE-----\n"
            java.io.File(dir, "ca.pem").writeText(pem(ca))
            java.io.File(dir, "chain.pem").writeText(pem(leaf) + pem(ca))
            val process = ProcessBuilder("certtool", "--verify", "--load-ca-certificate", "ca.pem", "--infile", "chain.pem")
                .directory(dir).redirectErrorStream(true).start()
            val output = process.inputStream.bufferedReader().readText()
            return process.waitFor() == 0 && output.contains("Chain verification output: Verified")
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun serverCertificateHasEmptySubjectAndCriticalSan() {
        val ca = newCa()
        val leaf = LanCertificateAuthority.issueServerCertificate(ecKeyPair().public, ca.certificate, ca.signer, listOf(lan))
        assertEquals("", leaf.subjectX500Principal.name)
        assertTrue(leaf.criticalExtensionOIDs.contains("2.5.29.17"))
        assertTrue(LanCertificateAuthority.hasCurrentLayout(leaf))
        assumeTrue("GnuTLS certtool is needed for this check", runCatching { ProcessBuilder("certtool", "--version").start().waitFor() == 0 }.getOrDefault(false))
        assertTrue("GnuTLS must trust the chain", gnutlsAccepts(leaf, ca.certificate))
    }

    @Test
    fun caIsNameConstrainedToTheLan() {
        val ca = newCa()
        val cert = ca.certificate
        assertTrue(LanCertificateAuthority.isLanCa(cert))
        assertEquals(0, cert.basicConstraints) // CA, path length 0
        assertTrue(cert.criticalExtensionOIDs.containsAll(listOf("2.5.29.19", "2.5.29.15", "2.5.29.30")))
        assertTrue(cert.keyUsage[5] && cert.keyUsage[6] && !cert.keyUsage[0]) // keyCertSign, cRLSign only
        assertTrue(cert.subjectX500Principal.name.startsWith("CN=${LanCertificateAuthority.COMMON_NAME_PREFIX} "))
        cert.verify(cert.publicKey)

        val leafKeys = ecKeyPair()
        val leaf = LanCertificateAuthority.issueServerCertificate(
            leafKeys.public, cert, ca.signer, listOf(lan, InetAddress.getByName("8.8.8.8"), InetAddress.getByName("10.0.0.7")),
        )
        assertTrue(LanCertificateAuthority.issuedBy(leaf, cert))
        assertEquals(setOf("192.168.1.20", "10.0.0.7"), ServerIdentity.subjectAltIps(leaf)) // public address left out
        assertEquals(-1, leaf.basicConstraints)
        assertTrue(leaf.extendedKeyUsage.contains("1.3.6.1.5.5.7.3.1"))
        assertTrue(leaf.notAfter.toInstant().isBefore(Instant.now().plus(SelfSignedCertificate.VALIDITY)))
        assumeTrue("openssl is needed for this check", runCatching { ProcessBuilder("openssl", "version").start().waitFor() == 0 }.getOrDefault(false))
        assertTrue(opensslAccepts(leaf, cert, ip = "192.168.1.20"))
        assertTrue(opensslAccepts(leaf, cert, ip = "10.0.0.7"))
        assertFalse(opensslAccepts(leaf, cert, ip = "192.168.1.21"))

        // The constraints hold even for a certificate the CA itself signed: no public address, no DNS name.
        for (bad in listOf(
            Der.implicitPrimitive(7, InetAddress.getByName("8.8.8.8").address),
            Der.implicitPrimitive(2, "www.example.com".toByteArray()),
        )) {
            val forged = LanCertificateAuthority.issue(ecKeyPair().public, cert, ca.signer, listOf(bad), Instant.now(), SecureRandom())
            assertTrue(LanCertificateAuthority.issuedBy(forged, cert))
            assertFalse("name constraints must reject the certificate", opensslAccepts(forged, cert))
        }
        try {
            LanCertificateAuthority.issueServerCertificate(leafKeys.public, cert, ca.signer, listOf(InetAddress.getByName("8.8.8.8")))
            fail("a certificate without any LAN address must not be issued")
        } catch (expected: IllegalArgumentException) {
        }
        // Not issued by another phone's CA.
        assertFalse(LanCertificateAuthority.issuedBy(leaf, newCa().certificate))
    }

    @Test
    fun profileInstallsTheCaOnIphone() {
        val ca = newCa().certificate
        val profile = LanCertificateAuthority.mobileConfig(ca)
        assertArrayEquals("the same CA always gives the same profile", profile, LanCertificateAuthority.mobileConfig(ca))
        val doc = DocumentBuilderFactory.newInstance().apply { isValidating = false; setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false) }
            .newDocumentBuilder().parse(ByteArrayInputStream(profile))
        val text = String(profile, Charsets.UTF_8)
        assertEquals("plist", doc.documentElement.tagName)
        assertTrue(text.contains("<string>com.apple.security.root</string>") && text.contains("<string>Configuration</string>"))
        val data = doc.getElementsByTagName("data").item(0).textContent.trim()
        assertArrayEquals(ca.encoded, Base64.getDecoder().decode(data))
        val uuids = Regex("[0-9A-F]{8}-[0-9A-F]{4}-5[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}").findAll(text).map { it.value }.toList()
        assertEquals(2, uuids.distinct().size)
        assertTrue(text.contains(ca.subjectX500Principal.name.substringAfter("CN=")))
    }

    // ------------------------------------------------------------------ server

    private val access = AccessControl()
    private val hub = StreamHub(object : StreamHub.Listener {})
    private var server: WebCamServer? = null
    private lateinit var identity: ServerIdentity
    private lateinit var host: String

    private fun start(withCa: Boolean) {
        identity = if (withCa) {
            val ca = newCa()
            val keys = ecKeyPair()
            val leaf = LanCertificateAuthority.issueServerCertificate(keys.public, ca.certificate, ca.signer, listOf(lan))
            ServerIdentity(keys.private, leaf, hardwareBacked = false, issuer = ca.certificate)
        } else {
            TestSupport.softwareIdentity()
        }
        server = WebCamServer(
            WebCamServer.Options(port = 0, appVersion = "test", embedder = { it == DOCK }),
            IdentityKeyManager(identity),
            access,
            hub,
            { _, _ -> true },
        ).also { it.start() }
        host = "127.0.0.1:${server!!.port}"
    }

    @After
    fun stop() {
        server?.stop()
    }

    private fun connect(): TestSupport.Client {
        val socket = TestSupport.clientContext(identity).socketFactory.createSocket() as SSLSocket
        socket.connect(InetSocketAddress("127.0.0.1", server!!.port), 5000)
        socket.soTimeout = 5000
        socket.startHandshake()
        return TestSupport.Client(socket)
    }

    private val sameOrigin get() = mapOf("Origin" to "https://$host", "Content-Type" to "application/json", "Sec-Fetch-Site" to "same-origin")

    private fun embeddedLogin(c: TestSupport.Client): String {
        val r = c.request("POST", "/api/login", host, sameOrigin + ("X-AWC-Embedded" to "1"), "{\"code\":\"${access.displayCode}\"}")
        assertEquals(200, r.status)
        assertNull("no cookie for an embedded viewer", r.header("set-cookie"))
        return Regex("\"session\":\"([A-Za-z0-9_-]+)\"").find(r.text)!!.groupValues[1]
    }

    @Test
    fun presentsTheCaAndOffersItsProfile() {
        start(withCa = true)
        connect().use { c ->
            val chain = c.socket.session.peerCertificates
            assertEquals(2, chain.size)
            assertEquals(identity.issuer, chain[1])
            val r = c.request("GET", "/ca.mobileconfig", host)
            assertEquals(200, r.status)
            assertEquals("application/x-apple-aspen-config", r.header("content-type"))
            assertArrayEquals(LanCertificateAuthority.mobileConfig(identity.issuer!!), r.body)
        }
        assertNotNull(identity.caFingerprintSha256)
        assertTrue(identity.caName!!.startsWith(LanCertificateAuthority.COMMON_NAME_PREFIX))
    }

    @Test
    fun profileSaysWhereToTurnOnFullTrust() {
        // An iPhone only shows Install and the passcode; full trust is turned on separately (1.8.2).
        val ca = newCa()
        val xml = String(LanCertificateAuthority.mobileConfig(ca.certificate), Charsets.UTF_8)
        val name = ca.certificate.subjectX500Principal.name.substringAfter("CN=").substringBefore(',')
        assertEquals(2, Regex("Settings › General › About › Certificate Trust Settings").findAll(xml).count())
        assertEquals(2, Regex("设置 › 通用 › 关于本机 › 证书信任设置").findAll(xml).count())
        assertTrue(xml.contains("打开「$name」"))
        assertTrue(xml.contains("switch on “$name”"))
    }

    @Test
    fun noProfileWhileSelfSigned() {
        start(withCa = false)
        connect().use { c ->
            assertEquals(1, c.socket.session.peerCertificates.size)
            assertEquals(404, c.request("GET", "/ca.mobileconfig", host).status)
        }
    }

    @Test
    fun onlyLinkDockMayEmbedTheViewer() {
        start(withCa = true)
        connect().use { c ->
            val embedded = c.request("GET", "/", host, mapOf("Referer" to "$DOCK/", "Sec-Fetch-Dest" to "iframe"))
            assertTrue(embedded.header("content-security-policy")!!.endsWith("frame-ancestors $DOCK"))
            assertNull(embedded.header("x-frame-options"))
            for (referer in listOf("https://evil.example/", "http://linkdock.example/", "https://linkdock.example.evil/", "nonsense")) {
                val other = c.request("GET", "/", host, mapOf("Referer" to referer))
                assertTrue(referer, other.header("content-security-policy")!!.endsWith("frame-ancestors 'none'"))
            }
            assertTrue(c.request("GET", "/", host).header("content-security-policy")!!.endsWith("frame-ancestors 'none'"))
        }
        // The real check compares a slow hash (SlowOriginCheckTest); unknown sites are never allowed.
        assertFalse(WebCamServer.isLinkDock("https://evil.example"))
        assertFalse(WebCamServer.isLinkDock(DOCK))
    }

    @Test
    fun embeddedViewerLogsInWithoutCookies() {
        start(withCa = true)
        val token = connect().use { embeddedLogin(it) }
        connect().use { c ->
            assertEquals(200, c.request("GET", "/api/status", host, mapOf("X-AWC-Session" to token)).status)
            assertEquals(401, c.request("GET", "/api/status", host, mapOf("X-AWC-Session" to token.reversed())).status)
            assertEquals(401, c.request("GET", "/api/status", host).status)
        }
        // WebSocket: the token is offered as a subprotocol, the server picks "awc".
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Sec-WebSocket-Protocol: awc, awc-session.$token\r\nOrigin: https://$host\r\n\r\n",
            )
            val upgrade = c.readResponse(readBody = false)
            assertEquals(101, upgrade.status)
            assertEquals("awc", upgrade.header("sec-websocket-protocol"))
        }
        connect().use { c ->
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Sec-WebSocket-Protocol: awc-session.${token.reversed()}, awc\r\nOrigin: https://$host\r\n\r\n",
            )
            assertEquals(401, c.readResponse().status)
        }
        connect().use { c ->
            // A token from another site's page must still come from this origin.
            c.send(
                "GET /ws HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                    "Sec-WebSocket-Protocol: awc, awc-session.$token\r\nOrigin: $DOCK\r\n\r\n",
            )
            assertEquals(403, c.readResponse().status)
        }
        // MJPEG (an <img>): the token is in the query string.
        connect().use { c ->
            c.send("GET /mjpeg?t=1&session=$token HTTP/1.1\r\nHost: $host\r\nSec-Fetch-Site: same-origin\r\n\r\n")
            assertEquals(200, c.readResponse(readBody = false).status)
        }
        connect().use { c ->
            c.send("GET /mjpeg?t=1&session=${token.reversed()} HTTP/1.1\r\nHost: $host\r\n\r\n")
            assertEquals(401, c.readResponse().status)
        }
        // Logging out ends the token.
        connect().use { c ->
            assertEquals(204, c.request("POST", "/api/logout", host, sameOrigin + ("X-AWC-Session" to token)).status)
            assertEquals(401, c.request("GET", "/api/status", host, mapOf("X-AWC-Session" to token)).status)
        }
    }

    @Test
    fun pairingFromLinkDockReturnsTheToken() {
        start(withCa = true)
        val pair = access.issuePairingToken()
        connect().use { c ->
            val r = c.request("POST", "/api/pair", host, sameOrigin + ("X-AWC-Embedded" to "1"), "{\"token\":\"$pair\"}")
            assertEquals(200, r.status)
            assertNull(r.header("set-cookie"))
            val token = Regex("\"session\":\"([A-Za-z0-9_-]+)\"").find(r.text)!!.groupValues[1]
            assertEquals(200, c.request("GET", "/api/status", host, mapOf("X-AWC-Session" to token)).status)
        }
        // Without the header the normal cookie login is unchanged.
        connect().use { c ->
            val r = c.request("POST", "/api/login", host, sameOrigin, "{\"code\":\"${access.displayCode}\"}")
            assertEquals(204, r.status)
            assertTrue(r.header("set-cookie")!!.contains("SameSite=Strict"))
        }
    }

    private companion object {
        const val DOCK = "https://linkdock.example"
    }
}
