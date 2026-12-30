package com.kimobile.app.pairing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingOfferTest {
    private val fp = "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12"
    private val uri = "kimobile://pair?v=1&host=192.168.1.20&port=8765&code=123456&exp=1000&fp=$fp"

    @Test fun parsesValidUri() {
        val offer = PairingOffer.fromUri(uri)
        assertEquals("192.168.1.20", offer.host)
        assertEquals(8765, offer.port)
        assertEquals("123456", offer.code)
    }

    @Test fun rejectsOtherScheme() {
        assertThrows(PairingException::class.java) { PairingOffer.fromUri("https://x?v=1") }
    }

    @Test fun rejectsUnsupportedVersion() {
        val e = assertThrows(PairingException::class.java) { PairingOffer.fromUri(uri.replace("v=1", "v=2")) }
        assertTrue(e.message!!.contains("version"))
    }

    @Test fun rejectsBadCode() {
        assertThrows(PairingException::class.java) { PairingOffer.fromUri(uri.replace("123456", "12a456")) }
    }

    @Test fun checkCodeRefusesExpiredAndWrongCodes() {
        val offer = PairingOffer.fromUri(uri)
        assertTrue(offer.checkCode("123456", 999))
        assertFalse(offer.checkCode("123456", 1000))
        assertFalse(offer.checkCode("123457", 0))
    }
}
