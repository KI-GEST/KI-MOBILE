package com.kimobile.app.net

import org.junit.Assert.assertEquals
import org.junit.Test

class FingerprintTrustManagerTest {
    @Test fun sha256OfKnownInput() {
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            sha256Hex("abc".toByteArray()),
        )
    }
}
