package com.kimobile.app.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode
import kotlin.math.abs

/**
 * Localisation GPS à la demande (et suivi périodique optionnel) pilotée par le PC.
 *
 * Utilise uniquement `LocationManager` (aucune dépendance aux Google Play Services).
 * Chaque position est corrélée par `id` et renvoyée sur la session TLS existante.
 * Aucun historique de position n'est conservé côté téléphone.
 */
object LocationBridge {
    private const val MAX_FIX_AGE_MS = 60_000L
    private const val GPS_TIMEOUT_MS = 25_000L
    private const val NETWORK_TIMEOUT_MS = 10_000L
    private const val MAX_INTERVAL_SEC = 3_600

    private val mainHandler = Handler(Looper.getMainLooper())
    private var thread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var activeFix: ActiveFix? = null

    @Volatile private var watching = false
    private var intervalMs = 300_000L
    private var watchRunnable: Runnable? = null
    private var lastSender: ((String) -> Boolean)? = null
    private var lastLocating: ((Boolean) -> Unit)? = null
    private var watchId = 1L

    fun hasPermission(context: Context): Boolean {
        val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    fun hasFinePermission(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun isLocationEnabled(context: Context): Boolean {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        return try {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        } catch (_: Exception) {
            false
        }
    }

    private fun worker(): Handler {
        thread?.let { if (it.isAlive) return Handler(it.looper) }
        val t = HandlerThread("kimobile-location")
        t.start()
        thread = t
        return Handler(t.looper)
    }

    /** Lance une prise de position unique. Les rappels s'effectuent sur le thread principal. */
    fun request(
        context: Context,
        id: Long,
        sender: (String) -> Boolean,
        onLocatingChange: (Boolean) -> Unit,
        onDone: (() -> Unit)? = null,
    ) {
        mainHandler.post {
            if (activeFix != null) {
                // Une seule prise de position à la fois : conserve le dernier identifiant demandé.
                activeFix?.id = id
                onDone?.invoke()
                return@post
            }
            if (!hasPermission(context)) {
                sender(encode(Message.LocationError(id, "Autorisation de localisation refusée sur le téléphone.")))
                onDone?.invoke()
                return@post
            }
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            if (lm == null) {
                sender(encode(Message.LocationError(id, "Service de localisation indisponible.")))
                onDone?.invoke()
                return@post
            }
            val gpsOn = safeEnabled(lm, LocationManager.GPS_PROVIDER)
            val netOn = safeEnabled(lm, LocationManager.NETWORK_PROVIDER)
            if (!gpsOn && !netOn) {
                sender(encode(Message.LocationError(id, "GPS et localisation réseau désactivés sur le téléphone.")))
                onDone?.invoke()
                return@post
            }

            // Position récente connue : réponse immédiate, sans attendre un nouveau fix GPS.
            val cached = lastKnown(lm, gpsOn, netOn)
            if (cached != null && System.currentTimeMillis() - cached.time <= MAX_FIX_AGE_MS && cached.accuracy <= 150f) {
                sender(encode(cached.toResult(id)))
                onDone?.invoke()
                return@post
            }

            onLocatingChange(true)
            val order = if (gpsOn) listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            else listOf(LocationManager.NETWORK_PROVIDER)
            startFix(context, lm, id, order, 0, sender, onLocatingChange, onDone)
        }
    }

    private fun safeEnabled(lm: LocationManager, provider: String): Boolean = try {
        lm.isProviderEnabled(provider)
    } catch (_: Exception) {
        false
    }

    @SuppressLint("MissingPermission")
    private fun lastKnown(lm: LocationManager, gpsOn: Boolean, netOn: Boolean): Location? {
        val candidates = mutableListOf<Location>()
        if (gpsOn) lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let(candidates::add)
        if (netOn) lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)?.let(candidates::add)
        return candidates.filter { valid(it) }.minByOrNull { it.accuracy }
    }

    private fun valid(loc: Location): Boolean =
        loc.latitude.isFinite() && loc.longitude.isFinite() &&
            abs(loc.latitude) <= 90.0 && abs(loc.longitude) <= 180.0 && loc.accuracy >= 0f

    private fun Location.toResult(id: Long) = Message.LocationResult(
        id = id,
        lat = latitude,
        lon = longitude,
        accuracy_m = accuracy,
        provider = provider ?: "gps",
        timestamp_ms = time,
    )

    @SuppressLint("MissingPermission")
    private fun startFix(
        context: Context,
        lm: LocationManager,
        id: Long,
        providers: List<String>,
        index: Int,
        sender: (String) -> Boolean,
        onLocatingChange: (Boolean) -> Unit,
        onDone: (() -> Unit)?,
    ) {
        if (index >= providers.size) {
            activeFix = null
            onLocatingChange(false)
            sender(encode(Message.LocationError(id, "Aucune position obtenue (signal GPS faible ou intérieur).")))
            onDone?.invoke()
            return
        }
        val provider = providers[index]
        val handler = worker()
        val fix = ActiveFix(id)
        activeFix = fix
        val timeout = if (provider == LocationManager.GPS_PROVIDER) GPS_TIMEOUT_MS else NETWORK_TIMEOUT_MS

        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                mainHandler.post {
                    if (activeFix !== fix) return@post
                    @Suppress("DEPRECATION") lm.removeUpdates(this)
                    fix.timeoutRunnable?.let(mainHandler::removeCallbacks)
                    activeFix = null
                    onLocatingChange(false)
                    if (valid(location)) {
                        sender(encode(location.toResult(fix.id)))
                    } else {
                        sender(encode(Message.LocationError(fix.id, "Position invalide reçue du téléphone.")))
                    }
                    onDone?.invoke()
                }
            }

            @Deprecated("Ancienne méthode conservée pour la compatibilité API 26+")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
            override fun onProviderEnabled(provider: String) = Unit
            override fun onProviderDisabled(provider: String) = Unit
        }

