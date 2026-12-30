package com.kimobile.app.pairing

import com.kimobile.app.protocol.PROTOCOL_VERSION

/** Miroir de core/src/pairing.rs : lecture et validation de l'URI scanné sur le PC. */
data class PairingOffer(
    val host: String,
    val port: Int,
    val code: String,
    val expiresAtMs: Long,
    val certFingerprint: String,
) {
    fun isExpired(nowMs: Long): Boolean = nowMs >= expiresAtMs

    /** Vérifie le code : refusé si expiré ou différent. */
    fun checkCode(submitted: String, nowMs: Long): Boolean =
        !isExpired(nowMs) && constantTimeEquals(code, submitted)

    companion object {
        const val SCHEME = "kimobile://pair"

        /** Lève [PairingException] avec un message lisible si l'URI est invalide. */
        fun fromUri(uri: String): PairingOffer {
            val sep = uri.indexOf('?')
            if (sep < 0 || uri.substring(0, sep) != SCHEME) throw PairingException("QR code non reconnu")

            val params = uri.substring(sep + 1).split('&').associate { part ->
                val eq = part.indexOf('=')
                if (eq < 0) part to "" else part.substring(0, eq) to part.substring(eq + 1)
            }

            val version = params["v"]?.toIntOrNull() ?: throw PairingException("champ manquant : v")
            if (version != PROTOCOL_VERSION) throw PairingException("version de protocole non prise en charge : $version")

            val host = params["host"] ?: throw PairingException("champ manquant : host")
            if (host.isEmpty() || !host.all { it.isLetterOrDigit() || it == '.' || it == '-' }) {
                throw PairingException("valeur invalide : host")
            }

            val port = params["port"]?.toIntOrNull()?.takeIf { it in 1..65535 }
                ?: throw PairingException("valeur invalide : port")

            val code = params["code"] ?: throw PairingException("champ manquant : code")
            if (code.length != 6 || !code.all { it.isDigit() }) throw PairingException("valeur invalide : code")

            val exp = params["exp"]?.toLongOrNull() ?: throw PairingException("valeur invalide : exp")

            val fp = (params["fp"] ?: throw PairingException("champ manquant : fp")).lowercase()
            if (fp.length != 64 || !fp.all { it in '0'..'9' || it in 'a'..'f' }) {
                throw PairingException("valeur invalide : fp")
            }

            return PairingOffer(host, port, code, exp, fp)
        }
    }
}

class PairingException(message: String) : Exception(message)

private fun constantTimeEquals(a: String, b: String): Boolean {
    if (a.length != b.length) return false
    var diff = 0
    for (i in a.indices) diff = diff or (a[i].code xor b[i].code)
    return diff == 0
}
