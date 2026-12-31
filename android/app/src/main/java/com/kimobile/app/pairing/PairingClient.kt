package com.kimobile.app.pairing

import com.kimobile.app.net.FingerprintTrustManager
import com.kimobile.app.net.pinnedSslContext
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.decode
import com.kimobile.app.protocol.encode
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
    private val onFilesRequest: () -> Unit = {},
    private val onFilesDelete: (String) -> Unit = {},
) {
    private val trustManager = FingerprintTrustManager(target.certFingerprint)
    private var socket: WebSocket? = null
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
            finish(PairingState.Failed("Code expiré : générez un nouveau QR code sur le PC"))
            return
        }
        onState(PairingState.Connecting)
        val urlHost = if (':' in target.host) "[${target.host}]" else target.host
        val request = Request.Builder().url("wss://$urlHost:${target.port}").build()
        socket = client.newWebSocket(request, listener)
    }

    /** Envoie un message texte sur la session ouverte. Renvoie `false` si la session n'est pas prête. */
    fun sendRaw(text: String): Boolean = socket?.send(text) ?: false

    fun close() {
        socket?.close(1000, "fermé par l'utilisateur")
        socket = null
    }

    private fun finish(state: PairingState) {
        if (finished) return
        finished = true
        onState(state)
    }

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            when (val a = action) {
                is PairingAction.Pair -> webSocket.send(encode(Message.Pair(a.code)))
                is PairingAction.Resume -> webSocket.send(encode(Message.Resume(a.token)))
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val message = try {
                decode(text)
            } catch (e: Exception) {
                finish(PairingState.Failed("Réponse inattendue du PC"))
                webSocket.close(1002, null)
                return
            }
            when (message) {
                is Message.PairResult -> if (message.accepted) {
                    accepted = true
                    pendingToken = message.token
                } else {
                    finish(PairingState.Failed("Code refusé par le PC"))
                    webSocket.close(1000, null)
                }
                is Message.ResumeResult -> if (message.accepted) {
                    accepted = true
                } else {
                    finish(PairingState.Revoked)
                    webSocket.close(1000, null)
                }
                is Message.Hello -> if (accepted) {
                    webSocket.send(encode(Message.Hello(
                        device_name = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
                        protocol_version = com.kimobile.app.protocol.PROTOCOL_VERSION,
                        brand = Build.MANUFACTURER,
                        model = Build.MODEL,
                        android_version = Build.VERSION.SDK_INT,
                        android_release = Build.VERSION.RELEASE,
                        ip_address = currentIp(),
                    )))
                    finish(PairingState.Paired(message.device_name, pendingToken))
                }
                is Message.NotificationFilter -> {
                    onFilter(message.allowed_packages.toSet())
                    onNotificationAll(message.notification_all)
                }
                is Message.Ping -> webSocket.send(encode(Message.Pong(message.id)))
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
                else -> Unit
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            finish(PairingState.Failed("Connexion impossible : ${t.message ?: "erreur inconnue"}"))
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            finish(PairingState.Failed("Connexion fermée avant la fin de l'appairage"))
        }
    }
}
