package app.androidwebcam.core.tls

import app.androidwebcam.core.server.NetworkAddresses
import java.io.ByteArrayInputStream
import java.math.BigInteger
import java.net.Inet4Address
import java.net.InetAddress
import java.security.MessageDigest
import java.security.PublicKey
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.time.Duration
import java.time.Instant
import java.util.Base64

/**
 * This phone's own certificate authority (LAN CA). It exists for devices that must trust the
 * phone without any warning: on iPhone/iPad, LinkDock shows the viewer page inside its own page,
 * and Safari never offers "continue anyway" for an embedded page. The user installs the CA
 * certificate once on such a device (configuration profile, [mobileConfig]); the server
 * certificates it issues later for new LAN addresses or renewals are then trusted too.
 *
 * Critical name constraints limit the CA to the private IPv4 ranges the server accepts
 * ([NetworkAddresses.isLanIpv4]) and to no DNS name at all, so even someone holding its key could
 * not impersonate any website. The key lives in the Android Keystore like the TLS key.
 */
object LanCertificateAuthority {
    const val COMMON_NAME_PREFIX = "Android WebCam LAN CA"
    val CA_VALIDITY: Duration = Duration.ofDays(3650)

    /** An empty distinguished name (an empty SEQUENCE). */
    private val EMPTY_NAME: ByteArray = Der.sequence()

    /** iPAddress subtrees (address, mask): the same ranges as [NetworkAddresses.isLanIpv4]. */
    private val PERMITTED_IPV4 = listOf(
        byteArrayOf(10, 0, 0, 0) to byteArrayOf(-1, 0, 0, 0),
        byteArrayOf(-84, 16, 0, 0) to byteArrayOf(-1, -16, 0, 0), // 172.16.0.0/12
        byteArrayOf(-64, -88, 0, 0) to byteArrayOf(-1, -1, 0, 0), // 192.168.0.0/16
        byteArrayOf(-87, -2, 0, 0) to byteArrayOf(-1, -1, 0, 0), // 169.254.0.0/16
    )

    /** DNS names must end in ".invalid" (RFC 2606), which matches no real host: no DNS name is allowed. */
    private const val PERMITTED_DNS = "invalid"

    private const val OID_ECDSA_SHA256 = "1.2.840.10045.4.3.2"
    private const val OID_COMMON_NAME = "2.5.4.3"
    private const val OID_SUBJECT_KEY_ID = "2.5.29.14"
    private const val OID_KEY_USAGE = "2.5.29.15"
    private const val OID_SUBJECT_ALT_NAME = "2.5.29.17"
    private const val OID_BASIC_CONSTRAINTS = "2.5.29.19"
    private const val OID_NAME_CONSTRAINTS = "2.5.29.30"
    private const val OID_AUTHORITY_KEY_ID = "2.5.29.35"
    private const val OID_EXT_KEY_USAGE = "2.5.29.37"
    private const val OID_SERVER_AUTH = "1.3.6.1.5.5.7.3.1"

    /** Key identifier: the first 20 bytes of SHA-256 over the SubjectPublicKeyInfo (RFC 7093, method 1). */
    fun keyIdentifier(publicKey: PublicKey): ByteArray =
        MessageDigest.getInstance("SHA-256").digest(publicKey.encoded).copyOf(20)

    /** True if [ca] is a LAN CA built by [createCa] (its own issuer, CA, name-constrained). */
    fun isLanCa(ca: X509Certificate): Boolean =
        ca.basicConstraints >= 0 && ca.subjectX500Principal == ca.issuerX500Principal &&
            ca.subjectX500Principal.name.contains(COMMON_NAME_PREFIX) && ca.getExtensionValue(OID_NAME_CONSTRAINTS) != null

    /**
     * True if a server certificate this CA issued has today's layout (empty subject). Certificates
     * issued by 1.8.0 carry "CN=Android WebCam" and are issued again.
     */
    fun hasCurrentLayout(certificate: X509Certificate): Boolean = certificate.subjectX500Principal.encoded.contentEquals(EMPTY_NAME)

    /** True if [certificate] was issued by [ca] (signature checked). */
    fun issuedBy(certificate: X509Certificate, ca: X509Certificate): Boolean = try {
        certificate.issuerX500Principal == ca.subjectX500Principal && run {
            certificate.verify(ca.publicKey)
            true
        }
    } catch (e: Exception) {
        false
    }

