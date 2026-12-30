package com.kimobile.app.sms

import android.Manifest
import android.database.ContentObserver
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.provider.Telephony
import android.telephony.SmsManager
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.SmsInfo
import com.kimobile.app.protocol.encode

/**
 * Pont entre la base SMS Android et la session ouverte avec le PC.
 * L'accès est désactivé par défaut et nécessite l'accord des deux côtés :
 * permissions Android + activation explicite depuis le PC.
 */
object SmsBridge {
    private const val HISTORY_LIMIT = 200

    @Volatile
    var sender: ((String) -> Boolean)? = null

    /** Vrai lorsque le PC a activé l'accès via `sms_sync`. */
    @Volatile
    var enabled: Boolean = false

    fun hasPermissions(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED &&
            context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    private fun publish(message: Message) {
        sender?.invoke(encode(message))
    }

    /** Envoie les [HISTORY_LIMIT] derniers SMS après activation côté PC. */
    fun sendHistory(context: Context) {
        if (!enabled || !hasPermissions(context)) return
        val messages = queryRecent(context, HISTORY_LIMIT)
        if (messages.isNotEmpty()) publish(Message.SmsHistory(messages))
    }

    /** Relaie les nouveaux SMS tant que l'observateur est enregistré. */
    fun observe(context: Context, handler: Handler): ContentObserver {
        val observer = object : ContentObserver(handler) {
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                if (!enabled || !hasPermissions(context)) return
                val sms = queryRecent(context, 1).firstOrNull() ?: return
                publish(
                    Message.SmsMessage(
                        sms.id,
                        sms.thread_id,
                        sms.address,
                        sms.body,
                        sms.timestamp_ms,
                        sms.outgoing,
                    ),
                )
            }
        }
        context.contentResolver.registerContentObserver(Telephony.Sms.CONTENT_URI, true, observer)
        return observer
    }

    fun unobserve(context: Context, observer: ContentObserver) {
        context.contentResolver.unregisterContentObserver(observer)
    }

    /**
     * Envoie un SMS demandé par le PC et renvoie un `sms_result` corrélé par [id].
     * Le résultat confirme la prise en charge par Android, pas la livraison à l'opérateur.
     */
    fun handleSend(context: Context, id: Long, address: String, body: String) {
        if (!enabled) {
            publish(Message.SmsResult(id, false, "accès aux SMS désactivé"))
            return
        }
        if (!hasPermissions(context)) {
            publish(Message.SmsResult(id, false, "permission SEND_SMS non accordée"))
            return
        }
        val recipient = address.trim()
        if (recipient.isEmpty() || body.isEmpty()) {
            publish(Message.SmsResult(id, false, "destinataire ou message vide"))
            return
        }
        try {
            val manager = if (Build.VERSION.SDK_INT >= 31) {
                context.getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION") SmsManager.getDefault()
            }
            manager.sendTextMessage(recipient, null, body, null, null)
            publish(Message.SmsResult(id, true))
        } catch (e: Exception) {
            publish(Message.SmsResult(id, false, e.message ?: "envoi impossible"))
        }
    }

    private fun queryRecent(context: Context, limit: Int): List<SmsInfo> {
        val projection = arrayOf(
            Telephony.Sms._ID,
            Telephony.Sms.THREAD_ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE,
        )
        val result = mutableListOf<SmsInfo>()
        context.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            projection,
            null,
            null,
            "${Telephony.Sms.DATE} DESC LIMIT $limit",
        )?.use { cursor: Cursor ->
            val idIdx = cursor.getColumnIndex(Telephony.Sms._ID)
            val threadIdx = cursor.getColumnIndex(Telephony.Sms.THREAD_ID)
            val addressIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIdx = cursor.getColumnIndex(Telephony.Sms.BODY)
            val dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE)
            val typeIdx = cursor.getColumnIndex(Telephony.Sms.TYPE)
            if (idIdx < 0 || threadIdx < 0 || addressIdx < 0 || bodyIdx < 0 || dateIdx < 0 || typeIdx < 0) {
                return@use
            }
            while (cursor.moveToNext()) {
                val type = cursor.getInt(typeIdx)
                result.add(
                    SmsInfo(
                        id = cursor.getLong(idIdx),
                        thread_id = cursor.getLong(threadIdx),
                        address = cursor.getString(addressIdx).orEmpty(),
                        body = cursor.getString(bodyIdx).orEmpty(),
                        timestamp_ms = cursor.getLong(dateIdx),
                        outgoing = type == Telephony.Sms.MESSAGE_TYPE_SENT ||
                            type == Telephony.Sms.MESSAGE_TYPE_OUTBOX,
                    ),
                )
            }
        }
        return result
    }
}
