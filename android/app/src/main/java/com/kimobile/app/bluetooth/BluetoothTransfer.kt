package com.kimobile.app.bluetooth

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.ContentResolver
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Base Bluetooth classique (RFCOMM) pour transfert de fichiers Android.
 * Serveur : attend une connexion entrante d'un PC/appareil appairé.
 * Client : se connecte à un appareil déjà appairé (bonded).
 *
 * Protocole simple (une connexion = un fichier) :
 *   magic "KMBT" (4 octets) + nameLen (short) + name UTF-8 + size (long) + bytes.
 */
object BluetoothTransfer {
    private val UUID_KIMOBILE: UUID = UUID.fromString("7b6f2f6a-5f8d-4d8f-9a2f-1a2b3c4d5e60")
    private const val SERVICE_NAME = "KI-MOBILE-BT"
    private val io = Executors.newSingleThreadExecutor()

    @Volatile private var serverSocket: BluetoothServerSocket? = null
    @Volatile private var running = false
    @Volatile var onStatus: ((String) -> Unit)? = null
    @Volatile var onFileReceived: ((File) -> Unit)? = null

    fun hasConnectPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= 31) {
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
        } else true
    }

    private fun adapter(context: Context): BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    @SuppressLint("MissingPermission")
    fun bondedDevices(context: Context): List<BluetoothDevice> {
        if (!hasConnectPermission(context)) return emptyList()
        return adapter(context)?.bondedDevices?.toList().orEmpty()
    }

    @SuppressLint("MissingPermission")
    fun startServer(context: Context) {
        if (running) {
            onStatus?.invoke("Réception Bluetooth déjà active")
            return
        }
        if (!hasConnectPermission(context)) {
            onStatus?.invoke("Permission Bluetooth manquante")
            return
        }
        val bt = adapter(context) ?: run {
            onStatus?.invoke("Bluetooth indisponible sur cet appareil")
            return
        }
        if (!bt.isEnabled) {
            onStatus?.invoke("Activez le Bluetooth d’abord")
            return
        }
        running = true
        io.execute {
            try {
                val server = bt.listenUsingRfcommWithServiceRecord(SERVICE_NAME, UUID_KIMOBILE)
                serverSocket = server
                onStatus?.invoke("En attente d’une connexion Bluetooth…")
                while (running) {
                    val socket = try { server.accept() } catch (_: Exception) { null } ?: break
                    onStatus?.invoke("Appareil Bluetooth connecté, réception…")
                    handleIncoming(context, socket)
                }
            } catch (e: Exception) {
                if (running) onStatus?.invoke("Bluetooth serveur: ${e.message ?: "erreur"}")
            } finally {
                running = false
                try { serverSocket?.close() } catch (_: Exception) {}
                serverSocket = null
                onStatus?.invoke("Réception Bluetooth arrêtée")
            }
        }
    }

    fun stopServer() {
        running = false
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
    }

    @SuppressLint("MissingPermission")
    fun sendFile(context: Context, device: BluetoothDevice, uri: Uri) {
        if (!hasConnectPermission(context)) {
            onStatus?.invoke("Permission Bluetooth manquante")
            return
        }
        io.execute {
            var socket: BluetoothSocket? = null
            try {
                onStatus?.invoke("Connexion Bluetooth vers ${device.name ?: device.address}…")
                socket = device.createRfcommSocketToServiceRecord(UUID_KIMOBILE)
                adapter(context)?.cancelDiscovery()
                socket.connect()
                context.contentResolver.openInputStream(uri).use { input ->
                    if (input == null) throw IllegalStateException("Fichier illisible")
                    val (name, size) = resolveMeta(context.contentResolver, uri)
                    val out = DataOutputStream(socket.outputStream)
                    out.writeByte('K'.code); out.writeByte('M'.code); out.writeByte('B'.code); out.writeByte('T'.code)
                    val nameBytes = name.toByteArray(Charsets.UTF_8)
                    out.writeShort(nameBytes.size)
                    out.write(nameBytes)
                    out.writeLong(size)
                    val buf = ByteArray(16 * 1024)
                    var total = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        total += n
                    }
                    out.flush()
                    onStatus?.invoke("Fichier envoyé en Bluetooth ($total octets)")
                }
            } catch (e: Exception) {
                onStatus?.invoke("Envoi Bluetooth échoué: ${e.message ?: "erreur"}")
            } finally {
                try { socket?.close() } catch (_: Exception) {}
            }
        }
    }

    private fun handleIncoming(context: Context, socket: BluetoothSocket) {
        socket.use { s ->
            val input = DataInputStream(s.inputStream)
            val magic = ByteArray(4)
            input.readFully(magic)
            require(magic[0] == 'K'.code.toByte() && magic[1] == 'M'.code.toByte() && magic[2] == 'B'.code.toByte() && magic[3] == 'T'.code.toByte()) {
                "Protocole Bluetooth invalide"
            }
            val nameLen = input.readUnsignedShort()
            val nameBytes = ByteArray(nameLen)
            input.readFully(nameBytes)
            val rawName = String(nameBytes, Charsets.UTF_8)
            val safeName = rawName.replace(Regex("[^A-Za-z0-9._ -]"), "_").ifBlank { "fichier-bluetooth.bin" }
            val size = input.readLong()
            val dir = File(context.getExternalFilesDir(null) ?: context.filesDir, "bluetooth")
            dir.mkdirs()
            val outFile = File(dir, safeName)
            FileOutputStream(outFile).use { out ->
                val buf = ByteArray(16 * 1024)
                var remaining = size
                while (remaining > 0) {
                    val n = input.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                    if (n <= 0) break
                    out.write(buf, 0, n)
                    remaining -= n
                }
            }
            onStatus?.invoke("Fichier reçu en Bluetooth: ${outFile.name}")
            onFileReceived?.invoke(outFile)
        }
    }

    private fun resolveMeta(resolver: ContentResolver, uri: Uri): Pair<String, Long> {
        var name = "fichier.bin"
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val s = c.getColumnIndex(OpenableColumns.SIZE)
                if (n >= 0) name = c.getString(n) ?: name
                if (s >= 0) size = c.getLong(s)
            }
        }
        if (size < 0) {
            resolver.openAssetFileDescriptor(uri, "r")?.use { size = it.length }
        }
        return name to size.coerceAtLeast(0L)
    }
}
