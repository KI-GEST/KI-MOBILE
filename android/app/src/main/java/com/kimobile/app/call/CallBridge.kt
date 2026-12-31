package com.kimobile.app.call

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telecom.TelecomManager
import android.telephony.PhoneStateListener
import android.telephony.TelephonyManager
import android.widget.Toast
import androidx.core.app.NotificationCompat
import com.kimobile.app.R
import com.kimobile.app.device.DeviceControl
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode

/**
 * Appels téléphoniques pilotés depuis le PC :
 *  - passer un appel (ACTION_CALL, permission CALL_PHONE),
 *  - décrocher / raccrocher un appel entrant (TelecomManager),
 *  - relayer l'état de l'appareil (ringing / offhook / idle) au PC.
 *
 * Fiabilité en arrière-plan : Android 10+ bloque les démarrages d'activité depuis
 * une application en arrière-plan. Si l'app n'est pas visible et n'a pas l'overlay,
 * l'appel est proposé via une notification plein écran dont le PendingIntent système
 * ouvre [CallActivity], laquelle lance ACTION_CALL depuis un contexte d'activité.
 */
object CallBridge {
    const val EXTRA_NUMBER = "ki_number"

    private const val CHANNEL_CALLS = "kimobile_calls"
    private const val NOTIF_CALL_BASE = 5000

    @Volatile
    var sender: ((String) -> Boolean)? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var phoneListener: PhoneStateListener? = null
    private var telephony: TelephonyManager? = null

    private fun send(message: Message): Boolean = sender?.invoke(encode(message)) ?: false

    private fun granted(context: Context, permission: String): Boolean =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /**
     * Normalise un numéro : conserve le « + » initial et les caractères de numérotation
     * (chiffres, *, #, pauses , et ;) et retire toute la mise en forme
     * (espaces y compris insécables, points, tirets, parenthèses…).
     */
    fun normalizeNumber(raw: String): String {
        val trimmed = raw.trim()
        val leadingPlus = trimmed.startsWith("+")
        val body = trimmed.replace(Regex("[^0-9*#,;]"), "")
        return (if (leadingPlus) "+" else "") + body
    }

    /** Vérifie la forme minimale d'un numéro normalisé (au moins 3 chiffres). */
    fun isValidNumber(number: String): Boolean {
        if (!number.matches(Regex("^\\+?[0-9*#,;]{2,40}$"))) return false
        return number.count { it.isDigit() } >= 3
    }

    /** Passe un appel vers [number] (demande reçue du PC). */
    fun startCall(context: Context, id: Long, number: String) {
        val clean = normalizeNumber(number)
        if (!isValidNumber(clean)) {
            send(Message.CallResult(id = id, ok = false, error = "Numéro invalide"))
            return
        }
        if (!granted(context, Manifest.permission.CALL_PHONE)) {
            send(
                Message.CallResult(
                    id = id,
                    ok = false,
                    error = "Autorisation « Appels » (CALL_PHONE) manquante sur le téléphone. " +
                        "Accordez-la dans l’application KI-MOBILE puis réessayez.",
                ),
            )
            return
        }
        try {
            if (DeviceControl.canStartActivityFromBackground(context)) {
                launchCall(context, clean)
                send(Message.CallResult(id = id, ok = true))
            } else {
                // Le démarrage direct de l'activité d'appel serait bloqué en arrière-plan :
                // on passe par une notification système (PendingIntent autorisé).
                postCallNotification(context, id, clean)
                send(Message.CallResult(id = id, ok = true))
            }
        } catch (e: Exception) {
            send(Message.CallResult(id = id, ok = false, error = e.message ?: "Appel impossible"))
        }
    }

    /**
     * Lance réellement l'intention d'appel. Appelé directement (contexte visible)
     * ou par [CallActivity] après tap sur la notification.
     */
    fun launchCall(context: Context, number: String) {
        if (!granted(context, Manifest.permission.CALL_PHONE)) {
            Toast.makeText(context, "Autorisation d’appel manquante", Toast.LENGTH_LONG).show()
            return
        }
        val intent = Intent(Intent.ACTION_CALL, Uri.parse("tel:${Uri.encode(number)}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }

    /** Notification haute priorité proposant de lancer l'appel (contournement BAL). */
    private fun postCallNotification(context: Context, id: Long, number: String) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_CALLS) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_CALLS, "Appels KI-MOBILE", NotificationManager.IMPORTANCE_HIGH),
            )
        }
        val callIntent = Intent(context, CallActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(EXTRA_NUMBER, number)
        val requestCode = (NOTIF_CALL_BASE + (id % 1000L)).toInt()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pending = PendingIntent.getActivity(context, requestCode, callIntent, flags)

        val notification = NotificationCompat.Builder(context, CHANNEL_CALLS)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Appeler $number")
            .setContentText("KI-MOBILE : touchez pour lancer l’appel depuis le téléphone.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setFullScreenIntent(pending, true)
            .addAction(0, "Appeler", pending)
            .build()
        nm.notify(requestCode, notification)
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
