package com.kimobile.app.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

// Miroir du protocole défini dans core/src/lib.rs (PROTOCOL_VERSION = 1).
// Les champs sont à plat (pas d'objet imbriqué), comme le veut l'enum étiqueté Rust.

const val PROTOCOL_VERSION = 1
/** Taille maximale d'un fichier transféré (25 Mio). */
const val MAX_FILE_SIZE = 25L * 1024 * 1024
/** Taille utile d'un bloc en octets (encodé en base64 dans le JSON). */
const val FILE_CHUNK_SIZE = 32 * 1024
/** Longueur maximale du nom de fichier après assainissement. */
const val MAX_FILE_NAME = 120

@Serializable
sealed class Message {
    @Serializable
    @SerialName("hello")
    data class Hello(
        val device_name: String,
        val protocol_version: Int,
        val brand: String? = null,
        val model: String? = null,
        val android_version: Int? = null,
        val android_release: String? = null,
        val ip_address: String? = null,
    ) : Message()

    @Serializable
    @SerialName("pair")
    data class Pair(val code: String) : Message()

    /** Réponse à l'appairage. En cas d'acceptation, [token] permet les reconnexions futures. */
    @Serializable
    @SerialName("pair_result")
    data class PairResult(val accepted: Boolean, val token: String? = null) : Message()

    /** Reconnexion d'un appareil déjà appairé. */
    @Serializable
    @SerialName("resume")
    data class Resume(val token: String) : Message()

    @Serializable
    @SerialName("resume_result")
    data class ResumeResult(val accepted: Boolean) : Message()

    @Serializable
    @SerialName("ping")
    data class Ping(val id: Long) : Message()

    @Serializable
    @SerialName("pong")
    data class Pong(val id: Long) : Message()

    /** Notification d'une application autorisée, transférée au PC. */
    @Serializable
    @SerialName("notification")
    data class Notification(
        val app: String,
        val title: String,
        val body: String,
        val timestamp_ms: Long,
        @SerialName("package") val packageName: String = "",
    ) : Message()

    /** Application émettant des notifications : métadonnées seules, sans contenu. */
    @Serializable
    @SerialName("app_source")
    data class AppSource(
        @SerialName("package") val packageName: String,
        val app: String,
    ) : Message()

    /** Liste des applications autorisées, envoyée par le PC (avec le mode « toutes les notifications »). */
    @Serializable
    @SerialName("notification_filter")
    data class NotificationFilter(
        val allowed_packages: List<String>,
        val notification_all: Boolean = false,
    ) : Message()

    /** État du téléphone affiché dans le tableau de bord du PC. */
    @Serializable
    @SerialName("status")
    data class Status(
        val battery_percent: Int,
        val storage_used_gb: Float,
        val storage_total_gb: Float,
        val wifi_connected: Boolean,
        val bluetooth_enabled: Boolean,
    ) : Message()

    /** Active ou désactive l'accès aux SMS (désactivé par défaut côté PC). */
    @Serializable
    @SerialName("sms_sync")
    data class SmsSync(val enabled: Boolean) : Message()

    /** Historique récent des SMS, envoyé au PC après activation. */
    @Serializable
    @SerialName("sms_history")
    data class SmsHistory(val messages: List<SmsInfo>) : Message()

    /** SMS reçu ou envoyé sur le téléphone. */
    @Serializable
    @SerialName("sms_message")
    data class SmsMessage(
        val id: Long,
        val thread_id: Long,
        val address: String,
        val body: String,
        val timestamp_ms: Long,
        val outgoing: Boolean,
    ) : Message()

    /** Demande d'envoi d'un SMS depuis le PC. */
    @Serializable
    @SerialName("sms_send")
    data class SmsSend(val id: Long, val address: String, val body: String) : Message()

    /** Résultat d'une demande d'envoi, corrélé par [id]. */
    @Serializable
    @SerialName("sms_result")
    data class SmsResult(val id: Long, val ok: Boolean, val error: String? = null) : Message()

    /** Proposition de transfert : le destinataire doit accepter avant tout bloc. */
    @Serializable
    @SerialName("file_offer")
    data class FileOffer(
        val id: Long,
        val name: String,
        val size: Long,
        val mime: String,
        val sha256: String,
    ) : Message()

    /** Réponse à une proposition de fichier. */
    @Serializable
    @SerialName("file_accept")
    data class FileAccept(val id: Long, val accepted: Boolean) : Message()

    /** Bloc base64 numéroté à partir de 0. */
    @Serializable
    @SerialName("file_chunk")
    data class FileChunk(val id: Long, val seq: Long, val data: String) : Message()

    /** Confirmation finale après vérification de l'empreinte SHA-256. */
    @Serializable
    @SerialName("file_result")
    data class FileResult(val id: Long, val ok: Boolean, val error: String? = null) : Message()

    /** Annulation d'un transfert par l'une ou l'autre partie. */
    @Serializable
    @SerialName("file_cancel")
    data class FileCancel(val id: Long, val reason: String) : Message()

    /** Commande demandée par le téléphone pour agir sur le PC (liste blanche côté PC). */
    @Serializable
    @SerialName("pc_command")
    data class PcCommand(val command: String) : Message()

    /** Résultat d'une commande PC. */
    @Serializable
    @SerialName("pc_command_result")
    data class PcCommandResult(val command: String, val ok: Boolean, val error: String? = null) : Message()

