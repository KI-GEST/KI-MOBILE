package com.kimobile.app.pairing

import android.content.Context
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode

/**
 * Lance le scanner de QR code fourni par Google Play services.
 * Il s'ouvre dans sa propre interface : aucune permission caméra n'est demandée par l'application.
 */
fun scanPairingQr(
    context: Context,
    onOffer: (PairingOffer) -> Unit,
    onError: (String) -> Unit,
) {
    val options = GmsBarcodeScannerOptions.Builder()
        .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
        .build()

    GmsBarcodeScanning.getClient(context, options)
        .startScan()
        .addOnSuccessListener { barcode ->
            val raw = barcode.rawValue
            if (raw == null) {
                onError("QR code illisible")
                return@addOnSuccessListener
            }
            try {
                onOffer(PairingOffer.fromUri(raw))
            } catch (e: PairingException) {
                onError(e.message ?: "QR code invalide")
            }
        }
        .addOnCanceledListener { onError("Scan annulé") }
        .addOnFailureListener { onError("Scan impossible : ${it.message}") }
}
