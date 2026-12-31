package com.kimobile.app.pairing

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build

/**
 * Annonce la présence de l'APK sur le réseau local (`_kimobile-phone._tcp`).
 * Le PC l'utilise pour détecter que l'application est ouverte et déclencher
 * l'appairage/reconnexion automatique. Aucune donnée sensible n'est publiée.
 */
class PhoneAdvertiser(context: Context) {
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private var registered = false

    private val listener = object : NsdManager.RegistrationListener {
        override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
            registered = true
        }

        override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            registered = false
        }

        override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
            registered = false
        }

        override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            registered = false
        }
    }

    fun start(port: Int = 0) {
        if (registered) return
        val info = NsdServiceInfo().apply {
            serviceName = "KI-MOBILE-Phone-${Build.MODEL ?: "Android"}"
            serviceType = "_kimobile-phone._tcp"
            this.port = if (port > 0) port else 8766
            setAttribute("v", "1")
        }
        try {
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {
            registered = false
        }
    }

    fun stop() {
        if (!registered) return
        try {
            nsd.unregisterService(listener)
        } catch (_: Exception) {
            // déjà désenregistré
        } finally {
            registered = false
        }
    }
}
