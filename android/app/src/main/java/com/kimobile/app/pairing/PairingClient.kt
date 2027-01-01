package com.kimobile.app.pairing

import com.kimobile.app.net.FingerprintTrustManager
import com.kimobile.app.net.pinnedSslContext
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.decode
import com.kimobile.app.protocol.encode
import android.content.Context
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/** Adresse IPv4 privée de cette appareil (utile pour le miroir ADB). */
private fun currentIp(): String? {
    return try {
        val interfaces = java.net.NetworkInterface.getNetworkInterfaces()
        for (iface in interfaces) {
            if (iface == null || !iface.isUp) continue
            for (addr in iface.inetAddresses) {
                if (addr is java.net.Inet4Address && !addr.isLoopbackAddress) return addr.hostAddress
            }
        }
        null
    } catch (_: Exception) {
        null
    }
}

/** Adresse et empreinte du PC, issues du QR code ou de la mémoire. */
data class PcTarget(val host: String, val port: Int, val certFingerprint: String)

/** Ce que le téléphone demande au PC : un premier appairage, ou une reconnexion. */
sealed class PairingAction {
    data class Pair(val code: String, val expiresAtMs: Long) : PairingAction()
    data class Resume(val token: String) : PairingAction()
}

sealed class PairingState {
    data object Connecting : PairingState()
    /** Session établie. [token] n'est renseigné qu'après un premier appairage. */
    data class Paired(val deviceName: String, val token: String? = null) : PairingState()
    data class Failed(val reason: String) : PairingState()
    /** Le PC ne reconnaît plus cet appareil : il faut scanner un nouveau QR code. */
    data object Revoked : PairingState()
}

/**
 * Connexion wss au PC : envoie le code du QR code (ou le jeton) et attend la confirmation.
 * Les rappels [onState] arrivent sur un thread OkHttp : à l'appelant de repasser sur le thread principal.
 */
