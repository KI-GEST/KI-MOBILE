package com.kimobile.app.pairing

import android.content.Context

/** PC déjà appairé, avec le jeton de reconnexion. */
data class PairedPc(val target: PcTarget, val token: String)

/**
 * Mémorise le PC appairé pour les reconnexions automatiques.
 * Le jeton est chiffré avec l'Android Keystore avant d'être enregistré.
 */
object PcStore {
    private const val PREFS = "kimobile_pc"

    fun save(context: Context, pc: PairedPc) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("host", pc.target.host)
            .putInt("port", pc.target.port)
            .putString("fingerprint", pc.target.certFingerprint)
            .putString("token", SecureStore.encrypt(pc.token))
            .apply()
    }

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

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }
}
