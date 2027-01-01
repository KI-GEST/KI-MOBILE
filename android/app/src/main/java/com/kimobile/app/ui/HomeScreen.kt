package com.kimobile.app.ui

import android.Manifest
import android.database.ContentObserver
import android.content.Intent
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Surface
import androidx.compose.ui.window.Dialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import com.kimobile.app.device.StatusReporter
import com.kimobile.app.device.DeviceControl
import com.kimobile.app.notifications.NotificationBridge
import com.kimobile.app.notifications.NotificationForwarder
import com.kimobile.app.pairing.PairedPc
import com.kimobile.app.pairing.PcDiscovery
import com.kimobile.app.pairing.PcOfferDiscovery
import com.kimobile.app.pairing.PairingAction
import com.kimobile.app.pairing.PairingClient
import com.kimobile.app.pairing.PairingState
import com.kimobile.app.pairing.PcStore
import com.kimobile.app.pairing.ConnectionService
import com.kimobile.app.pairing.PcTarget
import com.kimobile.app.pairing.PhoneAdvertiser
import com.kimobile.app.pairing.BluetoothRfcomm
import com.kimobile.app.pairing.scanPairingQr
import com.kimobile.app.files.FileBridge
import com.kimobile.app.call.CallBridge
import com.kimobile.app.data.DataBridge
import com.kimobile.app.location.LocationBridge
import com.kimobile.app.protocol.Message
import com.kimobile.app.protocol.encode
import com.kimobile.app.sms.SmsBridge
import com.kimobile.app.bluetooth.BluetoothTransfer
import android.bluetooth.BluetoothDevice

private const val RECONNECT_TIMEOUT_MS = 20_000L