        fix.timeoutRunnable = Runnable {
            mainHandler.post {
                if (activeFix !== fix) return@post
                @Suppress("DEPRECATION") lm.removeUpdates(listener)
                if (index + 1 < providers.size) {
                    activeFix = null
                    startFix(context, lm, fix.id, providers, index + 1, sender, onLocatingChange, onDone)
                } else {
                    activeFix = null
                    onLocatingChange(false)
                    sender(encode(Message.LocationError(fix.id, "Délai dépassé : aucune position GPS obtenue.")))
                    onDone?.invoke()
                }
            }
        }

        try {
            @Suppress("DEPRECATION")
            lm.requestSingleUpdate(provider, listener, handler.looper)
            mainHandler.postDelayed(fix.timeoutRunnable!!, timeout)
        } catch (e: SecurityException) {
            mainHandler.post {
                if (activeFix === fix) activeFix = null
                onLocatingChange(false)
                sender(encode(Message.LocationError(id, "Permission de localisation refusée : ${e.message ?: "erreur système"}")))
                onDone?.invoke()
            }
        }
    }

    /** Active ou désactive le suivi périodique ; l'intervalle est borné entre 60 s et 3600 s. */
    fun setWatch(
        enabled: Boolean,
        intervalSec: Int,
        sender: (String) -> Boolean,
        onLocatingChange: (Boolean) -> Unit,
    ) {
        lastSender = sender
        lastLocating = onLocatingChange
        watching = enabled
        intervalMs = intervalSec.coerceIn(60, MAX_INTERVAL_SEC) * 1_000L
        watchRunnable?.let(mainHandler::removeCallbacks)
        watchRunnable = null
        if (enabled) scheduleNext(sender, onLocatingChange)
    }

    private fun scheduleNext(sender: (String) -> Boolean, onLocatingChange: (Boolean) -> Unit) {
        if (!watching) return
        val task = Runnable {
            if (!watching) return@Runnable
            val context = appContext ?: return@Runnable
            request(context, watchId++, sender, onLocatingChange) {
                // Enchaîne après la fin du fix précédent (jamais de demandes simultanées).
                if (watching) mainHandler.postDelayed({
                    if (watching) scheduleNext(sender, onLocatingChange)
                }, intervalMs)
            }
        }
        watchRunnable = task
        mainHandler.post(task)
    }

    var appContext: Context? = null

    fun stopAll() {
        watching = false
        watchRunnable?.let(mainHandler::removeCallbacks)
        watchRunnable = null
        activeFix?.timeoutRunnable?.let(mainHandler::removeCallbacks)
        activeFix = null
        lastLocating?.invoke(false)
    }

    private class ActiveFix(var id: Long) {
        var timeoutRunnable: Runnable? = null
    }
}
