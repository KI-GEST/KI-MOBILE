package com.kimobile.app.notifications

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode

/** Pont entre le service de notifications et la session ouverte avec le PC. */
object NotificationBridge {
    @Volatile
    var sender: ((String) -> Boolean)? = null

    /** Applications dont le contenu peut être transféré. Vide par défaut : rien ne sort sans autorisation. */
    @Volatile
    var allowed: Set<String> = emptySet()

    /**
     * Vrai : toutes les notifications sont transférées, quelles que soient les applications
     * (les applications différentes d'un téléphone à l'autre restent ainsi couvertes).
     */
    @Volatile
    var all: Boolean = false

    fun publish(message: Message) {
        sender?.invoke(encode(message))
    }
}

/**
 * Transfère au PC les notifications reçues sur le téléphone.
 * Par défaut, seul le nom des applications est signalé ; le contenu n'est envoyé que pour les
 * applications autorisées depuis le PC, ou pour toutes les applications si le PC a activé
 * « toutes les notifications ».
 * Android exige que l'utilisateur active l'accès aux notifications dans les réglages.
 */
class NotificationForwarder : NotificationListenerService() {

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        // Envoie les notifications déjà présentes lorsque l'accès vient d'être accordé.
        publishActive()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        handle(sbn)
    }

    private fun handle(sbn: StatusBarNotification) {
        // Pas de boucle sur les propres notifications, ni sur les notifications persistantes (musique, service).
        if (sbn.packageName == packageName || sbn.isOngoing) return

        val app = appLabel(sbn.packageName)
        NotificationBridge.publish(Message.AppSource(sbn.packageName, app))

        val forwardAll = NotificationBridge.all
        if (!forwardAll && sbn.packageName !in NotificationBridge.allowed) return

        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        if (title.isBlank() && body.isBlank()) return

        NotificationBridge.publish(
            Message.Notification(
                app = app,
                title = title,
                body = body,
                timestamp_ms = sbn.postTime,
                packageName = sbn.packageName,
            ),
        )
    }

    /** Relaie les notifications encore affichées (reconnexion, activation de l'accès). */
    private fun publishActive() {
        try {
            for (sbn in activeNotifications) handle(sbn)
        } catch (_: Exception) {
            // Le service peut ne pas encore être lié.
        }
    }

    private fun appLabel(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
        pkg
    }

    companion object {
        @Volatile
        private var instance: NotificationForwarder? = null

        /** Appelé après l'appairage/reconnexion pour rattraper les notifications déjà affichées. */
        fun replayActive() {
            instance?.publishActive()
        }
    }
}
