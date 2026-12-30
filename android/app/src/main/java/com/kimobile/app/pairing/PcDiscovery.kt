package com.kimobile.app.pairing

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper

/**
 * Cherche le PC sur le réseau local (service _kimobile._tcp).
 * Un PC n'est retenu que si son empreinte annoncée correspond à celle mémorisée :
 * la découverte fournit une adresse, elle ne garantit pas l'identité du PC.
 */
class PcDiscovery(
    context: Context,
    private val expectedFingerprint: String,
    private val onFound: (host: String, port: Int) -> Unit,
) {
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val main = Handler(Looper.getMainLooper())
    private var found = false
    private var discovering = false

    private val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) = Unit

        override fun onServiceFound(info: NsdServiceInfo) {
            if (info.serviceType.contains("_kimobile._tcp")) resolve(info)
        }

        override fun onServiceLost(info: NsdServiceInfo) = Unit

        override fun onDiscoveryStopped(serviceType: String) {
            discovering = false
        }

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
            discovering = false
        }

        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
    }

    fun start() {
        if (discovering) return
        discovering = true
        nsd.discoverServices("_kimobile._tcp", NsdManager.PROTOCOL_DNS_SD, listener)
    }

    fun stop() {
        if (!discovering) return
        try {
            nsd.stopServiceDiscovery(listener)
        } catch (e: IllegalArgumentException) {
            discovering = false
        }
    }

    @Suppress("DEPRECATION")
    private fun resolve(info: NsdServiceInfo) {
        nsd.resolveService(info, object : NsdManager.ResolveListener {
            override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit

            override fun onServiceResolved(resolved: NsdServiceInfo) {
                val fingerprint = resolved.attributes["fp"]?.toString(Charsets.UTF_8)?.lowercase()
                // L'adresse brute est mémorisée ; PairingClient ajoute les crochets si c'est une IPv6.
                val host = resolved.host?.hostAddress ?: return
                if (fingerprint != expectedFingerprint.lowercase()) return
                main.post {
                    if (!found) {
                        found = true
                        stop()
                        onFound(host, resolved.port)
                    }
                }
            }
        })
    }
}
