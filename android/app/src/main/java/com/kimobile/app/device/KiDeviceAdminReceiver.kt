package com.kimobile.app.device

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
 * Receiver d'administration de l'appareil.
 *
 * Son activation par l'utilisateur (ACTION_ADD_DEVICE_ADMIN) est nécessaire pour
 * que [android.app.admin.DevicePolicyManager.lockNow] fonctionne à distance
 * (commande « lock » du protocole PC ↔ APK). Aucune politique de mot de passe
 * n'est exigée : seul le droit de verrouiller l'appareil est utilisé.
 */
class KiDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Toast.makeText(context, "Verrouillage à distance activé", Toast.LENGTH_SHORT).show()
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        Toast.makeText(context, "Verrouillage à distance désactivé", Toast.LENGTH_SHORT).show()
    }
}