@Composable
fun HomeScreen(darkTheme: Boolean = true, onToggleTheme: () -> Unit = {}) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    var state by remember { mutableStateOf<PairingState?>(null) }
    var client by remember { mutableStateOf<PairingClient?>(null) }
    var target by remember { mutableStateOf<PcTarget?>(null) }
    var reporter by remember { mutableStateOf<StatusReporter?>(null) }
    var smsObserver by remember { mutableStateOf<ContentObserver?>(null) }
    var scanError by remember { mutableStateOf<String?>(null) }
    var incomingFile by remember { mutableStateOf<Message.FileOffer?>(null) }
    var fileStatus by remember { mutableStateOf<String?>(null) }
    var btStatus by remember { mutableStateOf<String?>(null) }
    var btDevices by remember { mutableStateOf<List<BluetoothDevice>>(emptyList()) }
    var showBtDevices by remember { mutableStateOf(false) }
    var pendingBtUri by remember { mutableStateOf<Uri?>(null) }
    var pendingFileUri by remember { mutableStateOf<Uri?>(null) }
    var pendingAcceptId by remember { mutableStateOf<Long?>(null) }
    var ringtone by remember { mutableStateOf<Ringtone?>(null) }
    var addressDialog by remember { mutableStateOf(false) }
    var addressInput by remember { mutableStateOf("") }
    var btPairDialog by remember { mutableStateOf(false) }
    var btMacInput by remember { mutableStateOf("") }
    var btChannelInput by remember { mutableStateOf("0") }
    var btCodeInput by remember { mutableStateOf("") }
    var btPairError by remember { mutableStateOf<String?>(null) }
    var usbPairDialog by remember { mutableStateOf(false) }
    var adminActive by remember { mutableStateOf(DeviceControl.isAdminActive(context)) }
    var locationGranted by remember { mutableStateOf(LocationBridge.hasPermission(context)) }
    val locationEnabled = LocationBridge.isLocationEnabled(context)
    var locating by remember { mutableStateOf(false) }
    val locationPermissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        locationGranted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (locationGranted) mainHandler.post { ConnectionService.refresh(context) }
    }
    DisposableEffect(Unit) {
        LocationBridge.appContext = context
        onDispose {
            LocationBridge.stopAll()
            LocationBridge.appContext = null
        }
    }
    val haptic = LocalHapticFeedback.current
    var wasPaired by remember { mutableStateOf(state is PairingState.Paired) }
    LaunchedEffect(state is PairingState.Paired) {
        val pairedNow = state is PairingState.Paired
        if (pairedNow && !wasPaired) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        wasPaired = pairedNow
    }

    // Met à jour l'état d'administration au retour des réglages système.
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
                adminActive = DeviceControl.isAdminActive(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val smsPermissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        if (grants.values.all { it } && SmsBridge.enabled) SmsBridge.sendHistory(context)
    }

    // Annonce la présence de l'APK sur le réseau local pour que le PC le détecte.
    DisposableEffect(Unit) {
        val adv = PhoneAdvertiser(context)
        adv.start()
        onDispose { adv.stop() }
    }
    val notifPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}

    // Affichage automatique des SMS : demande les permissions Android dès le premier lancement.
    LaunchedEffect(Unit) {
        if (!SmsBridge.hasPermissions(context)) {
            smsPermissions.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS))
        }
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    val dataPermissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        if (grants[Manifest.permission.READ_CONTACTS] == true || grants[Manifest.permission.WRITE_CONTACTS] == true) DataBridge.sendContacts(context)
        if (grants[Manifest.permission.READ_CALENDAR] == true) DataBridge.sendCalendar(context)
        val photoGranted = grants[Manifest.permission.READ_MEDIA_IMAGES] == true || grants[Manifest.permission.READ_EXTERNAL_STORAGE] == true
        if (photoGranted) DataBridge.sendPhotos(context)
    }
    val writePermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val uri = pendingFileUri
        val acceptId = pendingAcceptId
        pendingFileUri = null
        pendingAcceptId = null
        if (uri != null) {
            if (granted) FileBridge.pickAndSend(context, uri) else fileStatus = "Permission d'écriture refusée"
        } else if (acceptId != null) {
            if (granted) {
                FileBridge.respond(acceptId, true)
            } else {
                FileBridge.respond(acceptId, false)
                fileStatus = "Permission d'écriture refusée"
            }
        }
    }
    val callPermissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        if (grants[Manifest.permission.READ_PHONE_STATE] == true) {
            mainHandler.post { CallBridge.startWatch(context) }
        }
    }
    var btPermissionAction by remember { mutableStateOf("file") } // "file" | "pair"
    val btPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        val ok = grants[Manifest.permission.BLUETOOTH_CONNECT] == true || android.os.Build.VERSION.SDK_INT < 31
        if (ok) {
            if (btPermissionAction == "pair") {
                btPairError = null
                btMacInput = ""
                btCodeInput = ""
                btPairDialog = true
            } else {
                btDevices = BluetoothTransfer.bondedDevices(context)
                showBtDevices = true
            }
        } else btStatus = "Permission Bluetooth refusée"
    }
    val btFilePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            pendingBtUri = uri
            if (BluetoothTransfer.hasConnectPermission(context)) {
                btDevices = BluetoothTransfer.bondedDevices(context)
                showBtDevices = true
            } else if (android.os.Build.VERSION.SDK_INT >= 31) {
                btPermissionAction = "file"
                btPermission.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
            } else {
                btStatus = "Bluetooth non disponible"
            }
        }
    }

    LaunchedEffect(Unit) {
        BluetoothTransfer.onStatus = { msg -> mainHandler.post { btStatus = msg } }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            if (FileBridge.needsWritePermission(context)) {
                pendingFileUri = uri
                writePermission.launch(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
            } else {
                FileBridge.pickAndSend(context, uri)
            }
        }
    }

    fun connect(newTarget: PcTarget, action: PairingAction, onOutcome: ((PairingState) -> Unit)? = null): PairingClient {
        ConnectionService.start(context)
        client?.close()
        target = newTarget
        FileBridge.onStatus = { text -> mainHandler.post { fileStatus = text } }
        FileBridge.onOffer = { offer -> mainHandler.post { incomingFile = offer } }
        var next: PairingClient? = null
        next = PairingClient(
            context = context,
            target = newTarget,
            action = action,
            onState = { s ->
                mainHandler.post { if (client === next) state = s }
                if (client === next && s !is PairingState.Connecting) onOutcome?.invoke(s)
            },
            onFilter = { allowed ->
                NotificationBridge.allowed = allowed
                mainHandler.post { NotificationForwarder.replayActive() }
            },
            onNotificationAll = { enabled ->
                NotificationBridge.all = enabled
                mainHandler.post { NotificationForwarder.replayActive() }
            },
            onSmsSync = { allowed ->
                SmsBridge.enabled = allowed
                mainHandler.post {
                    if (allowed) {
                        if (SmsBridge.hasPermissions(context)) SmsBridge.sendHistory(context)
                        else smsPermissions.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS))
                    }
                }
            },
            onSendSms = { id, address, body -> SmsBridge.handleSend(context, id, address, body) },
            onFileOffer = { offer -> mainHandler.post { FileBridge.handleOffer(offer) } },
            onFileAccept = { id, accepted -> FileBridge.onAccept(id, accepted) },
            onFileChunk = { id, seq, data -> FileBridge.onChunk(context, id, seq, data) },
            onFileResult = { id, ok, error -> mainHandler.post { FileBridge.onResult(id, ok, error) } },
            onFileCancel = { id, reason -> mainHandler.post { FileBridge.onCancel(id, reason) } },
            onContactsRequest = { DataBridge.sendContacts(context) },
            onContactAdd = { name, phone -> DataBridge.addContact(context, name, phone) },
            onCalendarRequest = { DataBridge.sendCalendar(context) },
            onPhotosRequest = { DataBridge.sendPhotos(context) },
            onPhotoRequest = { id -> DataBridge.sendPhoto(context, id) },
            onPhotosDelete = { id -> DataBridge.deletePhoto(context, id) },
            onFilesRequest = { FileBridge.listFiles(context) },
            onFilesDelete = { path -> FileBridge.deleteFile(context, path) },
            onCallRequest = { id, number -> mainHandler.post { CallBridge.startCall(context, id, number) } },
            onCallControl = { action -> mainHandler.post { CallBridge.control(context, action) } },
            onCaptureRequest = {
                client?.sendRaw(encode(com.kimobile.app.protocol.Message.CaptureResult(ok = false, error = "Capture d’écran non disponible sur cet appareil pour le moment")))
            },
            onLocationRequest = { id ->
                LocationBridge.request(
                    context,
                    id,
                    sender = { text -> next?.sendRaw(text) == true },
                    onLocatingChange = { active ->
                        mainHandler.post { locating = active }
                        ConnectionService.refresh(context, active)
                    },
                )
            },
            onLocationWatch = { enabled, intervalSec ->
                LocationBridge.setWatch(
                    enabled,
                    intervalSec,
                    sender = { text -> next?.sendRaw(text) == true },
                    onLocatingChange = { active ->
                        mainHandler.post { locating = active }
                        ConnectionService.refresh(context, active)
                    },
                )
            },
            onPhoneCommand = { command ->
                mainHandler.post {
                    val result = when (command) {
                        "ring" -> {
                            try {
                                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                                val r = RingtoneManager.getRingtone(context, uri)
                                ringtone?.stop()
                                ringtone = r
                                r?.play()
                                Pair(true, null)
                            } catch (e: Exception) { Pair(false, e.message) }
                        }
                        "stop_ring" -> {
                            ringtone?.stop(); ringtone = null; Pair(true, null)
                        }
                        "lock" -> DeviceControl.lock(context)
                        "unlock" -> DeviceControl.unlock(context)
                        else -> Pair(false, "Commande inconnue")
                    }
                    client?.sendRaw(encode(Message.PhoneCommandResult(command, result.first, result.second)))
                }
            },
        )
        DataBridge.sender = { text -> next?.sendRaw(text) == true }
        client = next
        next?.start()
        return next ?: error("Client de connexion non initialisé")
    }

    /**
     * Reconnecte sans QR code : essaie toutes les adresses mémorisées (maison, travail, VPN,
     * nom d'hôte) et la découverte mDNS locale, avec un délai court par adresse.
     * L'identité reste vérifiée par l'empreinte TLS épinglée et le jeton.
     */
    suspend fun reconnectAuto(saved: PairedPc, preferred: PcTarget? = null) {
        client?.close()
        client = null
        val discovered = java.util.Collections.synchronizedList(mutableListOf<PcTarget>())
        var discovery: PcDiscovery? = null
        discovery = PcDiscovery(context, saved.target.certFingerprint) { host, port ->
            discovered.add(saved.target.copy(host = host, port = port))
        }
        discovery.start()

        val queue = java.util.ArrayDeque<PcTarget>()
        val seen = HashSet<String>()
        fun enqueue(t: PcTarget) {
            if (seen.add("${t.host}:${t.port}")) queue.addLast(t)
        }
        if (preferred != null) enqueue(preferred)
        PcStore.candidates(context, saved).forEach(::enqueue)

        var lastError = "Impossible de joindre le PC"
        var revoked = false
        val deadline = System.currentTimeMillis() + RECONNECT_TIMEOUT_MS
        try {
            while (System.currentTimeMillis() < deadline) {
                synchronized(discovered) {
                    val found = discovered.toList()
                    discovered.clear()
                    found.forEach(::enqueue)
                }
                val next = queue.pollFirst()
                if (next == null) {
                    delay(300)
                    continue
                }
                state = PairingState.Connecting
                val outcome = CompletableDeferred<PairingState>()
                connect(next, PairingAction.Resume(saved.token)) { s -> outcome.complete(s) }
                val result = withTimeoutOrNull(6_000L) { outcome.await() }
                if (result is PairingState.Paired) {
                    PcStore.save(context, PairedPc(next, saved.token))
                    return
                }
                if (result is PairingState.Revoked) {
                    revoked = true
                    break
                }
                if (result is PairingState.Failed) lastError = result.reason
                if (queue.isEmpty()) {
                    // Laisse encore un peu de temps à la découverte mDNS avant d'abandonner.
                    var waited = 0L
                    while (waited < 2_000L && synchronized(discovered) { discovered.isEmpty() }) {
                        delay(200)
                        waited += 200
                    }
                    synchronized(discovered) {
                        val found = discovered.toList()
                        discovered.clear()
                        found.forEach(::enqueue)
                    }
                    if (queue.isEmpty()) break
                }
            }
        } finally {
            discovery.stop()
        }
        if (!revoked) {
            state = PairingState.Failed("$lastError — vérifiez le réseau ou changez l'adresse du PC, ou scannez le QR")
        }
    }

    LaunchedEffect(Unit) {
        val saved: PairedPc = PcStore.load(context) ?: return@LaunchedEffect
        reconnectAuto(saved)
    }

    // Auto-reconnexion / auto-appairage : si l'APK est ouvert, il détecte le PC sur le réseau local.
    LaunchedEffect(state) {
        val current = state
        if (current is PairingState.Connecting || current is PairingState.Paired) return@LaunchedEffect
        val saved = PcStore.load(context)
        if (saved != null) {
            // PC déjà connu : retente automatiquement (changement de réseau, PC relancé, etc.).
            if (current is PairingState.Revoked) return@LaunchedEffect
            delay(8_000)
            if (state is PairingState.Connecting || state is PairingState.Paired) return@LaunchedEffect
            reconnectAuto(saved)
        } else {
            // Aucun PC mémorisé : écoute une offre locale annoncée par le PC (appairage auto, sans QR).
            val found = CompletableDeferred<Triple<PcTarget, String, Long>>()
            val offerDiscovery = PcOfferDiscovery(context) { t, code, exp -> found.complete(Triple(t, code, exp)) }
            offerDiscovery.start()
            try {
                while (state !is PairingState.Paired && PcStore.load(context) == null) {
                    val offer = withTimeoutOrNull(5_000L) { found.await() } ?: continue
                    if (state is PairingState.Connecting || state is PairingState.Paired) break
                    scanError = null
                    connect(offer.first, PairingAction.Pair(offer.second, offer.third))
                    // Laisse le temps à la connexion de se terminer avant de réécouter.
                    delay(4_000)
                    if (state is PairingState.Paired || PcStore.load(context) != null) break
                    // Réarme la découverte pour une éventuelle nouvelle offre.
                    return@LaunchedEffect
                }
            } finally {
                offerDiscovery.stop()
            }
        }
    }

    LaunchedEffect(state) {
        when (state) {
            is PairingState.Paired, is PairingState.Connecting -> ConnectionService.start(context)
            is PairingState.Revoked -> ConnectionService.stop(context)
            else -> if (PcStore.load(context) != null) ConnectionService.start(context) else ConnectionService.stop(context)
        }
        reporter?.stop()
        reporter = null
        smsObserver?.let { SmsBridge.unobserve(context, it) }
        smsObserver = null

        val paired = state as? PairingState.Paired
        if (paired == null) {
            mainHandler.post { CallBridge.stopWatch() }
            return@LaunchedEffect
        }
        paired.token?.let { token -> target?.let { PcStore.save(context, PairedPc(it, token)) } }
        val ws = client ?: return@LaunchedEffect
        NotificationBridge.sender = ws::sendRaw
        NotificationForwarder.replayActive()
        SmsBridge.sender = ws::sendRaw
        FileBridge.sender = ws::sendRaw
        CallBridge.sender = ws::sendRaw
        mainHandler.post { CallBridge.startWatch(context) }
        if (SmsBridge.enabled) {
            if (SmsBridge.hasPermissions(context)) SmsBridge.sendHistory(context)
            else smsPermissions.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS))
            smsObserver = SmsBridge.observe(context, mainHandler)
        }
        reporter = StatusReporter(context, send = ws::sendRaw).also { it.start() }
    }

    DisposableEffect(Unit) {
        onDispose {
            reporter?.stop()
            smsObserver?.let { SmsBridge.unobserve(context, it) }
            NotificationBridge.sender = null
            SmsBridge.sender = null
            SmsBridge.enabled = false
            CallBridge.sender = null
            CallBridge.stopWatch()
            FileBridge.reset()
            DataBridge.sender = null
            BluetoothTransfer.stopServer()
            BluetoothTransfer.onStatus = null
            ringtone?.stop()
            client?.close()
        }
    }
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column {
                        Text(text = "KI-MOBILE", style = MaterialTheme.typography.headlineSmall)
                        Text(text = "Contrôle PC ↔ Android", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
                    }
                    OutlinedButton(onClick = onToggleTheme) { Text(if (darkTheme) "Mode clair" else "Mode sombre") }
                }
                Crossfade(targetState = statusText(state, scanError), animationSpec = tween(220), label = "status") { message ->
                    Text(
                        text = message,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.animateContentSize(animationSpec = tween(220)),
                    )
                }
                if (state is PairingState.Connecting) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(text = "Connexion", style = MaterialTheme.typography.titleMedium)
                Text(text = "Scanne le QR code du PC, ou appaire par Bluetooth (code à 6 chiffres affiché sur le PC) ou par USB (ADB).", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        btPairError = null
                        if (BluetoothRfcomm.hasPermission(context)) {
                            btMacInput = ""
                            btCodeInput = ""
                            btPairDialog = true
                        } else if (android.os.Build.VERSION.SDK_INT >= 31) {
                            btPermissionAction = "pair"
                            btPermission.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
                        } else {
                            scanError = "Permission Bluetooth non accordée"
                        }
                    }, modifier = Modifier.fillMaxWidth()) { Text("Appairer via Bluetooth") }
                    OutlinedButton(onClick = { usbPairDialog = true }, modifier = Modifier.fillMaxWidth()) { Text("Appairer via USB (ADB)") }
                    Button(onClick = {
                        scanPairingQr(
                            context = context,
                            onOffer = { scanned ->
                                scanError = null
                                connect(
                                    PcTarget(scanned.host, scanned.port, scanned.certFingerprint),
                                    PairingAction.Pair(scanned.code, scanned.expiresAtMs),
                                )
                            },
                            onError = { error -> scanError = error },
                        )
                    }, modifier = Modifier.fillMaxWidth()) { Text("Scanner le QR") }
                    OutlinedButton(onClick = {
                        val saved: PairedPc? = PcStore.load(context)
                        if (saved == null) {
                            scanError = "Aucun PC enregistré. Scannez d’abord le QR code."
                        } else {
                            scanError = null
                            scope.launch { reconnectAuto(saved) }
                        }
                    }, modifier = Modifier.fillMaxWidth()) { Text("Reconnecter") }
                    OutlinedButton(onClick = {
                        val saved: PairedPc? = PcStore.load(context)
                        if (saved == null) {
                            scanError = "Aucun PC enregistré. Scannez d’abord le QR code."
                        } else {
                            addressInput = saved.target.host
                            addressDialog = true
                        }
                    }, modifier = Modifier.fillMaxWidth()) { Text("Changer l’adresse du PC") }
                }
            }
        }

        AnimatedVisibility(
            visible = state is PairingState.Paired,
            enter = fadeIn(animationSpec = tween(240)) + expandVertically(animationSpec = spring(dampingRatio = 0.8f, stiffness = 350f)),
            exit = fadeOut(animationSpec = tween(180)) + shrinkVertically(animationSpec = spring(dampingRatio = 0.9f, stiffness = 380f)),
            label = "paired-controls",
        ) {
            fun sendPc(cmd: String) {
                val ok = client?.sendRaw(encode(Message.PcCommand(cmd))) == true
                fileStatus = if (ok) "Commande envoyée : $cmd" else "Non connecté au PC (ouvre/reconnecte la session)"
            }
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(text = "Contrôler le PC", style = MaterialTheme.typography.titleMedium)
                    Text(text = "Commandes envoyées au PC connecté.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
                    Button(onClick = { sendPc("lock") }, modifier = Modifier.fillMaxWidth()) { Text("Verrouiller le PC") }
                    Button(onClick = { sendPc("media_play_pause") }, modifier = Modifier.fillMaxWidth()) { Text("Lecture / Pause") }
                    OutlinedButton(onClick = { sendPc("volume_up") }, modifier = Modifier.fillMaxWidth()) { Text("Volume +") }
                    OutlinedButton(onClick = { sendPc("volume_down") }, modifier = Modifier.fillMaxWidth()) { Text("Volume -") }
                    OutlinedButton(onClick = { sendPc("mute") }, modifier = Modifier.fillMaxWidth()) { Text("Muet") }
                    OutlinedButton(onClick = { sendPc("media_prev") }, modifier = Modifier.fillMaxWidth()) { Text("Piste précédente") }
                    OutlinedButton(onClick = { sendPc("media_next") }, modifier = Modifier.fillMaxWidth()) { Text("Piste suivante") }
                }
            }

            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(text = "Fichiers", style = MaterialTheme.typography.titleMedium)
                    Button(onClick = { filePicker.launch("*/*") }, modifier = Modifier.fillMaxWidth()) { Text("Envoyer un fichier au PC") }
                    fileStatus?.let { Text(text = it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)) }
                }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(text = "Localisation GPS", style = MaterialTheme.typography.titleMedium)
                Crossfade(
                    targetState = when {
                        locating -> "Recherche de position en cours…"
                        !locationGranted -> "Autorisation de localisation non accordée"
                        !locationEnabled -> "GPS et réseau désactivés"
                        else -> "Prête : le PC peut demander votre position"
                    },
                    animationSpec = tween(220),
                    label = "location-status",
                ) { message ->
                    Text(text = message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f))
                }
                if (locating) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                if (!locationGranted) {
                    Button(
                        onClick = {
                            locationPermissions.launch(
                                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                            )
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Autoriser la position précise") }
                }
                if (locationGranted && !locationEnabled) {
                    OutlinedButton(
                        onClick = {
                            try {
                                context.startActivity(Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                            } catch (_: Exception) {
                                // L'utilisateur reviendra dans les réglages ; l'état est relu à la recomposition.
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Activer le GPS dans les réglages") }
                }
                Text(
                    text = "La position n'est envoyée qu'à la demande du PC appairé (ou selon l'intervalle choisi dans le menu Localisation), avec une notification visible sur le téléphone.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f),
                )
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(text = "Autorisations", style = MaterialTheme.typography.titleMedium)
                OutlinedButton(onClick = { context.startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")) }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser l’accès aux notifications (lecture)") }
                OutlinedButton(onClick = {
                    if (android.os.Build.VERSION.SDK_INT >= 33) notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    else context.startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
                }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser les notifications Android (affichage)") }
                OutlinedButton(onClick = { smsPermissions.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS)) }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser les SMS") }
                OutlinedButton(onClick = {
                    val perms = mutableListOf(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS, Manifest.permission.READ_CALENDAR)
                    if (android.os.Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.READ_MEDIA_IMAGES else perms += Manifest.permission.READ_EXTERNAL_STORAGE
                    dataPermissions.launch(perms.toTypedArray())
                }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser contacts / agenda / photos") }
                OutlinedButton(onClick = {
                    callPermissions.launch(
                        arrayOf(
                            Manifest.permission.CALL_PHONE,
                            Manifest.permission.READ_PHONE_STATE,
                            Manifest.permission.READ_CALL_LOG,
                            Manifest.permission.ANSWER_PHONE_CALLS,
                            "android.permission.END_CALLS",
                        )
                    )
                }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser les appels") }
                OutlinedButton(onClick = {
                    try {
                        val adminIntent = Intent(android.app.admin.DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                            putExtra(
                                android.app.admin.DevicePolicyManager.EXTRA_DEVICE_ADMIN,
                                DeviceControl.adminComponent(context),
                            )
                            putExtra(
                                android.app.admin.DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                                "Permet de verrouiller le téléphone à distance depuis le PC (bouton Verrouiller).",
                            )
                        }
                        context.startActivity(adminIntent)
                    } catch (e: Exception) {
                        fileStatus = "Activation admin impossible : ${e.message}"
                    }
                }, modifier = Modifier.fillMaxWidth()) {
                    Text(if (adminActive) "Verrouillage à distance : activé ✓ (réactiver)" else "Activer le verrouillage à distance (admin)")
                }
                OutlinedButton(onClick = {
                    try {
                        val overlayIntent = Intent(
                            android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:${context.packageName}"),
                        )
                        context.startActivity(overlayIntent)
                    } catch (_: Exception) {
                        context.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS))
                    }
                }, modifier = Modifier.fillMaxWidth()) {
                    Text("Superposition / arrière-plan (appels et verrouillage fiables)")
                }
                Text(
                    text = "Le verrouillage à distance nécessite l’activation administrateur. Le déverrouillage d’un code PIN reste soumis à la saisie du code sur le téléphone (limite Android).",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f),
                )
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(text = "Bluetooth (base transfert)", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "Base Android RFCOMM : réception de fichier Bluetooth ou envoi vers un appareil déjà appairé. Le transfert complet PC↔téléphone sera branché quand le canal PC sera disponible.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = {
                        if (BluetoothTransfer.hasConnectPermission(context)) BluetoothTransfer.startServer(context)
                        else if (android.os.Build.VERSION.SDK_INT >= 31) btPermission.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
                        else BluetoothTransfer.startServer(context)
                    }, modifier = Modifier.weight(1f)) { Text("Recevoir") }
                    OutlinedButton(onClick = { BluetoothTransfer.stopServer(); btStatus = "Réception Bluetooth arrêtée" }, modifier = Modifier.weight(1f)) { Text("Arrêter") }
                }
                OutlinedButton(onClick = { btFilePicker.launch("*/*") }, modifier = Modifier.fillMaxWidth()) { Text("Envoyer un fichier en Bluetooth") }
                OutlinedButton(onClick = { context.startActivity(Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS)) }, modifier = Modifier.fillMaxWidth()) { Text("Ouvrir les réglages Bluetooth") }
                btStatus?.let { Text(text = it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)) }
            }
        }

        incomingFile?.let { offer ->
            AlertDialog(
                onDismissRequest = {
                    FileBridge.respond(offer.id, false)
                    incomingFile = null
                },
                title = { Text("Fichier du PC") },
                text = { Text("${offer.name} (${offer.size / 1024} Kio)\nAccepter la réception ?") },
                confirmButton = {
                    TextButton(onClick = {
                        if (FileBridge.needsWritePermission(context)) {
                            pendingAcceptId = offer.id
                            incomingFile = null
                            writePermission.launch(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        } else {
                            FileBridge.respond(offer.id, true)
                            incomingFile = null
                        }
                    }) { Text("Accepter") }
                },
                dismissButton = {
                    TextButton(onClick = {
                        FileBridge.respond(offer.id, false)
                        incomingFile = null
                    }) { Text("Refuser") }
                },
            )
        }

        if (showBtDevices) {
            AlertDialog(
                onDismissRequest = { showBtDevices = false; pendingBtUri = null },
                title = { Text("Appareil Bluetooth") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (btDevices.isEmpty()) {
                            Text("Aucun appareil Bluetooth appairé. Appairez d’abord l’appareil dans les réglages Bluetooth.")
                        } else {
                            Text("Choisissez l’appareil appairé pour envoyer le fichier :")
                            btDevices.forEach { d ->
                                OutlinedButton(onClick = {
                                    val uri = pendingBtUri
                                    showBtDevices = false
                                    pendingBtUri = null
                                    if (uri != null) BluetoothTransfer.sendFile(context, d, uri)
                                }, modifier = Modifier.fillMaxWidth()) {
                                    Text((d.name ?: "Appareil") + " (" + d.address + ")")
                                }
                            }
                        }
                    }
                },
                confirmButton = {},
                dismissButton = { TextButton(onClick = { showBtDevices = false; pendingBtUri = null }) { Text("Fermer") } },
            )
        }

        if (addressDialog) {
            AlertDialog(
                onDismissRequest = { addressDialog = false },
                title = { Text("Adresse du PC") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Saisissez l’IP actuelle du PC ou son nom d’hôte (ex. nom-magic.tailnet.ts.net). Le jeton et le certificat mémorisés restent valides : pas besoin de rescanner le QR code.")
                        OutlinedTextField(
                            value = addressInput,
                            onValueChange = { addressInput = it },
                            label = { Text("IP ou nom d’hôte") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        val saved = PcStore.load(context)
                        if (saved == null) {
                            addressDialog = false
                            scanError = "Aucun PC enregistré. Scannez d’abord le QR code."
                        } else {
                            val updated = PcStore.addHost(context, addressInput, saved.target.port)
                            addressDialog = false
                            if (updated == null) {
                                scanError = "Adresse invalide (lettres, chiffres, points et tirets uniquement)."
                            } else {
                                scanError = null
                                scope.launch { reconnectAuto(updated, updated.target) }
                            }
                        }
                    }) { Text("Enregistrer et connecter") }
                },
                dismissButton = {
                    TextButton(onClick = { addressDialog = false }) { Text("Annuler") }
                },
            )
        }

        if (usbPairDialog) {
            Dialog(onDismissRequest = { usbPairDialog = false }) {
                Surface(shape = MaterialTheme.shapes.extraLarge, tonalElevation = 6.dp) {
                    Column(
                        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("Appairage via USB (ADB)", style = MaterialTheme.typography.titleLarge)
                        Text("1. Branchez le téléphone en USB et activez le débogage USB (Paramètres → À propos → Débogage USB).")
                        Text("2. Sur le téléphone, ouvrez « Jumeler pour le débogage » et notez le code à 6 chiffres.")
                        Text("3. Sur le PC, ouvrez la page Accueil → « Configuration ADB » : saisissez l’IP du téléphone et le code ADB à 6 chiffres, puis « Associer (pair) » puis « Connecter ADB ».")
                        TextButton(onClick = { usbPairDialog = false }) { Text("Fermer") }
                    }
                }
            }
        }

        if (btPairDialog) {
            val bonded = BluetoothRfcomm.bondedDevices(context)
            Dialog(onDismissRequest = { btPairDialog = false }) {
                Surface(shape = MaterialTheme.shapes.extraLarge, tonalElevation = 6.dp) {
                    Column(
                        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("Appairage Bluetooth", style = MaterialTheme.typography.titleLarge)
                        Text("Sur le PC, ouvrez KI-MOBILE → « Appairer un téléphone » → « Bluetooth ». Notez l’adresse MAC, le canal et le code à 6 chiffres. (N’utilisez pas « Connecter » dans les réglages Bluetooth Android.)")
                        if (!BluetoothRfcomm.isEnabled(context)) {
                            Text("Bluetooth désactivé sur le téléphone.", color = MaterialTheme.colorScheme.error)
                        }
                        if (bonded.isNotEmpty()) {
                            Text("Appareils jumelés (touchez pour remplir la MAC) :", style = MaterialTheme.typography.labelMedium)
                            bonded.take(8).forEach { d ->
                                OutlinedButton(onClick = {
                                    btMacInput = d.address ?: ""
                                    btPairError = if (d.address.isNullOrBlank()) "Adresse MAC indisponible pour cet appareil." else null
                                }, modifier = Modifier.fillMaxWidth()) {
                                    Text((d.name ?: "PC") + "\n" + (d.address ?: "(adresse inconnue)"))
                                }
                            }
                        }
                        OutlinedTextField(
                            value = btMacInput,
                            onValueChange = { btMacInput = it; btPairError = null },
                            label = { Text("Adresse MAC du PC") },
                            placeholder = { Text("DC:4B:A1:19:34:55") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = btCodeInput,
                            onValueChange = { btCodeInput = it.filter { c -> c.isDigit() }.take(6); btPairError = null },
                            label = { Text("Code à 6 chiffres du PC") },
                            placeholder = { Text("123456") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = btChannelInput,
                            onValueChange = { btChannelInput = it.filter { c -> c.isDigit() }.take(2) },
                            label = { Text("Canal RFCOMM (0 = auto)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        btPairError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                            TextButton(onClick = { btPairDialog = false }) { Text("Annuler") }
                            Button(onClick = {
                                val mac = BluetoothRfcomm.macFromHost(btMacInput)
                                val code = btCodeInput.trim()
                                val channel = btChannelInput.toIntOrNull() ?: 0
                                when {
                                    mac == null -> { btPairError = "Adresse MAC invalide (ex. DC:4B:A1:19:34:55)."; return@Button }
                                    !Regex("^\\d{6}$").matches(code) -> { btPairError = "Code invalide : 6 chiffres affichés sur le PC."; return@Button }
                                    !BluetoothRfcomm.isEnabled(context) -> { btPairError = "Bluetooth désactivé sur le téléphone."; return@Button }
                                    !BluetoothRfcomm.hasPermission(context) -> { btPairError = "Autorisation Bluetooth refusée sur le téléphone."; return@Button }
                                }
                                btPairDialog = false
                                btPairError = null
                                scanError = null
                                connect(
                                    PcTarget(BluetoothRfcomm.hostForMac(mac), channel, ""),
                                    PairingAction.Pair(code, System.currentTimeMillis() + 120_000L),
                                )
                            }) { Text("Se connecter") }
                        }
                    }
                }
            }
        }
    }
}

private fun statusText(state: PairingState?, scanError: String?): String = when {
    scanError != null -> scanError
    state is PairingState.Connecting -> "Connexion au PC…"
    state is PairingState.Paired -> "Connecté à ${state.deviceName} · état envoyé toutes les 5 s"
    state is PairingState.Revoked -> "Ce PC a retiré cet appareil. Scannez un nouveau QR code."
    state is PairingState.Failed -> state.reason
    else -> "Scannez le QR code affiché sur le PC"
}
