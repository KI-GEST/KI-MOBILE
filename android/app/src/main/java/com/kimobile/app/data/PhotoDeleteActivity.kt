package com.kimobile.app.data

import android.app.Activity
import android.app.RecoverableSecurityException
import android.content.ContentUris
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import com.kimobile.app.protocol.Message

/**
 * Relais transparent pour supprimer une photo du MediaStore.
 *
 * Sur Android 11+ (API 30+), une application ne peut pas supprimer directement
 * un média créé par une autre application : MediaStore.createDeleteRequest()
 * affiche la confirmation système, puis le résultat est renvoyé au PC avec la
 * liste des photos mise à jour.
 */
class PhotoDeleteActivity : Activity() {
    companion object {
        const val EXTRA_ID = "photo_id"
        private const val REQ_DELETE = 4401
    }

    private var photoId: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        photoId = intent?.getStringExtra(EXTRA_ID).orEmpty()
        val id = photoId.toLongOrNull()
        if (id == null) {
            finishWith(false, "Identifiant de photo invalide")
            return
        }
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                val request = MediaStore.createDeleteRequest(contentResolver, listOf(uri))
                startIntentSenderForResult(request.intentSender, REQ_DELETE, null, 0, 0, 0)
            } catch (e: Exception) {
                finishWith(false, e.message ?: "Demande de suppression impossible")
            }
        } else {
            try {
                val deleted = contentResolver.delete(uri, null) > 0
                finishWith(deleted, if (deleted) null else "Suppression refusée par Android")
            } catch (e: RecoverableSecurityException) {
                try {
                    startIntentSenderForResult(e.userAction.actionIntent.intentSender, REQ_DELETE, null, 0, 0, 0)
                } catch (ex: Exception) {
                    finishWith(false, ex.message ?: "Confirmation de suppression impossible")
                }
            } catch (e: Exception) {
                finishWith(false, e.message ?: "Suppression impossible")
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_DELETE) {
            val ok = resultCode == RESULT_OK
            finishWith(ok, if (ok) null else "Suppression annulée ou refusée sur le téléphone")
        }
    }

    private fun finishWith(ok: Boolean, error: String?) {
        if (ok) DataBridge.sendPhotos(this)
        DataBridge.sendMessage(Message.PhotosDeleteResult(id = photoId, ok = ok, error = error))
        finish()
    }
}
