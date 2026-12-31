package com.kimobile.app.files

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import com.kimobile.app.protocol.FILE_CHUNK_SIZE
import com.kimobile.app.protocol.MAX_FILE_SIZE
import com.kimobile.app.protocol.FileEntry
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode
import com.kimobile.app.protocol.sanitizeFileName
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Transferts de fichiers bidirectionnels sur la session wss déjà appairée.
 * Chaque proposition exige une acceptation explicite du destinataire, et l'empreinte
 * SHA-256 est vérifiée avant l'écriture du fichier.
 */
object FileBridge {
    @Volatile
    var sender: ((String) -> Boolean)? = null

    /** Appelée quand le PC propose un fichier : l'UI doit demander confirmation. */
    @Volatile
    var onOffer: ((Message.FileOffer) -> Unit)? = null

    /** Message de progression ou de résultat à afficher dans l'UI. */
    @Volatile
    var onStatus: ((String) -> Unit)? = null

    private var incoming: Incoming? = null
    private var outgoing: Outgoing? = null
    private val random = SecureRandom()

    private class Incoming(val offer: Message.FileOffer) {
        val chunks = mutableListOf<ByteArray>()
        var received = 0L
    }

    private class Outgoing(val offer: Message.FileOffer, val data: ByteArray)

    private fun send(message: Message): Boolean = sender?.invoke(encode(message)) ?: false