    /** Commande demandée par le PC pour agir sur le téléphone (préparation). */
    @Serializable
    @SerialName("phone_command")
    data class PhoneCommand(val command: String) : Message()

    /** Résultat d'une commande téléphone. */
    @Serializable
    @SerialName("phone_command_result")
    data class PhoneCommandResult(val command: String, val ok: Boolean, val error: String? = null) : Message()

    /** Demande d'appel passée depuis le PC (numéro de téléphone). */
    @Serializable
    @SerialName("call_request")
    data class CallRequest(val id: Long, val number: String) : Message()

    /** Résultat d'une demande d'appel. */
    @Serializable
    @SerialName("call_result")
    data class CallResult(val id: Long, val ok: Boolean, val error: String? = null) : Message()

    /** État de l'appareil téléphonique : ringing (sonne), offhook (en communication), idle (libre). */
    @Serializable
    @SerialName("call_state")
    data class CallState(val state: String, val number: String? = null) : Message()

    /** Décrocher / raccrocher un appel entrant depuis le PC. */
    @Serializable
    @SerialName("call_control")
    data class CallControl(val action: String) : Message()

    @Serializable @SerialName("contacts_request")
    data object ContactsRequest : Message()

    @Serializable @SerialName("contacts_list")
    data class ContactsList(val items: List<ContactInfo>) : Message()

    @Serializable @SerialName("contact_add")
    data class ContactAdd(val name: String, val phone: String) : Message()

    @Serializable @SerialName("contact_add_result")
    data class ContactAddResult(val ok: Boolean, val error: String? = null) : Message()

    @Serializable @SerialName("calendar_request")
    data object CalendarRequest : Message()

    @Serializable @SerialName("calendar_list")
    data class CalendarList(val items: List<CalendarEventInfo>) : Message()

    @Serializable @SerialName("photos_request")
    data object PhotosRequest : Message()

    @Serializable @SerialName("photos_list")
    data class PhotosList(val items: List<PhotoInfo>) : Message()

    @Serializable @SerialName("photo_request")
    data class PhotoRequest(val id: String) : Message()

    @Serializable @SerialName("photo_data")
    data class PhotoData(val id: String, val mime: String, val data: String) : Message()

    @Serializable @SerialName("photos_delete")
    data class PhotosDelete(val id: String) : Message()

    @Serializable @SerialName("photos_delete_result")
    data class PhotosDeleteResult(val id: String, val ok: Boolean, val error: String? = null) : Message()

    @Serializable @SerialName("capture_request")
    data object CaptureRequest : Message()

    @Serializable @SerialName("capture_result")
    data class CaptureResult(val ok: Boolean, val error: String? = null, val mime: String? = null, val data: String? = null) : Message()

    @Serializable @SerialName("files_request")
    data object FilesRequest : Message()

    @Serializable @SerialName("files_list")
    data class FilesList(val items: List<FileEntry>) : Message()

    @Serializable @SerialName("files_delete")
    data class FilesDelete(val path: String) : Message()

    @Serializable @SerialName("files_delete_result")
    data class FilesDeleteResult(val ok: Boolean, val error: String? = null) : Message()

    /** Demande d'une position GPS (corrélée par `id`). */
    @Serializable @SerialName("location_request")
    data class LocationRequest(val id: Long) : Message()

    /** Position obtenue sur le téléphone. */
    @Serializable @SerialName("location_result")
    data class LocationResult(
        val id: Long,
        val lat: Double,
        val lon: Double,
        val accuracy_m: Float,
        val provider: String,
        val timestamp_ms: Long,
    ) : Message()

    /** Échec d'une demande de position. */
    @Serializable @SerialName("location_error")
    data class LocationError(val id: Long, val error: String) : Message()

    /** Active ou désactive le suivi périodique (intervalle en secondes). */
    @Serializable @SerialName("location_watch")
    data class LocationWatch(val enabled: Boolean, val interval_sec: Int) : Message()
}

/** Assainit un nom de fichier : retire les chemins et les caractères interdits. */
fun sanitizeFileName(raw: String): String {
    val base = raw.substringAfterLast('/').substringAfterLast('\\')
    val cleaned = base.map { ch ->
        if (ch.isISOControl() || ch in "<>:\"/\\|?*") '_' else ch
    }.joinToString("").trim().trimStart('.')
    return cleaned.take(MAX_FILE_NAME).ifEmpty { "fichier" }
}

/** Un SMS (reçu ou envoyé), tel que lu dans la base téléphonique Android. */
@Serializable
data class SmsInfo(
    val id: Long,
    val thread_id: Long,
    val address: String,
    val body: String,
    val timestamp_ms: Long,
    val outgoing: Boolean,
)

@Serializable
data class ContactInfo(val id: String, val name: String, val phone: String = "")

@Serializable
data class CalendarEventInfo(val id: String, val title: String, val start_ms: Long, val end_ms: Long = 0)

@Serializable
data class PhotoInfo(val id: String, val name: String, val date_ms: Long, val size: Long = 0, val thumb: String? = null)

/** Un fichier ou dossier présent sur le téléphone (métadonnées, sans contenu). */
@Serializable
data class FileEntry(val path: String, val name: String, val size: Long, val is_dir: Boolean)

private val json = Json { ignoreUnknownKeys = true }

fun encode(message: Message): String = json.encodeToString(Message.serializer(), message)

fun decode(raw: String): Message = json.decodeFromString(Message.serializer(), raw)
