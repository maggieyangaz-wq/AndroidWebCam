package app.androidwebcam.core.server

import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Tells whether a web address (origin, scheme://host[:port]) is one particular page without this
 * public code naming it: only [key] is written down, the scrypt hash of the address.
 *
 * The scrypt cost is chosen so that each guess takes a phone well under a second once, but needs
 * [Cost.memoryBytes] of memory and many times that work for anyone who tries lists of candidate
 * addresses against [key]: guessing offline is about as slow as asking each candidate on the
 * internet. (A plain SHA-256, as 1.8.0 to 1.10.1 used, can be tried billions of times a second.)
 *
 * Answers are remembered for [CACHE_SIZE] addresses. An address not seen before costs one token of
 * a small budget ([BURST] tokens, one more every [REFILL_MS] ms): a client in the network that sends
 * made-up Referer headers cannot keep the phone busy. While the budget is spent, an unknown address
 * is refused for now and checked on a later request. Addresses whose host is an IPv4 literal (the
 * phone's own address, other LAN devices) are never the page and cost nothing.
 */
class SlowOriginCheck(
    private val key: ByteArray,
    private val salt: ByteArray = SALT,
    private val cost: Cost = Cost(),
    private val clockMs: () -> Long = System::currentTimeMillis,
) : (String) -> Boolean {

    /** scrypt parameters: [n] (a power of two), block size [r] and parallelization [p]. */
    data class Cost(val n: Int = 1 shl 15, val r: Int = 8, val p: Int = 4) {
        val memoryBytes: Long get() = 128L * r * n
    }

    private val known = object : LinkedHashMap<String, Boolean>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?) = size > CACHE_SIZE
    }
    private var tokens = BURST.toDouble()
    private var refilledAt = clockMs()

    @Synchronized
    override fun invoke(origin: String): Boolean {
        if (IP_LITERAL.matches(origin)) return false
        known[origin]?.let { return it }
        val now = clockMs()
        tokens = minOf(BURST.toDouble(), tokens + (now - refilledAt).coerceAtLeast(0) / REFILL_MS.toDouble())
        refilledAt = now
        if (tokens < 1) return false
        tokens -= 1
        val hash = Scrypt.derive(origin.toByteArray(Charsets.UTF_8), salt, cost.n, cost.r, cost.p, key.size)
        return MessageDigest.isEqual(hash, key).also { known[origin] = it }
    }

    companion object {
        /** Fixed and public: it only keeps hashes made for other purposes from matching. */
        val SALT = "Android WebCam: the page that may embed the viewer".toByteArray(Charsets.UTF_8)
        const val CACHE_SIZE = 32
        const val BURST = 4
        const val REFILL_MS = 15_000L
        private val IP_LITERAL = Regex("^[a-z]+://[0-9.]+(:[0-9]+)?$")
    }
}

/** scrypt (RFC 7914) with HMAC-SHA256, on 32-bit little-endian words. */
internal object Scrypt {
    fun derive(password: ByteArray, salt: ByteArray, n: Int, r: Int, p: Int, length: Int): ByteArray {
        require(n > 1 && n and (n - 1) == 0) { "n must be a power of two above 1" }
        require(r > 0 && p > 0 && length > 0)
        val words = 32 * r
        val b = toWords(pbkdf2(password, salt, p * 4 * words))
        val v = IntArray(words * n)
        val x = IntArray(words)
        val y = IntArray(words)
        val t = IntArray(16)
        for (i in 0 until p) roMix(b, i * words, r, n, v, x, y, t)
        return pbkdf2(password, toBytes(b), length)
    }

    private fun roMix(b: IntArray, offset: Int, r: Int, n: Int, v: IntArray, x0: IntArray, y0: IntArray, t: IntArray) {
        val words = 32 * r
        var x = x0
        var y = y0
        System.arraycopy(b, offset, x, 0, words)
        for (i in 0 until n) {
            System.arraycopy(x, 0, v, i * words, words)
            blockMix(x, y, r, t)
            val s = x; x = y; y = s
        }
        val last = (2 * r - 1) * 16
        for (i in 0 until n) {
            val j = (x[last] and (n - 1)) * words
            for (k in 0 until words) x[k] = x[k] xor v[j + k]
            blockMix(x, y, r, t)
            val s = x; x = y; y = s
        }
        System.arraycopy(x, 0, b, offset, words)
    }

