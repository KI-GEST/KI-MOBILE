package com.kimobile.app.device

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.kimobile.app.protocol.encode

/** Envoie l'état du téléphone au PC à intervalle régulier, tant que la session est ouverte. */
class StatusReporter(
    private val context: Context,
    private val intervalMs: Long = 5_000,
    private val send: (String) -> Boolean,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            send(encode(DeviceStatusReader.read(context)))
            handler.postDelayed(this, intervalMs)
        }
    }

    fun start() {
        handler.removeCallbacks(tick)
        handler.post(tick)
    }

    fun stop() {
        handler.removeCallbacks(tick)
    }
}