    private fun status(text: String) {
        onStatus?.invoke(text)
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun nextId(): Long = (random.nextInt(Int.MAX_VALUE)).toLong() + 1

    fun needsWritePermission(context: Context): Boolean =
        Build.VERSION.SDK_INT < 29 &&
            context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED

    /** Prépare l'envoi d'un fichier choisi via l'Intent du système. */
    @Synchronized
    fun pickAndSend(context: Context, uri: Uri) {
        var name = "fichier"
        var size = -1L
        context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (cursor.moveToFirst()) {
                if (nameIdx >= 0) name = cursor.getString(nameIdx) ?: name
                if (sizeIdx >= 0) size = cursor.getLong(sizeIdx)
            }
        }
        if (size > MAX_FILE_SIZE) {
            status("Fichier trop volumineux (limite : 25 Mio)")
            return
        }
        val bytes = try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    total += read
                    if (total > MAX_FILE_SIZE) throw IllegalArgumentException("Fichier trop volumineux (limite : 25 Mio)")
                    out.write(buffer, 0, read)
                }
                out.toByteArray()
            } ?: throw IllegalArgumentException("Lecture du fichier impossible")
        } catch (e: Exception) {
            status("Impossible de lire le fichier : ${e.message ?: "erreur inconnue"}")
            return
        }
        if (bytes.isEmpty()) {
            status("Fichier vide : envoi impossible")
            return
        }
        val offer = Message.FileOffer(
            id = nextId(),
            name = sanitizeFileName(name),
            size = bytes.size.toLong(),
            mime = (context.contentResolver.getType(uri) ?: "application/octet-stream").take(120),
            sha256 = sha256Hex(bytes),
        )
        outgoing = Outgoing(offer, bytes)
        if (send(Message.FileOffer(offer.id, offer.name, offer.size, offer.mime, offer.sha256))) {
            status("Envoi proposé : ${offer.name} (en attente d'acceptation sur le PC)")
        } else {
            outgoing = null
            status("Session fermée : envoi impossible")
        }
    }

    /** Appelée quand le PC accepte ou refuse un envoi initié depuis le téléphone. */
    @Synchronized
    fun onAccept(id: Long, accepted: Boolean) {
        val out = outgoing
        if (out == null || out.offer.id != id) return
        if (!accepted) {
            outgoing = null
            status("Envoi refusé sur le PC : ${out.offer.name}")
            return
        }
        val data = out.data
        val count = (data.size + FILE_CHUNK_SIZE - 1) / FILE_CHUNK_SIZE
        for (seq in 0 until count) {
            if (outgoing !== out) return
            val start = seq * FILE_CHUNK_SIZE
            val slice = data.copyOfRange(start, minOf(start + FILE_CHUNK_SIZE, data.size))
            val encoded = Base64.encodeToString(slice, Base64.NO_WRAP)
            if (!send(Message.FileChunk(out.offer.id, seq.toLong(), encoded))) {
                outgoing = null
                status("Envoi interrompu : ${out.offer.name}")
                return
            }
            status("Envoi de ${out.offer.name} : ${(seq + 1) * 100 / count} %")
        }
        status("Blocs envoyés : ${out.offer.name} (en attente de confirmation)")
    }

    /** Une proposition du PC arrive : l'UI la présente à l'utilisateur. */
    @Synchronized
    fun handleOffer(offer: Message.FileOffer) {
        if (incoming != null) {
            send(Message.FileAccept(offer.id, false))
            status("Un autre transfert est déjà en cours")
            return
        }
        incoming = Incoming(offer)
        onOffer?.invoke(offer)
    }

    /** Réponse de l'utilisateur à une proposition du PC. */
    @Synchronized
    fun respond(id: Long, accepted: Boolean) {
        val inc = incoming
        if (inc == null || inc.offer.id != id) return
        if (!send(Message.FileAccept(id, accepted))) {
            incoming = null
            status("Session fermée : réponse impossible")
            return
        }
        if (!accepted) {
            incoming = null
            status("Réception refusée : ${inc.offer.name}")
        } else {
            status("Réception de ${inc.offer.name}…")
        }
    }

    /** Réassemble les blocs d'un fichier reçu du PC et l'écrit après vérification SHA-256. */
    @Synchronized
    fun onChunk(context: Context, id: Long, seq: Long, encoded: String) {
        val inc = incoming
        if (inc == null || inc.offer.id != id || seq != inc.chunks.size.toLong()) return
        val bytes = try {
            Base64.decode(encoded, Base64.NO_WRAP)
        } catch (e: Exception) {
            return
        }
        if (bytes.isEmpty() || bytes.size > FILE_CHUNK_SIZE || inc.received + bytes.size > inc.offer.size) return
        inc.chunks.add(bytes)
        inc.received += bytes.size
        val expectedChunks = (inc.offer.size + FILE_CHUNK_SIZE - 1) / FILE_CHUNK_SIZE
        status("Réception de ${inc.offer.name} : ${inc.chunks.size * 100 / expectedChunks} %")
        if (inc.chunks.size < expectedChunks || inc.received != inc.offer.size) return

        incoming = null
        val content = inc.chunks.fold(ByteArrayOutputStream()) { acc, part -> acc.apply { write(part) } }.toByteArray()
        if (sha256Hex(content) != inc.offer.sha256) {
            val error = "empreinte SHA-256 incorrecte"
            send(Message.FileResult(id, false, error))
            status("Échec de ${inc.offer.name} : $error")
            return
        }
        val where = try {
            saveToDownloads(context, inc.offer.name, content)
        } catch (e: Exception) {
            val error = e.message ?: "écriture impossible"
            send(Message.FileResult(id, false, error))
            status("Échec de ${inc.offer.name} : $error")
            return
        }
        send(Message.FileResult(id, true))
        status("Fichier reçu : ${inc.offer.name} → $where")
    }

    /** Résultat envoyé par le PC pour un envoi du téléphone. */
    @Synchronized
    fun onResult(id: Long, ok: Boolean, error: String?) {
        if (outgoing?.offer?.id == id) {
            val name = outgoing?.offer?.name.orEmpty()
            outgoing = null
            status(if (ok) "Fichier confirmé sur le PC : $name" else "Échec de $name : ${error ?: "erreur inconnue"}")
        } else if (incoming?.offer?.id == id) {
            incoming = null
            status("Transfert refusé : ${error ?: "erreur inconnue"}")
        }
    }

    /** Annulation de l'une ou l'autre partie. */
    @Synchronized
    fun onCancel(id: Long, reason: String) {
        if (outgoing?.offer?.id == id) outgoing = null
        if (incoming?.offer?.id == id) incoming = null
        status("Transfert annulé : $reason")
    }

    @Synchronized
    fun reset() {
        incoming = null
        outgoing = null
    }

    /** Liste les fichiers/dossiers du stockage externe (racine /storage/emulated/0). */
    fun listFiles(context: Context) {
        val items = mutableListOf<FileEntry>()
        val root = Environment.getExternalStorageDirectory()
        if (root == null) {
            send(Message.FilesList(items))
            return
        }
        collectFileEntries(root, items, 0)
        send(Message.FilesList(items))
    }

    private fun collectFileEntries(dir: File, out: MutableList<FileEntry>, depth: Int) {
        if (depth > 8 || out.size > 500) return
        val children = dir.listFiles() ?: return
        for (child in children) {
            out.add(
                FileEntry(
                    path = child.absolutePath,
                    name = child.name,
                    size = if (child.isFile) child.length() else 0L,
                    is_dir = child.isDirectory,
                )
            )
            if (child.isDirectory) collectFileEntries(child, out, depth + 1)
        }
    }

    /** Supprime un fichier/dossier sur le téléphone (demande du PC). */
    fun deleteFile(context: Context, path: String) {
        val target = File(path)
        val ok = if (target.isDirectory) {
            deleteRecursively(target)
            !target.exists()
        } else {
            target.delete()
        }
        send(Message.FilesDeleteResult(ok = ok, error = if (ok) null else "Suppression refusée"))
    }

    private fun deleteRecursively(file: File) {
        val children = file.listFiles()
        if (children != null) for (child in children) deleteRecursively(child)
        file.delete()
    }

    /** Enregistre dans Téléchargements/KI-MOBILE (MediaStore sur Android 10+, chemin public avant). */
    private fun saveToDownloads(context: Context, name: String, bytes: ByteArray): String {
        val safe = sanitizeFileName(name)
        return if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safe)
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/KI-MOBILE")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Impossible de créer le fichier dans Téléchargements")
            try {
                context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    ?: throw IllegalStateException("Impossible d'écrire le fichier")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                context.contentResolver.update(uri, values, null, null)
                "Téléchargements/KI-MOBILE/$safe"
            } catch (e: Exception) {
                context.contentResolver.delete(uri, null, null)
                throw e
            }
        } else {
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "KI-MOBILE")
            if (!dir.exists() && !dir.mkdirs()) throw IllegalStateException("Impossible de créer $dir")
            var target = File(dir, safe)
            var suffix = 1
            while (target.exists()) {
                val ext = safe.substringAfterLast('.', "")
                val base = if (ext.isEmpty()) safe else safe.removeSuffix(".$ext")
                target = File(dir, if (ext.isEmpty()) "$base-$suffix" else "$base-$suffix.$ext")
                suffix++
            }
            target.writeBytes(bytes)
            target.absolutePath
        }
    }
}