    /** [out] = BlockMix(in): even output blocks first, then the odd ones. */
    private fun blockMix(input: IntArray, out: IntArray, r: Int, t: IntArray) {
        System.arraycopy(input, (2 * r - 1) * 16, t, 0, 16)
        for (i in 0 until 2 * r) {
            for (k in 0 until 16) t[k] = t[k] xor input[i * 16 + k]
            salsa8(t)
            System.arraycopy(t, 0, out, ((i shr 1) + (i and 1) * r) * 16, 16)
        }
    }

    private fun salsa8(b: IntArray) {
        var x0 = b[0]; var x1 = b[1]; var x2 = b[2]; var x3 = b[3]
        var x4 = b[4]; var x5 = b[5]; var x6 = b[6]; var x7 = b[7]
        var x8 = b[8]; var x9 = b[9]; var x10 = b[10]; var x11 = b[11]
        var x12 = b[12]; var x13 = b[13]; var x14 = b[14]; var x15 = b[15]
        repeat(4) {
            x4 = x4 xor (x0 + x12).rotateLeft(7); x8 = x8 xor (x4 + x0).rotateLeft(9)
            x12 = x12 xor (x8 + x4).rotateLeft(13); x0 = x0 xor (x12 + x8).rotateLeft(18)
            x9 = x9 xor (x5 + x1).rotateLeft(7); x13 = x13 xor (x9 + x5).rotateLeft(9)
            x1 = x1 xor (x13 + x9).rotateLeft(13); x5 = x5 xor (x1 + x13).rotateLeft(18)
            x14 = x14 xor (x10 + x6).rotateLeft(7); x2 = x2 xor (x14 + x10).rotateLeft(9)
            x6 = x6 xor (x2 + x14).rotateLeft(13); x10 = x10 xor (x6 + x2).rotateLeft(18)
            x3 = x3 xor (x15 + x11).rotateLeft(7); x7 = x7 xor (x3 + x15).rotateLeft(9)
            x11 = x11 xor (x7 + x3).rotateLeft(13); x15 = x15 xor (x11 + x7).rotateLeft(18)
            x1 = x1 xor (x0 + x3).rotateLeft(7); x2 = x2 xor (x1 + x0).rotateLeft(9)
            x3 = x3 xor (x2 + x1).rotateLeft(13); x0 = x0 xor (x3 + x2).rotateLeft(18)
            x6 = x6 xor (x5 + x4).rotateLeft(7); x7 = x7 xor (x6 + x5).rotateLeft(9)
            x4 = x4 xor (x7 + x6).rotateLeft(13); x5 = x5 xor (x4 + x7).rotateLeft(18)
            x11 = x11 xor (x10 + x9).rotateLeft(7); x8 = x8 xor (x11 + x10).rotateLeft(9)
            x9 = x9 xor (x8 + x11).rotateLeft(13); x10 = x10 xor (x9 + x8).rotateLeft(18)
            x12 = x12 xor (x15 + x14).rotateLeft(7); x13 = x13 xor (x12 + x15).rotateLeft(9)
            x14 = x14 xor (x13 + x12).rotateLeft(13); x15 = x15 xor (x14 + x13).rotateLeft(18)
        }
        b[0] += x0; b[1] += x1; b[2] += x2; b[3] += x3
        b[4] += x4; b[5] += x5; b[6] += x6; b[7] += x7
        b[8] += x8; b[9] += x9; b[10] += x10; b[11] += x11
        b[12] += x12; b[13] += x13; b[14] += x14; b[15] += x15
    }

    /** PBKDF2-HMAC-SHA256 with one iteration, as scrypt uses it. */
    private fun pbkdf2(password: ByteArray, salt: ByteArray, length: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(password, "HmacSHA256")) }
        val out = ByteArray(length)
        var block = 1
        var done = 0
        while (done < length) {
            mac.update(salt)
            mac.update(byteArrayOf((block ushr 24).toByte(), (block ushr 16).toByte(), (block ushr 8).toByte(), block.toByte()))
            val u = mac.doFinal()
            val count = minOf(u.size, length - done)
            System.arraycopy(u, 0, out, done, count)
            done += count
            block++
        }
        return out
    }

    private fun toWords(bytes: ByteArray) = IntArray(bytes.size / 4) { i ->
        (bytes[4 * i].toInt() and 0xff) or ((bytes[4 * i + 1].toInt() and 0xff) shl 8) or
            ((bytes[4 * i + 2].toInt() and 0xff) shl 16) or ((bytes[4 * i + 3].toInt() and 0xff) shl 24)
    }

    private fun toBytes(words: IntArray) = ByteArray(words.size * 4) { i -> (words[i shr 2] ushr (8 * (i and 3))).toByte() }
}