class PairingClient(
    private val context: Context? = null,
    private val target: PcTarget,
    private val action: PairingAction,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val onState: (PairingState) -> Unit,
    private val onFilter: (Set<String>) -> Unit = {},
    private val onNotificationAll: (Boolean) -> Unit = {},
    private val onSmsSync: (Boolean) -> Unit = {},
    private val onSendSms: (id: Long, address: String, body: String) -> Unit = { _, _, _ -> },
    private val onFileOffer: (Message.FileOffer) -> Unit = {},
    private val onFileAccept: (id: Long, accepted: Boolean) -> Unit = { _, _ -> },
    private val onFileChunk: (id: Long, seq: Long, data: String) -> Unit = { _, _, _ -> },
    private val onFileResult: (id: Long, ok: Boolean, error: String?) -> Unit = { _, _, _ -> },
    private val onFileCancel: (id: Long, reason: String) -> Unit = { _, _ -> },
    private val onContactsRequest: () -> Unit = {},
    private val onContactAdd: (name: String, phone: String) -> Unit = { _, _ -> },
    private val onCalendarRequest: () -> Unit = {},
    private val onPhotosRequest: () -> Unit = {},
    private val onPhotoRequest: (String) -> Unit = {},
    private val onPhotosDelete: (String) -> Unit = {},
    private val onCallRequest: (Long, String) -> Unit = { _, _ -> },
    private val onCallControl: (String) -> Unit = {},
    private val onCaptureRequest: () -> Unit = {},
    private val onPhoneCommand: (String) -> Unit = {},
    private val onLocationRequest: (Long) -> Unit = {},
    private val onLocationWatch: (Boolean, Int) -> Unit = { _, _ -> },
    private val onFilesRequest: () -> Unit = {},
    private val onFilesDelete: (String) -> Unit = {},
) {
    private val trustManager = FingerprintTrustManager(target.certFingerprint)
    private var socket: WebSocket? = null
    private var rfcomm: RfcommWebSocket? = null
    private var rfcommThread: Thread? = null
    private var accepted = false
    private var pendingToken: String? = null
    private var finished = false

    private val client = OkHttpClient.Builder()
        .sslSocketFactory(pinnedSslContext(trustManager).socketFactory, trustManager)
        // Le certificat n'a pas de nom d'hôte valide : l'identité est garantie par l'empreinte épinglée.
        .hostnameVerifier { _, _ -> true }
        // Échec rapide : permet d'essayer plusieurs adresses du PC sans attendre le timeout TCP d'Android.
        .connectTimeout(3, TimeUnit.SECONDS)
        .build()

    fun start() {
        val pairing = action as? PairingAction.Pair
        if (pairing != null && nowMs() >= pairing.expiresAtMs) {
            finish(PairingState.Failed("Code expiré : générez un nouveau code sur le PC"))
            return
        }
        onState(PairingState.Connecting)
        val mac = BluetoothRfcomm.macFromHost(target.host)
        if (mac != null) {
            startBluetooth(mac, target.port)
            return
        }
        val urlHost = if (':' in target.host) "[${target.host}]" else target.host
        val request = Request.Builder().url("wss://$urlHost:${target.port}").build()
        socket = client.newWebSocket(request, listener)
    }

    /** Connexion RFCOMM + WebSocket en texte clair : aucune IP, aucun Wi-Fi ni câble USB requis. */
    private fun startBluetooth(mac: String, channel: Int) {
        val ctx = context ?: run {
            finish(PairingState.Failed("Contexte Android manquant pour la connexion Bluetooth"))
            return
        }
        rfcommThread = Thread({
            var ws: RfcommWebSocket? = null
            try {
                ws = BluetoothRfcomm.connectWebSocket(ctx, mac, channel)
                if (finished) {
                    ws.close()
                    return@Thread
                }
                rfcomm = ws
                when (val a = action) {
                    is PairingAction.Pair -> ws.send(encode(Message.Pair(a.code)))
                    is PairingAction.Resume -> ws.send(encode(Message.Resume(a.token)))
                }
                while (!finished) {
                    val text = ws.receive() ?: break
                    handleMessage(text, closeOnError = { ws.close() })
                }
                if (!finished) finish(PairingState.Failed("Connexion Bluetooth fermée par le PC"))
            } catch (e: Exception) {
                if (!finished) finish(PairingState.Failed("Bluetooth : ${e.message ?: "connexion impossible"}"))
            } finally {
                ws?.close()
                rfcomm = null
            }
        }, "kimobile-rfcomm").also { it.isDaemon = true; it.start() }
    }

    /** Envoie un message texte sur la session ouverte. Renvoie `false` si la session n'est pas prête. */
    fun sendRaw(text: String): Boolean = socket?.send(text) ?: rfcomm?.send(text) ?: false

    fun close() {
        finished = true
        socket?.close(1000, "fermé par l'utilisateur")
        socket = null
        rfcomm?.close()
        rfcomm = null
        rfcommThread?.interrupt()
        rfcommThread = null
    }

    private fun finish(state: PairingState) {
        if (finished) return
        finished = true
        onState(state)
    }

    /** Signale l'état sans terminer la session (utilisé quand l'appairage réussit et que la session reste ouverte). */
    private fun emit(state: PairingState) {
        if (finished) return
        onState(state)
    }

    /** traite un message JSON reçu par wss ou par RFCOMM (les deux parlent le même protocole). */
    private fun handleMessage(text: String, closeOnError: () -> Unit) {
        val message = try {
            decode(text)
        } catch (e: Exception) {
            finish(PairingState.Failed("Réponse inattendue du PC"))
            closeOnError()
            return
        }
        when (message) {
            is Message.PairResult -> if (message.accepted) {
                accepted = true
                pendingToken = message.token
            } else {
                finish(PairingState.Failed("Code refusé par le PC"))
                closeOnError()
            }
            is Message.ResumeResult -> if (message.accepted) {
                accepted = true
            } else {
                finish(PairingState.Revoked)
                closeOnError()
            }
            is Message.Hello -> if (accepted) {
                sendRaw(encode(Message.Hello(
                    device_name = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
                    protocol_version = com.kimobile.app.protocol.PROTOCOL_VERSION,
                    brand = Build.MANUFACTURER,
                    model = Build.MODEL,
                    android_version = Build.VERSION.SDK_INT,
                    android_release = Build.VERSION.RELEASE,
                    ip_address = currentIp(),
                )))
                // Ne pas terminer : la session reste ouverte (envoi statut, notifications, commandes...).
                emit(PairingState.Paired(message.device_name, pendingToken))
            }
            is Message.NotificationFilter -> {
                onFilter(message.allowed_packages.toSet())
                onNotificationAll(message.notification_all)
            }
            is Message.Ping -> sendRaw(encode(Message.Pong(message.id)))
            is Message.Pong -> Unit
            is Message.SmsSync -> onSmsSync(message.enabled)
            is Message.SmsSend -> onSendSms(message.id, message.address, message.body)
            is Message.FileOffer -> onFileOffer(message)
            is Message.FileAccept -> onFileAccept(message.id, message.accepted)
            is Message.FileChunk -> onFileChunk(message.id, message.seq, message.data)
            is Message.FileResult -> onFileResult(message.id, message.ok, message.error)
            is Message.FileCancel -> onFileCancel(message.id, message.reason)
            is Message.ContactsRequest -> onContactsRequest()
            is Message.ContactAdd -> onContactAdd(message.name, message.phone)
            is Message.CalendarRequest -> onCalendarRequest()
            is Message.PhotosRequest -> onPhotosRequest()
            is Message.PhotoRequest -> onPhotoRequest(message.id)
            is Message.PhotosDelete -> onPhotosDelete(message.id)
            is Message.CallRequest -> onCallRequest(message.id, message.number)
            is Message.CallControl -> onCallControl(message.action)
            is Message.CaptureRequest -> onCaptureRequest()
            is Message.FilesRequest -> onFilesRequest()
            is Message.FilesDelete -> onFilesDelete(message.path)
            is Message.PhoneCommand -> onPhoneCommand(message.command)
            is Message.LocationRequest -> onLocationRequest(message.id)
            is Message.LocationWatch -> onLocationWatch(message.enabled, message.interval_sec)
            else -> Unit
        }
    }

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            when (val a = action) {
                is PairingAction.Pair -> webSocket.send(encode(Message.Pair(a.code)))
                is PairingAction.Resume -> webSocket.send(encode(Message.Resume(a.token)))
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            handleMessage(text) { webSocket.close(1002, null) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            finish(PairingState.Failed("Connexion impossible : ${t.message ?: "erreur inconnue"}"))
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (accepted) finish(PairingState.Failed("Connexion fermée par le PC"))
            else finish(PairingState.Failed("Connexion fermée avant la fin de l'appairage"))
        }
    }
}
