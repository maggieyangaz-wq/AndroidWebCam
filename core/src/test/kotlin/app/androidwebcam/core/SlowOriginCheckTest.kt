package app.androidwebcam.core

import app.androidwebcam.core.server.Scrypt
import app.androidwebcam.core.server.SlowOriginCheck
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SlowOriginCheckTest {
    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(2 * it, 2 * it + 2).toInt(16).toByte() }

    private fun scrypt(password: String, salt: String, n: Int, r: Int, p: Int, length: Int): ByteArray =
        Scrypt.derive(password.toByteArray(), salt.toByteArray(), n, r, p, length)

    @Test
    fun scryptMatchesRfc7914() {
        // RFC 7914, section 12 (the first vector has an empty password, which HMAC keys do not allow).
        assertArrayEquals(
            hex(
                "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b373162" +
                    "2eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640",
            ),
            scrypt("password", "NaCl", 1024, 8, 16, 64),
        )
        assertArrayEquals(
            hex(
                "7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2" +
                    "d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887",
            ),
            scrypt("pleaseletmein", "SodiumChloride", 16384, 8, 1, 64),
        )
    }

    @Test
    fun recognizesOnlyThePageOfTheHash() {
        val cost = SlowOriginCheck.Cost(n = 16, r = 1, p = 1)
        val key = scrypt("https://dock.example", String(SlowOriginCheck.SALT), 16, 1, 1, 32)
        val check = SlowOriginCheck(key, cost = cost)
        assertTrue(check("https://dock.example"))
        assertTrue(check("https://dock.example")) // remembered
        assertFalse(check("https://dock.example:444"))
        assertFalse(check("https://evil.example"))
        assertFalse(check("http://dock.example"))
    }

    @Test
    fun newAddressesAreCheckedOnlyWithinTheBudget() {
        var now = 1_000_000L
        val key = scrypt("https://dock.example", String(SlowOriginCheck.SALT), 16, 1, 1, 32)
        val check = SlowOriginCheck(key, cost = SlowOriginCheck.Cost(n = 16, r = 1, p = 1), clockMs = { now })
        // A client sends made-up Referers: after the burst, new addresses are refused unchecked...
        repeat(SlowOriginCheck.BURST) { assertFalse(check("https://made-up-$it.example")) }
        assertFalse(check("https://dock.example"))
        // ...and checked again once the budget has refilled.
        now += SlowOriginCheck.REFILL_MS
        assertTrue(check("https://dock.example"))
        // Remembered answers and IP addresses (the phone itself, LAN devices) cost nothing.
        repeat(100) { assertFalse(check("https://192.168.1.23:8443")) }
        assertFalse(check("https://made-up-0.example"))
        assertTrue(check("https://dock.example"))
    }

    @Test
    fun theRealCheckIsSlowOnPurposeButFastEnoughForAPhone() {
        val cost = SlowOriginCheck.Cost()
        assertTrue("memory per guess", cost.memoryBytes >= 32L shl 20)
        val check = SlowOriginCheck(ByteArray(32), cost = cost)
        val start = System.nanoTime()
        assertFalse(check("https://dock.example"))
        val ms = (System.nanoTime() - start) / 1_000_000
        println("SlowOriginCheck: one new address took $ms ms on this machine")
        assertTrue("one check took $ms ms", ms < 5_000)
    }
}
