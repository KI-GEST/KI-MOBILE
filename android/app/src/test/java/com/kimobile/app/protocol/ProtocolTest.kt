package com.kimobile.app.protocol

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test fun statusIsEncodedFlat() {
        val raw = encode(
            Message.Status(
                battery_percent = 78,
                storage_used_gb = 42f,
                storage_total_gb = 128f,
                wifi_connected = true,
                bluetooth_enabled = true,
            ),
        )
        assertTrue(raw, raw.contains("\"type\":\"status\""))
        assertTrue(raw, raw.contains("\"battery_percent\":78"))
        assertTrue(raw, !raw.contains("\"status\":{"))
    }

    @Test fun pairResultIsDecoded() {
        assertEquals(Message.PairResult(true), decode("{\"type\":\"pair_result\",\"accepted\":true}"))
    }

    @Test fun helloIsDecodedWithUnknownFieldsIgnored() {
        val msg = decode("{\"type\":\"hello\",\"device_name\":\"KI-MOBILE PC\",\"protocol_version\":1,\"extra\":true}")
        assertEquals(Message.Hello("KI-MOBILE PC", 1), msg)
    }

    @Test fun resumeIsEncoded() {
        assertTrue(encode(Message.Resume("abc")).contains("\"type\":\"resume\""))
    }

    @Test fun pairResultCarriesToken() {
        assertEquals(Message.PairResult(true, "t"), decode("{\"type\":\"pair_result\",\"accepted\":true,\"token\":\"t\"}"))
    }

    @Test fun notificationRoundTrip() {
        val msg = Message.Notification("SMS", "+33 6", "Code : 482910", 42L)
        assertEquals(msg, decode(encode(msg)))
    }

    @Test fun filterIsDecoded() {
        assertEquals(
            Message.NotificationFilter(listOf("com.android.mms")),
            decode("{\"type\":\"notification_filter\",\"allowed_packages\":[\"com.android.mms\"]}"),
        )
    }

    @Test fun appSourceUsesPackageField() {
        val raw = encode(Message.AppSource("com.whatsapp", "WhatsApp"))
        assertTrue(raw, raw.contains("\"package\":\"com.whatsapp\""))
    }

    @Test fun smsSyncAndHistoryAreDecoded() {
        assertEquals(Message.SmsSync(true), decode("{\"type\":\"sms_sync\",\"enabled\":true}"))
        val raw = "{\"type\":\"sms_history\",\"messages\":[{\"id\":2,\"thread_id\":1,\"address\":\"+336\"," +
            "\"body\":\"Salut\",\"timestamp_ms\":42,\"outgoing\":false}]}"
        val msg = decode(raw)
        assertTrue(msg is Message.SmsHistory)
        assertEquals(1, (msg as Message.SmsHistory).messages.size)
        assertEquals("+336", msg.messages[0].address)
    }

    @Test fun smsMessageSendAndResultRoundTrip() {
        val sms = Message.SmsMessage(7, 2, "+336", "OK", 42L, true)
        assertEquals(sms, decode(encode(sms)))
        assertEquals(Message.SmsSend(9, "+336", "Bonjour"), decode(encode(Message.SmsSend(9, "+336", "Bonjour"))))
        assertEquals(Message.SmsResult(9, true), decode("{\"type\":\"sms_result\",\"id\":9,\"ok\":true}"))
    }

    @Test fun fileTransferMessagesRoundTrip() {
        val offer = Message.FileOffer(42, "rapport.pdf", 1024L, "application/pdf", "ab".repeat(32))
        assertEquals(offer, decode(encode(offer)))
        assertEquals(Message.FileAccept(42, true), decode(encode(Message.FileAccept(42, true))))
        assertEquals(Message.FileChunk(42, 0, "SGVsbG8="), decode(encode(Message.FileChunk(42, 0, "SGVsbG8="))))
        assertEquals(Message.FileResult(42, false, "empreinte"), decode(encode(Message.FileResult(42, false, "empreinte"))))
        assertEquals(Message.FileCancel(42, "annulé"), decode(encode(Message.FileCancel(42, "annulé"))))
    }

    @Test fun sanitizeFileNameRemovesPathsAndUnsafeChars() {
        assertEquals("rapport_final_.pdf", sanitizeFileName("C:\\Users\\bob\\..\\rapport:final?.pdf"))
        assertEquals("passwd", sanitizeFileName("/etc/passwd"))
        assertEquals("fichier", sanitizeFileName("..."))
        assertEquals(MAX_FILE_NAME, sanitizeFileName("a".repeat(200)).length)
    }
}
