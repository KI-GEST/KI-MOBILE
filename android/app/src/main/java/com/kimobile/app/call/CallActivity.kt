package com.kimobile.app.call

import android.os.Bundle
import androidx.activity.ComponentActivity

/**
 * Activité transparente servant de relais pour lancer un appel depuis une notification.
 *
 * Le PendingIntent de notification est envoyé par le système, donc le démarrage de
 * cette activité est autorisé même quand KI-MOBILE est en arrière-plan (restrictions
 * Android 10+). Une fois active, [CallBridge.launchCall] peut démarrer ACTION_CALL.
 */
class CallActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val number = intent?.getStringExtra(CallBridge.EXTRA_NUMBER)
        if (!number.isNullOrBlank()) {
            CallBridge.launchCall(this, number)
        }
        finish()
    }
}