    /** The self-signed CA certificate for [publicKey]; [signer] signs with the matching private key. */
    fun createCa(
        publicKey: PublicKey,
        signer: SelfSignedCertificate.Signer,
        now: Instant = Instant.now(),
        random: SecureRandom = SecureRandom(),
    ): X509Certificate {
        require(publicKey.algorithm == "EC") { "Only EC keys are supported" }
        val keyId = keyIdentifier(publicKey)
        // A short id in the name tells several phones apart in the iPhone's certificate list.
        val name = name("$COMMON_NAME_PREFIX " + hex(keyId.copyOf(3)))
        val notBefore = now.minus(Duration.ofHours(1))
        val subtrees = PERMITTED_IPV4.map { (address, mask) -> Der.sequence(Der.implicitPrimitive(7, address + mask)) } +
            Der.sequence(Der.implicitPrimitive(2, PERMITTED_DNS.toByteArray(Charsets.US_ASCII)))
        val extensions = listOf(
            // CA, may only sign end-entity certificates (pathLenConstraint 0).
            extension(OID_BASIC_CONSTRAINTS, critical = true, value = Der.sequence(Der.boolean(true), Der.integer(0))),
            // keyCertSign + cRLSign: bits 5 and 6, one unused bit.
            extension(OID_KEY_USAGE, critical = true, value = Der.bitString(byteArrayOf(0x06), unusedBits = 1)),
            extension(OID_SUBJECT_KEY_ID, critical = false, value = Der.octetString(keyId)),
            extension(OID_NAME_CONSTRAINTS, critical = true, value = Der.sequence(Der.explicit(0, concat(subtrees)))),
        )
        return build(publicKey, issuer = name, subject = name, notBefore, notBefore.plus(CA_VALIDITY), extensions, signer, publicKey, random)
    }

    /**
     * A server certificate for [publicKey] issued by [ca], for the private IPv4 [ipAddresses] (any
     * other address is left out: the CA may not vouch for it). Same rules as [SelfSignedCertificate]
     * (SAN, serverAuth, below 398 days), never valid longer than the CA.
     */
    fun issueServerCertificate(
        publicKey: PublicKey,
        ca: X509Certificate,
        caSigner: SelfSignedCertificate.Signer,
        ipAddresses: List<InetAddress>,
        now: Instant = Instant.now(),
        random: SecureRandom = SecureRandom(),
    ): X509Certificate {
        val lan = ipAddresses.filterIsInstance<Inet4Address>().filter(NetworkAddresses::isLanIpv4).distinct()
        require(lan.isNotEmpty()) { "no LAN address" }
        return issue(publicKey, ca, caSigner, lan.map { Der.implicitPrimitive(7, it.address) }, now, random)
    }

    /** Issues a server certificate with these SAN entries (GeneralName DER), unchecked (tests use it directly). */
    internal fun issue(
        publicKey: PublicKey,
        ca: X509Certificate,
        caSigner: SelfSignedCertificate.Signer,
        altNames: List<ByteArray>,
        now: Instant,
        random: SecureRandom,
    ): X509Certificate {
        require(publicKey.algorithm == "EC") { "Only EC keys are supported" }
        val notBefore = now.minus(Duration.ofHours(1))
        val notAfter = minOf(notBefore.plus(SelfSignedCertificate.VALIDITY), ca.notAfter.toInstant())
        val extensions = listOf(
            extension(OID_BASIC_CONSTRAINTS, critical = true, value = Der.sequence()),
            // digitalSignature only: bit 0 set, 7 unused bits.
            extension(OID_KEY_USAGE, critical = true, value = Der.bitString(byteArrayOf(0x80.toByte()), unusedBits = 7)),
            extension(OID_EXT_KEY_USAGE, critical = false, value = Der.sequence(Der.oid(OID_SERVER_AUTH))),
            // Critical: the subject is empty (RFC 5280 4.2.1.6).
            extension(OID_SUBJECT_ALT_NAME, critical = true, value = Der.sequence(*altNames.toTypedArray())),
            extension(OID_SUBJECT_KEY_ID, critical = false, value = Der.octetString(keyIdentifier(publicKey))),
            extension(OID_AUTHORITY_KEY_ID, critical = false, value = Der.sequence(Der.implicitPrimitive(0, keyIdentifier(ca.publicKey)))),
        )
        val issuer = ca.subjectX500Principal.encoded
        // Empty subject (1.8.1): with "CN=Android WebCam" some verifiers (GnuTLS, Firefox's NSS) check the common
        // name against the CA's DNS name constraint (only ".invalid"), find it outside and reject the whole chain.
        return build(publicKey, issuer, EMPTY_NAME, notBefore, notAfter, extensions, caSigner, ca.publicKey, random)
    }

