package com.kimobile.app.data

import android.Manifest
import android.content.ContentProviderOperation
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayOutputStream
import com.kimobile.app.protocol.CalendarEventInfo
import com.kimobile.app.protocol.ContactInfo
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.PhotoInfo
import com.kimobile.app.protocol.encode

/** Répond aux demandes du PC pour contacts/agenda/photos (données réelles, avec permission). */
object DataBridge {
    /** Dimension maximale des images envoyées pour affichage (le téléphone transcode en JPEG). */
    private const val MAX_PHOTO_DIM = 2560

    @Volatile
    var sender: ((String) -> Boolean)? = null

    private fun send(message: Message): Boolean = sender?.invoke(encode(message)) ?: false

    /** Envoie un message au PC depuis un relais (activité de suppression, etc.). */
    fun sendMessage(message: Message): Boolean = send(message)

    fun hasContacts(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

    fun hasCalendar(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun hasPhotos(context: Context): Boolean {
        val perm = if (android.os.Build.VERSION.SDK_INT >= 33)
            Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE
        return context.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED
    }

    fun sendContacts(context: Context) {
        if (!hasContacts(context)) {
            send(Message.ContactsList(emptyList()))
            return
        }
        val items = mutableListOf<ContactInfo>()
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(
                ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER,
            ),
            null, null,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
        )?.use { c ->
            val idI = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
            val nameI = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numI = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            while (c.moveToNext()) {
                items += ContactInfo(
                    id = if (idI >= 0) c.getString(idI) ?: "" else "",
                    name = if (nameI >= 0) c.getString(nameI) ?: "" else "",
                    phone = if (numI >= 0) c.getString(numI) ?: "" else "",
                )
                if (items.size >= 500) break
            }
        }
        send(Message.ContactsList(items))
    }

    fun sendCalendar(context: Context) {
        if (!hasCalendar(context)) {
            send(Message.CalendarList(emptyList()))
            return
        }
        val items = mutableListOf<CalendarEventInfo>()
        val now = System.currentTimeMillis()
        val selection = "${CalendarContract.Events.DTSTART} >= ?"
        val args = arrayOf((now - 30L * 24 * 3600 * 1000).toString())
        context.contentResolver.query(
            CalendarContract.Events.CONTENT_URI,
            arrayOf(CalendarContract.Events._ID, CalendarContract.Events.TITLE, CalendarContract.Events.DTSTART, CalendarContract.Events.DTEND),
            selection, args,
            CalendarContract.Events.DTSTART + " ASC"
        )?.use { c ->
            val idI = c.getColumnIndex(CalendarContract.Events._ID)
            val tI = c.getColumnIndex(CalendarContract.Events.TITLE)
            val sI = c.getColumnIndex(CalendarContract.Events.DTSTART)
            val eI = c.getColumnIndex(CalendarContract.Events.DTEND)
            while (c.moveToNext()) {
                items += CalendarEventInfo(
                    id = if (idI >= 0) c.getString(idI) ?: "" else "",
                    title = if (tI >= 0) c.getString(tI) ?: "" else "",
                    start_ms = if (sI >= 0) c.getLong(sI) else 0L,
                    end_ms = if (eI >= 0) c.getLong(eI) else 0L,
                )
                if (items.size >= 500) break
            }
        }
        send(Message.CalendarList(items))
    }

    fun sendPhotos(context: Context) {
        if (!hasPhotos(context)) {
            send(Message.PhotosList(emptyList()))
            return
        }
        val items = mutableListOf<PhotoInfo>()
        context.contentResolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.DATE_TAKEN, MediaStore.Images.Media.SIZE),
            null, null,
            MediaStore.Images.Media.DATE_TAKEN + " DESC"
        )?.use { c ->
            val idI = c.getColumnIndex(MediaStore.Images.Media._ID)
            val nI = c.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME)
            val dI = c.getColumnIndex(MediaStore.Images.Media.DATE_TAKEN)
            val sI = c.getColumnIndex(MediaStore.Images.Media.SIZE)
            while (c.moveToNext()) {
                val id = if (idI >= 0) c.getString(idI) ?: "" else ""
                val name = if (nI >= 0) c.getString(nI) ?: "" else ""
                val dateMs = if (dI >= 0) c.getLong(dI) else 0L
                val size = if (sI >= 0) c.getLong(sI) else 0L
                val thumb = loadThumb(context, id)
                items += PhotoInfo(id = id, name = name, date_ms = dateMs, size = size, thumb = thumb)
                if (items.size >= 500) break
            }
        }
        send(Message.PhotosList(items))
    }

    private fun loadThumb(context: Context, id: String): String? {
        return try {
            val uri = android.content.ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toLongOrNull() ?: return null)
            val bitmap: Bitmap = if (Build.VERSION.SDK_INT >= 29) {
                context.contentResolver.loadThumbnail(uri, Size(128, 128), null)
            } else {
                @Suppress("DEPRECATION")
                MediaStore.Images.Thumbnails.getThumbnail(context.contentResolver, id.toLong(), MediaStore.Images.Thumbnails.MINI_KIND, null)
            } ?: return null
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 60, out)
            bitmap.recycle()
            Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    fun addContact(context: Context, name: String, phone: String) {
        val canWrite = context.checkSelfPermission(Manifest.permission.WRITE_CONTACTS) == PackageManager.PERMISSION_GRANTED
        if (!canWrite) {
            send(Message.ContactAddResult(ok = false, error = "Permission WRITE_CONTACTS manquante"))
            return
        }
        try {
            val ops = ArrayList<ContentProviderOperation>()
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.RawContacts.CONTENT_URI)
                    .withValue(ContactsContract.RawContacts.ACCOUNT_TYPE, null)
                    .withValue(ContactsContract.RawContacts.ACCOUNT_NAME, null)
                    .build()
            )
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE)
                    .withValue(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, name)
                    .build()
            )
            ops.add(
                ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                    .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                    .withValue(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
                    .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, phone)
                    .withValue(ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE)
                    .build()
            )
            context.contentResolver.applyBatch(ContactsContract.AUTHORITY, ops)
            send(Message.ContactAddResult(ok = true))
            sendContacts(context)
        } catch (e: Exception) {
            send(Message.ContactAddResult(ok = false, error = e.message))
        }
    }

    /** Envoie l'image complète d'une photo (base64) au PC. */
    fun sendPhoto(context: Context, id: String) {
        val uri = android.content.ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toLongOrNull() ?: return)
        val bytes = try {
            context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        } catch (_: Exception) {
            null
        } ?: return
        val mime = guessMime(bytes)
        // Le navigateur (Chromium) n'affiche pas HEIC/HEIF : on transcode en JPEG côté téléphone.
        val displayable = mime == "image/jpeg" || mime == "image/png"
        if (displayable) {
            send(Message.PhotoData(id = id, mime = mime, data = Base64.encodeToString(bytes, Base64.NO_WRAP)))
            return
        }
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        if (decoded == null) {
            // Décodage impossible sur cet appareil : on envoie l'original (téléchargement possible).
            send(Message.PhotoData(id = id, mime = mime, data = Base64.encodeToString(bytes, Base64.NO_WRAP)))
            return
        }
        // BitmapFactory ignore l'orientation EXIF (notamment sur les HEIC) : on applique
        // la rotation avant le transcodage JPEG pour que la photo s'affiche droite sur le PC.
        val oriented = applyExifOrientation(context, uri, decoded)
        val scaled = scaleDown(oriented, MAX_PHOTO_DIM)
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        if (scaled !== oriented) scaled.recycle()
        if (oriented !== decoded) oriented.recycle()
        decoded.recycle()
        send(Message.PhotoData(id = id, mime = "image/jpeg", data = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)))
    }

    /** Applique la rotation EXIF (1/3/6/8) d'une image décodée sans tenir compte de l'orientation. */
    private fun applyExifOrientation(context: Context, uri: Uri, bitmap: Bitmap): Bitmap {
        return try {
            val input = context.contentResolver.openInputStream(uri) ?: return bitmap
            val exif = input.use { ExifInterface(it) }
            val degrees = when (exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> return bitmap
            }
            val matrix = Matrix().apply { postRotate(degrees) }
            val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            if (rotated !== bitmap) bitmap.recycle()
            rotated
        } catch (_: Exception) {
            bitmap
        }
    }

    /** Réduit une image trop grande (le flux reste borné mémoire). */
    private fun scaleDown(bitmap: Bitmap, maxDim: Int): Bitmap {
        val longest = maxOf(bitmap.width, bitmap.height)
        if (longest <= maxDim) return bitmap
        val ratio = maxDim.toFloat() / longest
        val width = (bitmap.width * ratio).toInt().coerceAtLeast(1)
        val height = (bitmap.height * ratio).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(bitmap, width, height, true)
    }

    /**
     * Demande la suppression d'une photo via une activité relais : sur Android 11+,
     * ContentResolver.delete échoue sur les médias d'autres applications et il faut passer
     * par MediaStore.createDeleteRequest (confirmation système), puis renvoyer le résultat au PC.
     */
    fun deletePhoto(context: Context, id: String) {
        if (id.toLongOrNull() == null) {
            send(Message.PhotosDeleteResult(id = id, ok = false, error = "Identifiant de photo invalide"))
            return
        }
        val intent = Intent(context, PhotoDeleteActivity::class.java)
            .putExtra(PhotoDeleteActivity.EXTRA_ID, id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (e: Exception) {
            send(Message.PhotosDeleteResult(id = id, ok = false, error = e.message ?: "Suppression impossible"))
        }
    }

    private fun guessMime(bytes: ByteArray): String = when {
        bytes.size > 3 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() -> "image/jpeg"
        bytes.size > 3 && bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() && bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte() -> "image/png"
        bytes.size > 11 && String(bytes, 4, 4) == "ftyp" -> when (String(bytes, 8, 4)) {
            "avif", "avis" -> "image/avif"
            else -> "image/heic"
        }
        bytes.size > 11 && String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WEBP" -> "image/webp"
        bytes.size > 5 && String(bytes, 0, 4) == "GIF8" -> "image/gif"
        else -> "image/png"
    }
}
