package com.kimobile.app.device

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity

/**
 * Activité transparente qui réveille l'écran et demande au système de fermer le
 * keyguard. Lancée directement (app visible / overlay) ou via la notification de
 * [DeviceControl] (le PendingIntent système est autorisé à démarrer une activité).
 *
 * Sur un appareil protégé par PIN/schéma/mot de passe, [KeyguardManager.requestDismissKeyguard]
 * affiche l'interface de saisie système : le code reste requis (limite de sécurité Android).
 */
class UnlockActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Affiche l'activité au-dessus de l'écran de verrouillage et allume l'écran.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD,
            )
        }
        DeviceControl.wakeScreen(this)

        val keyguard = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        if (keyguard == null) {
            finish()
            return
        }
        keyguard.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() {
                    finish()
                }

                override fun onDismissError() {
                    finish()
                }

                override fun onDismissCancelled() {
                    finish()
                }
            },
        )
        // Garde-fou : ne laisse pas une activité transparente au premier plan.
        window.decorView.postDelayed({ if (!isFinishing) finish() }, 5_000L)
    }
}
