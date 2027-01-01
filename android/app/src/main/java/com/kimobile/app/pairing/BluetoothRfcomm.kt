package com.kimobile.app.pairing

import android.Manifest
import android.util.Base64
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.lang.reflect.Method
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

/**
 * Transport Bluetooth RFCOMM pour KI-MOBILE : remplace wss quand aucun Wi-Fi ni USB
 * n'est disponible. Le PC publie ce même UUID sur un service RFCOMM Windows et
 * relie les octets au PairingServer local (qui parle WebSocket en texte clair).
 */
object BluetoothRfcomm {
    const val SERVICE_UUID = "7b6f2f6a-5f8d-4d8f-9a2f-1a2b3c4d5e61"
    private val UUID_OBJ: UUID = UUID.fromString(SERVICE_UUID)
    private const val CONNECT_TIMEOUT_MS = 9_000L

    fun hasPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 31) return true
        return ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) ==
            PackageManager.PERMISSION_GRANTED
    }

    fun adapter(context: Context): BluetoothAdapter? {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return null
        return manager.adapter
    }

    fun isEnabled(context: Context): Boolean = try {
        hasPermission(context) && adapter(context)?.isEnabled == true
    } catch (_: SecurityException) {
        false
    }

    @SuppressLint("MissingPermission")
    fun bondedDevices(context: Context): List<BluetoothDevice> {
        if (!hasPermission(context)) return emptyList()
        return try {
            adapter(context)?.bondedDevices?.toList() ?: emptyList()
        } catch (_: SecurityException) {
            emptyList()
        }
    }

    /** Extrait l'adresse MAC d'une cible Bluetooth mémorisée (« bt:AA:BB:... »). */
    fun macFromHost(host: String): String? {
        val raw = host.trim().removePrefix("bt:").uppercase().replace("-", ":").replace(" ", "")
        val mac = when {
            raw.matches(Regex("^([0-9A-F]{2}:){5}[0-9A-F]{2}$")) -> raw
            raw.matches(Regex("^[0-9A-F]{12}$")) -> raw.chunked(2).joinToString(":")
            else -> return null
        }
        return mac
    }

    fun hostForMac(mac: String): String = "bt:" + mac.uppercase()

    @SuppressLint("MissingPermission")
    fun findDevice(context: Context, mac: String): BluetoothDevice? {
        if (!hasPermission(context)) return null
        val clean = mac.trim().uppercase()
        if (!clean.matches(Regex("^([0-9A-F]{2}:){5}[0-9A-F]{2}$"))) return null
        return try {
            bondedDevices(context).firstOrNull { it.address?.uppercase() == clean }
                ?: adapter(context)?.getRemoteDevice(clean)
        } catch (_: SecurityException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    /** Lance l'appairage système (bond) si le PC n'est pas encore jumelé avec le téléphone. */
    @SuppressLint("MissingPermission")
    fun ensureBonded(device: BluetoothDevice): Boolean {
        if (device.bondState == BluetoothDevice.BOND_BONDED) return true
        if (Build.VERSION.SDK_INT < 19) return false
        try {
            val ok = device.createBond()
            if (!ok) return false
            val deadline = System.currentTimeMillis() + 30_000L
            while (System.currentTimeMillis() < deadline) {
                if (device.bondState == BluetoothDevice.BOND_BONDED) return true
                if (device.bondState == BluetoothDevice.BOND_NONE) return false
                Thread.sleep(250)
            }
        } catch (_: Exception) {
            return false
        }
        return device.bondState == BluetoothDevice.BOND_BONDED
    }

    /**
     * Ouvre une connexion RFCOMM vers le PC, puis effectue le handshake WebSocket (RFC 6455)
     * sur ce flux : côté PC, BtRfcommBridge.exe relie simplement les octets au PairingServer.
     */
    @SuppressLint("MissingPermission")
    fun connectWebSocket(context: Context, mac: String, channel: Int): RfcommWebSocket {
        if (!hasPermission(context)) throw IOException("Autorisation Bluetooth (Connexion) non accordée sur le téléphone")
        val adapter = adapter(context) ?: throw IOException("Bluetooth non disponible sur ce téléphone")
        if (!adapter.isEnabled) throw IOException("Activez le Bluetooth sur le téléphone")
        val device = findDevice(context, mac) ?: throw IOException("Adresse MAC du PC invalide : $mac")
        if (!ensureBonded(device)) {
            throw IOException("Jumelage Bluetooth non abouti : dans les réglages Bluetooth du téléphone, touchez « Jumeler » (pas « Connecter », qui tente l’audio et échoue sur un PC Windows), puis réessayez ici")
        }
        try {
            adapter.cancelDiscovery()
        } catch (_: SecurityException) {
        }

        var socket: BluetoothSocket? = null
        val errors = ArrayList<String>()
        val strategies = mutableListOf<Pair<String, (BluetoothDevice) -> BluetoothSocket>>(
            "sdp" to { d -> d.createRfcommSocketToServiceRecord(UUID_OBJ) },
            "sdp-insecure" to { d -> d.createInsecureRfcommSocketToServiceRecord(UUID_OBJ) },
        )
        val channels = when {
            channel > 0 -> listOf(channel)
            else -> listOf(4, 5, 6, 7, 8, 9, 10, 3, 2, 1)
        }
        for (ch in channels) {
            strategies.add("ch$ch" to { d -> fallbackChannelSocket(d, ch, false) })
            strategies.add("ch$ch-insecure" to { d -> fallbackChannelSocket(d, ch, true) })
        }
        for ((name, open) in strategies) {
            val candidate = try {
                open(device)
            } catch (e: Exception) {
                errors.add("$name socket : ${e.message ?: "erreur"}")
                continue
            }
            try {
                candidate.connect()
                socket = candidate
                break
            } catch (e: IOException) {
                errors.add("$name connect : ${e.message ?: "refusé"}")
                try { candidate.close() } catch (_: Exception) { }
            }
        }
        val connected = socket ?: throw IOException(
            "Connexion RFCOMM impossible (${errors.firstOrNull() ?: "refusé par le PC"}). " +
                "Vérifiez que « Appairer un téléphone » → « Bluetooth » est ouvert sur le PC, " +
                "que le téléphone est jumelé (pas seulement « Connecter »), et saisissez le canal affiché sur le PC si besoin."
        )
        return RfcommWebSocket(connected).also { it.handshake() }
    }

    /** Repli sur le numéro de canal annoncé par le PC si la recherche SDP échoue. */
    private fun fallbackChannelSocket(device: BluetoothDevice, channel: Int, insecure: Boolean): BluetoothSocket {
        val name = if (insecure) "createInsecureRfcommSocket" else "createRfcommSocket"
        val method: Method = BluetoothDevice::class.java.getMethod(name, Int::class.javaPrimitiveType)
        return method.invoke(device, channel) as BluetoothSocket
    }
}

/** Client WebSocket minimal (texte, non fragmenté) au-dessus d'un BluetoothSocket RFCOMM. */
class RfcommWebSocket(private val socket: BluetoothSocket) {
    private val input: BufferedInputStream = BufferedInputStream(socket.inputStream, 8192)
    private val output: OutputStream = socket.outputStream
    private val random = SecureRandom()
    private var closed = false

    fun handshake() {
        val key = ByteArray(16).also { random.nextBytes(it) }
        val keyB64 = Base64.encodeToString(key, Base64.NO_WRAP)
        val request = "GET / HTTP/1.1\r\n" +
            "Host: kimobile\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Key: $keyB64\r\n" +
            "Sec-WebSocket-Version: 13\r\n\r\n"
        output.write(request.toByteArray(Charsets.US_ASCII))
        output.flush()

        val status = readLine()
        if (!status.contains(" 101", ignoreCase = true)) {
            throw IOException("Refus du protocole Bluetooth par le PC : $status")
        }
        var accept: String? = null
        while (true) {
            val line = readLine()
            if (line.isEmpty()) break
            val idx = line.indexOf(':')
            if (idx > 0 && line.substring(0, idx).equals("Sec-WebSocket-Accept", ignoreCase = true)) {
                accept = line.substring(idx + 1).trim()
            }
        }
        val expected = try {
            val md = MessageDigest.getInstance("SHA-1")
            val digest = md.digest((keyB64 + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.US_ASCII))
            Base64.encodeToString(digest, Base64.NO_WRAP)
        } catch (e: Exception) {
            throw IOException("Calcul de la clé WebSocket impossible : ${e.message}")
        }
        if (!expected.equals(accept, ignoreCase = true)) {
            throw IOException("Empreinte WebSocket Bluetooth incorrecte")
        }
    }

    fun send(text: String): Boolean = synchronized(this) {
        if (closed) return false
        try {
            val payload = text.toByteArray(Charsets.UTF_8)
            val mask = ByteArray(4).also { random.nextBytes(it) }
            val headerSize = when {
                payload.size < 126 -> 2
                payload.size < 65536 -> 4
                else -> 10
            }
            val frame = ByteArray(headerSize + 4 + payload.size)
            frame[0] = 0x81.toByte() // FIN + texte
            var pos = 1
            if (payload.size < 126) {
                frame[pos++] = (0x80 or payload.size).toByte()
            } else if (payload.size < 65536) {
                frame[pos++] = (0x80 or 126).toByte()
                frame[pos++] = (payload.size ushr 8).toByte()
                frame[pos++] = payload.size.toByte()
            } else {
                frame[pos++] = (0x80 or 127).toByte()
                for (i in 7 downTo 0) frame[pos++] = (payload.size.toLong() ushr (8 * i)).toByte()
            }
            System.arraycopy(mask, 0, frame, pos, 4)
            pos += 4
            for (i in payload.indices) frame[pos + i] = (payload[i].toInt() xor (mask[i % 4].toInt() and 0xff)).toByte()
            output.write(frame)
            output.flush()
            true
        } catch (_: IOException) {
            close()
            false
        }
    }

    /** Lit le prochain message texte ; renvoie null si la connexion est fermée proprement. */
    fun receive(): String? {
        while (true) {
            val head = readExact(2) ?: return null
            val opcode = head[0].toInt() and 0x0f
            val masked = (head[1].toInt() and 0x80) != 0
            var length = head[1].toInt() and 0x7f
            if (length == 126) {
                val ext = readExact(2) ?: return null
                length = ((ext[0].toInt() and 0xff) shl 8) or (ext[1].toInt() and 0xff)
            } else if (length == 127) {
                val ext = readExact(8) ?: return null
                var len = 0L
                for (b in ext) len = (len shl 8) or (b.toLong() and 0xff)
                if (len > 32 * 1024 * 1024) throw IOException("Trame WebSocket Bluetooth trop grande")
                length = len.toInt()
            }
            val mask = if (masked) readExact(4) ?: return null else null
            val payload = readExact(length) ?: return null
            if (mask != null) {
                for (i in payload.indices) {
                    payload[i] = (payload[i].toInt() xor (mask[i % 4].toInt() and 0xff)).toByte()
                }
            }
            when (opcode) {
                0x1 -> return String(payload, Charsets.UTF_8)
                0x8 -> return null // CLOSE
                0x9 -> sendPong(payload) // PING
                0xA -> Unit // PONG
                else -> Unit
            }
        }
    }

    private fun sendPong(payload: ByteArray) = synchronized(this) {
        if (closed) return
        try {
            val frame = ByteArray(2 + payload.size)
            frame[0] = 0x8A.toByte()
            frame[1] = (0x80 or payload.size).toByte()
            val mask = ByteArray(4).also { random.nextBytes(it) }
            System.arraycopy(mask, 0, frame, 2, 4)
            for (i in payload.indices) frame[6 + i] = (payload[i].toInt() xor (mask[i % 4].toInt() and 0xff)).toByte()
            output.write(frame)
            output.flush()
        } catch (_: IOException) {
            close()
        }
    }

    private fun readLine(): String {
        val buf = ByteArrayOutputStreamCompat()
        while (true) {
            val b = input.read()
            if (b < 0) throw IOException("Connexion Bluetooth fermée pendant le handshake")
            if (b == 0x0A) break
            if (b != 0x0D) buf.add(b.toByte())
        }
        return String(buf.toByteArray(), Charsets.US_ASCII)
    }

    private fun readExact(count: Int): ByteArray? {
        val out = ByteArray(count)
        var done = 0
        while (done < count) {
            val n = try {
                input.read(out, done, count - done)
            } catch (_: IOException) {
                return null
            }
            if (n < 0) return null
            done += n
        }
        return out
    }

    fun close() {
        closed = true
        try { socket.close() } catch (_: Exception) { }
    }

    private class ByteArrayOutputStreamCompat {
        private val data = ArrayList<Byte>()
        fun add(b: Byte) { data.add(b) }
        fun toByteArray(): ByteArray = ByteArray(data.size) { i -> data[i] }
    }
}