    /**
     * An Apple configuration profile that installs [ca] as a trusted root on iPhone/iPad
     * (com.apple.security.root). Identifiers come from the certificate, so downloading it again
     * replaces the installed profile instead of adding a second one.
     */
    fun mobileConfig(ca: X509Certificate): ByteArray {
        val der = ca.encoded
        val id = hex(keyIdentifier(ca.publicKey).copyOf(8))
        val name = ca.subjectX500Principal.name.substringAfter("CN=").substringBefore(',')
        // Installing a profile on an iPhone only asks for Install and the passcode; full trust is a separate switch
        // (1.8.2), so the install screen's description says where it is.
        val description = "Lets this iPhone or iPad open Android WebCam inside LinkDock without a certificate warning. " +
            "After installing, turn on full trust: Settings › General › About › Certificate Trust Settings (at the bottom), " +
            "switch on “$name”, then tap Continue. " +
            "Only valid for private network addresses (192.168.x.x, 10.x.x.x, 172.16-31.x.x); it cannot vouch for any website. " +
            "让这台 iPhone/iPad 能在 LinkDock 里直接打开 Android WebCam。" +
            "装好后还要打开完全信任：设置 › 通用 › 关于本机 › 证书信任设置（在最下面），打开「$name」，在弹窗里点「继续」。" +
            "只对局域网地址有效，不能用于任何网站。"
        val xml = """
            |<?xml version="1.0" encoding="UTF-8"?>
            |<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
            |<plist version="1.0">
            |<dict>
            |  <key>PayloadContent</key>
            |  <array>
            |    <dict>
            |      <key>PayloadCertificateFileName</key>
            |      <string>AndroidWebCam-LAN-CA.cer</string>
            |      <key>PayloadContent</key>
            |      <data>${Base64.getEncoder().encodeToString(der)}</data>
            |      <key>PayloadDescription</key>
            |      <string>${escape(description)}</string>
            |      <key>PayloadDisplayName</key>
            |      <string>${escape(name)}</string>
            |      <key>PayloadIdentifier</key>
            |      <string>app.androidwebcam.lan-ca.$id.certificate</string>
            |      <key>PayloadType</key>
            |      <string>com.apple.security.root</string>
            |      <key>PayloadUUID</key>
            |      <string>${uuid(der, "certificate")}</string>
            |      <key>PayloadVersion</key>
            |      <integer>1</integer>
            |    </dict>
            |  </array>
            |  <key>PayloadDescription</key>
            |  <string>${escape(description)}</string>
            |  <key>PayloadDisplayName</key>
            |  <string>${escape(name)}</string>
            |  <key>PayloadIdentifier</key>
            |  <string>app.androidwebcam.lan-ca.$id</string>
            |  <key>PayloadOrganization</key>
            |  <string>Android WebCam</string>
            |  <key>PayloadRemovalDisallowed</key>
            |  <false/>
            |  <key>PayloadType</key>
            |  <string>Configuration</string>
            |  <key>PayloadUUID</key>
            |  <string>${uuid(der, "profile")}</string>
            |  <key>PayloadVersion</key>
            |  <integer>1</integer>
            |</dict>
            |</plist>
            |""".trimMargin()
        return xml.toByteArray(Charsets.UTF_8)
    }

    private fun build(
        publicKey: PublicKey,
        issuer: ByteArray,
        subject: ByteArray,
        notBefore: Instant,
        notAfter: Instant,
        extensions: List<ByteArray>,
        signer: SelfSignedCertificate.Signer,
        verifyWith: PublicKey,
        random: SecureRandom,
    ): X509Certificate {
        val serialBytes = ByteArray(16).also(random::nextBytes)
        val serial = BigInteger(1, serialBytes).setBit(120) // positive, non-zero, fixed size
        val algorithm = Der.sequence(Der.oid(OID_ECDSA_SHA256))
        val tbs = Der.sequence(
            Der.explicit(0, Der.integer(2)), // v3
            Der.integer(serial),
            algorithm,
            issuer,
            Der.sequence(Der.time(notBefore), Der.time(notAfter)),
            subject,
            publicKey.encoded, // SubjectPublicKeyInfo
            Der.explicit(3, Der.sequence(*extensions.toTypedArray())),
        )
        val certificate = Der.sequence(tbs, algorithm, Der.bitString(signer.sign(tbs)))
        val parsed = CertificateFactory.getInstance("X.509")
            .generateCertificate(ByteArrayInputStream(certificate)) as X509Certificate
        parsed.verify(verifyWith) // never hand out a certificate that does not verify
        return parsed
    }

    private fun name(commonName: String): ByteArray =
        Der.sequence(Der.set(Der.sequence(Der.oid(OID_COMMON_NAME), Der.utf8String(commonName))))

    private fun extension(oid: String, critical: Boolean, value: ByteArray): ByteArray =
        if (critical) {
            Der.sequence(Der.oid(oid), Der.boolean(true), Der.octetString(value))
        } else {
            Der.sequence(Der.oid(oid), Der.octetString(value))
        }

    private fun concat(parts: List<ByteArray>): ByteArray = parts.fold(ByteArray(0)) { acc, p -> acc + p }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { String.format("%02X", it) }

    /** A stable UUID (version 5 layout) from the certificate, so the same CA always gives the same profile. */
    private fun uuid(der: ByteArray, purpose: String): String {
        val h = MessageDigest.getInstance("SHA-256").digest(der + purpose.toByteArray(Charsets.US_ASCII)).copyOf(16)
        h[6] = ((h[6].toInt() and 0x0F) or 0x50).toByte()
        h[8] = ((h[8].toInt() and 0x3F) or 0x80).toByte()
        val s = hex(h)
        return "${s.substring(0, 8)}-${s.substring(8, 12)}-${s.substring(12, 16)}-${s.substring(16, 20)}-${s.substring(20)}"
    }

    private fun escape(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
