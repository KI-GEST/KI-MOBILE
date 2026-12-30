package com.kimobile.app.call

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.telecom.TelecomManager
import android.telephony.PhoneStateListener
import android.telephony.TelephonyManager
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode

/**
 * Appels téléphoniques pilotés depuis le PC :
 *  - passer un appel (ACTION_CALL, permission CALL_PHONE),
 *  - décrocher / raccrocher un appel entrant (TelecomManager),
 *  - relayer l'état de l'appareil (ringing / offhook / idle) au PC.
 */
object CallBridge {
    @Volatile
    var sender: ((String) -> Boolean)? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var phoneListener: PhoneStateListener? = null
    private var telephony: TelephonyManager? = null

    private fun send(message: Message): Boolean = sender?.invoke(encode(message)) ?: false

    private fun granted(context: Context, permission: String): Boolean =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** Passe un appel vers [number]. */
    fun startCall(context: Context, id: Long, number: String) {
        val clean = number.trim()
        if (!clean.matches(Regex("^[+\\d][\\d\\s().-]{2,24}$"))) {
            send(Message.CallResult(id = id, ok = false, error = "Numéro invalide"))
            return
        }
        if (!granted(context, Manifest.permission.CALL_PHONE)) {
            send(Message.CallResult(id = id, ok = false, error = "Autorisation « Appels » manquante sur le téléphone"))
            return
        }
        try {
            val intent = Intent(Intent.ACTION_CALL, Uri.parse("tel:${Uri.encode(clean)}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            send(Message.CallResult(id = id, ok = true))
        } catch (e: Exception) {
            send(Message.CallResult(id = id, ok = false, error = e.message ?: "Appel impossible"))
        }
    }

    /** Décroche (accept) ou raccroche (end) l'appel en cours sur le téléphone. */
    fun control(context: Context, action: String) {
        if (action != "accept" && action != "end") return
        if (action == "accept" && !granted(context, Manifest.permission.ANSWER_PHONE_CALLS)) {
            send(Message.CallResult(id = 0, ok = false, error = "Autorisation « Décrocher les appels » manquante sur le téléphone"))
            return
        }
        try {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
                ?: throw IllegalStateException("Service téléphonie indisponible")
            if (action == "accept") telecom.acceptRingingCall() else telecom.endCall()
        } catch (e: SecurityException) {
            send(Message.CallResult(id = 0, ok = false, error = "Autorisation de téléphonie manquante sur le téléphone"))
        } catch (e: Exception) {
            send(Message.CallResult(id = 0, ok = false, error = e.message ?: "Commande impossible"))
        }
    }

    /** Surveille l'état de l'appareil téléphonique et le relaie au PC (nécessite READ_PHONE_STATE). */
    @Suppress("DEPRECATION")
    fun startWatch(context: Context) {
        if (phoneListener != null) return
        if (!granted(context, Manifest.permission.READ_PHONE_STATE)) return
        val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return
        telephony = tm
        val listener = object : PhoneStateListener() {
            override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                val name = when (state) {
                    TelephonyManager.CALL_STATE_RINGING -> "ringing"
                    TelephonyManager.CALL_STATE_OFFHOOK -> "offhook"
                    else -> "idle"
                }
                send(Message.CallState(state = name, number = phoneNumber))
            }
        }
        phoneListener = listener
        tm.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
    }

    fun stopWatch() {
        val listener = phoneListener ?: return
        mainHandler.post {
            telephony?.listen(listener, PhoneStateListener.LISTEN_NONE)
        }
        phoneListener = null
        telephony = null
    }
}
