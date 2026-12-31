package com.kimobile.app.device

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import com.kimobile.app.R

/**
 * Actions système sur le téléphone pilotées depuis le PC :
 *  - verrouillage immédiat via DevicePolicyManager (administrateur d'appareil),
 *  - réveil de l'écran + demande de fermeture du keyguard (déverrouillage).
 *
 * Android 10+ interdit à une application en arrière-plan de démarrer une activité
 * (ex. l'écran de déverrouillage). Si l'app n'est pas visible et ne dispose pas de
 * l'autorisation de superposition (SYSTEM_ALERT_WINDOW), on passe par une notification
 * système dont le PendingIntent est autorisé à démarrer l'activité.
 */
object DeviceControl {
    private const val CHANNEL_REMOTE = "kimobile_remote"
    private const val NOTIF_UNLOCK = 4101

    fun adminComponent(context: Context): ComponentName =
        ComponentName(context, KiDeviceAdminReceiver::class.java)

    fun isAdminActive(context: Context): Boolean {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return false
        return dpm.isAdminActive(adminComponent(context))
    }

    /**
     * Vrai si l'app peut démarrer une activité directement depuis l'état courant :
     * activité visible, ou autorisation « Afficher par-dessus les autres applis ».
     */
    fun canStartActivityFromBackground(context: Context): Boolean =
        AppVisibility.foreground || Settings.canDrawOverlays(context)

    /** Verrouille l'écran immédiatement. Retourne (succès, message d'erreur). */
    fun lock(context: Context): Pair<Boolean, String?> {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            ?: return Pair(false, "Service d'administration d'appareil indisponible")
        if (!dpm.isAdminActive(adminComponent(context))) {
            return Pair(
                false,
                "Administration de l'appareil non activée sur le téléphone " +
                    "(bouton « Activer le verrouillage à distance » dans l'application Android).",
            )
        }
        return try {
            dpm.lockNow()
            Pair(true, null)
        } catch (e: SecurityException) {
            val detail = e.message?.take(180)?.let { " ($it)" }.orEmpty()
            Pair(
                false,
                "Permission d'administration d'appareil refusée$detail — " +
                    "réactivez l'administrateur dans l'application Android « Activer le verrouillage à distance ».",
            )
        } catch (e: Exception) {
            Pair(false, e.message ?: "Verrouillage impossible")
        }
    }

    /**
     * Réveille l'écran et demande la fermeture du keyguard.
     *
     * Limite Android : un code PIN / schéma / mot de passe sécurisé ne peut pas être
     * contourné par une application tierce ; le système affiche l'écran de saisie.
     * En l'absence de verrouillage sécurisé (glissement), l'écran est directement déverrouillé.
     */
    fun unlock(context: Context): Pair<Boolean, String?> {
        return try {
            wakeScreen(context)
            val intent = Intent(context, UnlockActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (canStartActivityFromBackground(context)) {
                context.startActivity(intent)
                Pair(true, null)
            } else {
                postUnlockNotification(context, intent)
                Pair(
                    true,
                    "Téléphone en arrière-plan : notification de déverrouillage envoyée, " +
                        "touchez-la sur le téléphone pour réveiller l'écran.",
                )
            }
        } catch (e: Exception) {
            Pair(false, e.message ?: "Déverrouillage impossible")
        }
    }

    /** Réveille brièvement l'écran (utile avant d'afficher le keyguard). */
    fun wakeScreen(context: Context) {
        try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            @Suppress("DEPRECATION")
            val wakeLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                    PowerManager.ACQUIRE_CAUSES_WAKEUP or
                    PowerManager.ON_AFTER_RELEASE,
                "KI-MOBILE:unlock",
            )
            wakeLock.acquire(5_000L)
        } catch (_: Exception) {
            // Certains appareils restreignent les wake locks : sans réveil, l'utilisateur
            // peut quand même allumer l'écran manuellement ; le keyguard reste géré par l'activité.
        }
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_REMOTE) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_REMOTE,
                        "Actions à distance KI-MOBILE",
                        NotificationManager.IMPORTANCE_HIGH,
                    ),
                )
            }
        }
    }

    private fun postUnlockNotification(context: Context, launchIntent: Intent) {
        ensureChannel(context)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pending = PendingIntent.getActivity(context, NOTIF_UNLOCK, launchIntent, flags)
        val notification = NotificationCompat.Builder(context, CHANNEL_REMOTE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Déverrouiller le téléphone")
            .setContentText("Touchez pour réveiller et déverrouiller l'écran.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .addAction(0, "Déverrouiller", pending)
            .build()
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_UNLOCK, notification)
    }
}
