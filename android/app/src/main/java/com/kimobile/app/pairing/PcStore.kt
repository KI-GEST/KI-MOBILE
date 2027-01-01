package com.kimobile.app.pairing

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** PC déjà appairé, avec le jeton de reconnexion. */
data class PairedPc(val target: PcTarget, val token: String)

/**
 * Mémorise le PC appairé pour les reconnexions automatiques.
 * Le jeton est chiffré avec l'Android Keystore avant d'être enregistré.
 *
 * Plusieurs adresses du même PC sont conservées (maison, travail, VPN/Tailscale, nom d'hôte) :
 * l'identité du PC est garantie par l'empreinte TLS épinglée + le jeton, pas par son adresse IP.
 * Quand le PC change de réseau, le téléphone essaie toutes les adresses connues et la découverte
 * locale sans avoir à rescanner le QR code.
 */
object PcStore {
    private const val PREFS = "kimobile_pc"
    private const val MAX_HOSTS = 12

    /** Enregistre (ou promeut en premier) le PC appairé et son adresse actuelle. */
    fun save(context: Context, pc: PairedPc) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val existingFingerprint = prefs.getString("fingerprint", null)
        // L'appairage Bluetooth n'a pas d'empreinte TLS : conserver celle déjà connue (Wi-Fi/LAN).
        val fingerprint = pc.target.certFingerprint.ifBlank { existingFingerprint.orEmpty() }
        val hosts = remembered(context, existingFingerprint).toMutableList()
        val target = pc.target.copy(certFingerprint = fingerprint)
        hosts.remove(target)
        hosts.add(0, target)
        val trimmed = hosts.take(MAX_HOSTS)
        prefs.edit()
            .putString("host", target.host)
            .putInt("port", target.port)
            .putString("fingerprint", fingerprint)
            .putString("token", SecureStore.encrypt(pc.token))
            .putString("hosts", encodeHosts(trimmed))
            .apply()
    }

    /** Ajoute une adresse manuelle (nom d'hôte / IP) sans changer le jeton ni l'empreinte. */
    fun addHost(context: Context, host: String, port: Int): PairedPc? {
        val current = load(context) ?: return null
        val raw = host.trim().trimEnd('.')
        val btMac = BluetoothRfcomm.macFromHost(raw)
        val clean = btMac?.let { BluetoothRfcomm.hostForMac(it) } ?: raw
        if (clean.isEmpty() || (btMac == null && !clean.matches(Regex("^[A-Za-z0-9.-]+$")))) return null
        val target = current.target.copy(host = clean, port = if (btMac != null) 0 else port)
        val updated = current.copy(target = target)
        save(context, updated)
        return updated
    }

    /** Charge le PC appairé. */
    fun load(context: Context): PairedPc? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val host = prefs.getString("host", null) ?: return null
        val fingerprint = prefs.getString("fingerprint", null) ?: return null
        val encryptedToken = prefs.getString("token", null) ?: return null
        val token = try {
            SecureStore.decrypt(encryptedToken)
        } catch (e: Exception) {
            // Clé perdue ou données altérées : il faut scanner à nouveau.
            clear(context)
            return null
        }
        return PairedPc(PcTarget(host, prefs.getInt("port", 0), fingerprint), token)
    }

    /** Toutes les adresses connues pour ce PC, la plus récente en premier. */
    fun candidates(context: Context, current: PairedPc): List<PcTarget> {
        val out = LinkedHashSet<PcTarget>()
        out.add(current.target)
        out.addAll(remembered(context, current.target.certFingerprint.ifBlank { null }))
        return out.toList()
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }

    private fun remembered(context: Context, fallbackFingerprint: String? = null): List<PcTarget> {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val fp = prefs.getString("fingerprint", null) ?: fallbackFingerprint ?: return emptyList()
        val raw = prefs.getString("hosts", null) ?: return emptyList()
        val port = prefs.getInt("port", 8765)
        return try {
            val arr = JSONArray(raw)
            val out = ArrayList<PcTarget>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val h = obj.optString("host", "")
                if (h.isEmpty()) continue
                out.add(PcTarget(h, obj.optInt("port", port), fp))
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun encodeHosts(hosts: List<PcTarget>): String {
        val arr = JSONArray()
        for (t in hosts) {
            arr.put(JSONObject().put("host", t.host).put("port", t.port))
        }
        return arr.toString()
    }
}
