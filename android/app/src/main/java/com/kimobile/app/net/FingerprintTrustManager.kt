package com.kimobile.app.net

import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/**
 * N'accepte que le certificat dont l'empreinte SHA-256 correspond à celle du QR code.
 * Le certificat du PC est auto-signé : aucune autorité de certification n'entre en jeu.
 */
class FingerprintTrustManager(private val expectedFingerprint: String) : X509TrustManager {

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        val leaf = chain?.firstOrNull() ?: throw CertificateException("certificat absent")
        if (sha256Hex(leaf.encoded) != expectedFingerprint.lowercase()) {
            throw CertificateException("empreinte du certificat inattendue")
        }
    }

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        throw CertificateException("authentification client non prise en charge")
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

fun pinnedSslContext(trustManager: FingerprintTrustManager): SSLContext =
    SSLContext.getInstance("TLS").apply { init(null, arrayOf(trustManager), null) }

fun sha256Hex(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
