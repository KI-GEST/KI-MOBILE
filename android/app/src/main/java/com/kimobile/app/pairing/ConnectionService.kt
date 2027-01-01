package com.kimobile.app.pairing

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.kimobile.app.R

/** Maintient le processus vivant pendant la connexion PC↔téléphone (évite coupure en arrière-plan).
 *  Le type `location` n'est ajouté au service de premier plan que lorsque la permission
 *  de localisation est accordée, afin de respecter les restrictions Android 14 (API 34). */
class ConnectionService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.hasExtra(EXTRA_LOCATING) == true) {
            locating = intent.getBooleanExtra(EXTRA_LOCATING, false)
        }
        startForegroundCompat()
        return START_STICKY
    }

    private fun startForegroundCompat() {
        val channelId = "kimobile_connection"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "Connexion KI-MOBILE", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notif: Notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(if (locating) "Localisation en cours" else "KI-MOBILE connecté")
            .setContentText(
                if (locating) "Le PC a demandé la position du téléphone."
                else "La connexion avec le PC reste active."
            )
            .setOngoing(true)
            .build()
        val types = foregroundTypes()
        ServiceCompat.startForeground(this, 1, notif, types)
    }

    private fun foregroundTypes(): Int {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0
        val hasLocation =
            checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or
            (if (hasLocation) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0)
    }

    override fun onDestroy() {
        locating = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        private const val EXTRA_LOCATING = "locating"
        @Volatile private var locating = false

        fun start(context: Context) {
            val i = Intent(context, ConnectionService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i) else context.startService(i)
        }
        fun stop(context: Context) {
            locating = false
            context.stopService(Intent(context, ConnectionService::class.java))
        }
        /** Réactualise les types du service de premier plan après une autorisation de localisation. */
        fun refresh(context: Context, activeLocating: Boolean = locating) {
            locating = activeLocating
            val i = Intent(context, ConnectionService::class.java)
            i.putExtra(EXTRA_LOCATING, activeLocating)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i) else context.startService(i)
        }
    }
}
