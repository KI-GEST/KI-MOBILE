package com.kimobile.app.pairing

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper

/**
 * Découvre un PC KI-MOBILE qui annonce une offre d'appairage locale (code + empreinte) en mDNS.
 * Utilisé pour l'appairage automatique quand l'APK est ouvert sur le même réseau : équivalent
 * à scanner le QR code, sans saisie manuelle. L'identité est ensuite vérifiée par l'empreinte TLS.
 */
class PcOfferDiscovery(
    context: Context,
    private val onOffer: (target: PcTarget, code: String, expiresAtMs: Long) -> Unit,
) {
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val main = Handler(Looper.getMainLooper())
    private var discovering = false
    private var reported = false

    private val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) = Unit
        override fun onServiceFound(info: NsdServiceInfo) {
            if (info.serviceType.contains("_kimobile._tcp")) resolve(info)
        }
        override fun onServiceLost(info: NsdServiceInfo) = Unit
        override fun onDiscoveryStopped(serviceType: String) { discovering = false }
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { discovering = false }
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
    }

    fun start() {
        if (discovering) return
        reported = false
        discovering = true
        try {
            nsd.discoverServices("_kimobile._tcp", NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {
            discovering = false
        }
    }

    fun stop() {
        if (!discovering) return
        try {
            nsd.stopServiceDiscovery(listener)
        } catch (_: Exception) {
            discovering = false
        }
    }

    @Suppress("DEPRECATION")
    private fun resolve(info: NsdServiceInfo) {
        try {
            nsd.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
                override fun onServiceResolved(resolved: NsdServiceInfo) {
                    val fp = resolved.attributes["fp"]?.toString(Charsets.UTF_8)?.lowercase() ?: return
                    val code = resolved.attributes["code"]?.toString(Charsets.UTF_8) ?: return
                    val exp = resolved.attributes["exp"]?.toString(Charsets.UTF_8)?.toLongOrNull() ?: return
                    val host = resolved.host?.hostAddress ?: return
                    if (!Regex("^[0-9a-f]{64}$").matches(fp)) return
                    if (!Regex("^\\d{6}$").matches(code)) return
                    if (exp <= System.currentTimeMillis()) return
                    main.post {
                        if (!reported) {
                            reported = true
                            stop()
                            onOffer(PcTarget(host, resolved.port, fp), code, exp)
                        }
                    }
                }
            })
        } catch (_: Exception) {
            // resolve déjà en cours sur certains appareils
        }
    }
}
