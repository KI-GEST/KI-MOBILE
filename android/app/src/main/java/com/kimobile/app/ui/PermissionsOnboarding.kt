package com.kimobile.app.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

@Composable
fun PermissionsOnboarding(onDone: () -> Unit) {
    val context = LocalContext.current

    val notifRuntime = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val sms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
    val contactsCalendarPhotos = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
    val calls = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
    val bluetooth = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
    val storage = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}

    fun requestAll() {
        if (Build.VERSION.SDK_INT >= 33) {
            notifRuntime.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        sms.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS))
        val media = mutableListOf(
            Manifest.permission.READ_CONTACTS,
            Manifest.permission.WRITE_CONTACTS,
            Manifest.permission.READ_CALENDAR,
        )
        if (Build.VERSION.SDK_INT >= 33) media += Manifest.permission.READ_MEDIA_IMAGES
        else media += Manifest.permission.READ_EXTERNAL_STORAGE
        contactsCalendarPhotos.launch(media.toTypedArray())
        calls.launch(arrayOf(
            Manifest.permission.CALL_PHONE,
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.ANSWER_PHONE_CALLS,
        ))
        if (Build.VERSION.SDK_INT >= 31) {
            bluetooth.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
        }
        if (Build.VERSION.SDK_INT <= 28) {
            storage.launch(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE))
        }
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Autorisations KI-MOBILE", style = MaterialTheme.typography.headlineSmall)
                Text(
                    "Avant d’utiliser l’application, autorisez les options nécessaires (notifications, SMS, contacts, agenda, photos/fichiers, appels, Bluetooth). Vous pourrez continuer même si vous refusez certaines options.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f),
                )
                Button(onClick = { requestAll() }, modifier = Modifier.fillMaxWidth()) { Text("Autoriser tout") }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Autorisations détaillées", style = MaterialTheme.typography.titleMedium)
                OutlinedButton(onClick = {
                    context.startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"))
                }, modifier = Modifier.fillMaxWidth()) { Text("Accès aux notifications (lecture)") }
                OutlinedButton(onClick = { if (Build.VERSION.SDK_INT >= 33) notifRuntime.launch(Manifest.permission.POST_NOTIFICATIONS) }, modifier = Modifier.fillMaxWidth()) { Text("Notifications Android (affichage)") }
                OutlinedButton(onClick = { sms.launch(arrayOf(Manifest.permission.READ_SMS, Manifest.permission.SEND_SMS)) }, modifier = Modifier.fillMaxWidth()) { Text("SMS") }
                OutlinedButton(onClick = {
                    val perms = mutableListOf(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS, Manifest.permission.READ_CALENDAR)
                    if (Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.READ_MEDIA_IMAGES else perms += Manifest.permission.READ_EXTERNAL_STORAGE
                    contactsCalendarPhotos.launch(perms.toTypedArray())
                }, modifier = Modifier.fillMaxWidth()) { Text("Contacts, agenda, photos/fichiers") }
                OutlinedButton(onClick = {
                    calls.launch(arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE, Manifest.permission.READ_CALL_LOG, Manifest.permission.ANSWER_PHONE_CALLS))
                }, modifier = Modifier.fillMaxWidth()) { Text("Appels") }
                OutlinedButton(onClick = {
                    try {
                        val overlay = Intent(
                            android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            android.net.Uri.parse("package:${context.packageName}"),
                        )
                        context.startActivity(overlay)
                    } catch (_: Exception) {
                        context.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS))
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text("Superposition (appels/verrouillage en arrière-plan)") }
                OutlinedButton(onClick = {
                    try {
                        val admin = Intent(android.app.admin.DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                            putExtra(
                                android.app.admin.DevicePolicyManager.EXTRA_DEVICE_ADMIN,
                                android.content.ComponentName(
                                    context,
                                    com.kimobile.app.device.KiDeviceAdminReceiver::class.java,
                                ),
                            )
                            putExtra(
                                android.app.admin.DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                                "Permet de verrouiller le téléphone à distance depuis le PC.",
                            )
                        }
                        context.startActivity(admin)
                    } catch (_: Exception) {
                        // L’utilisateur pourra activer l’admin plus tard depuis la page Accueil.
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text("Verrouillage à distance (administrateur)") }
                OutlinedButton(onClick = {
                    if (Build.VERSION.SDK_INT >= 31) bluetooth.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
                }, modifier = Modifier.fillMaxWidth()) { Text("Bluetooth") }
            }
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                context.getSharedPreferences("kimobile_ui", Context.MODE_PRIVATE).edit().putBoolean("permissions_onboarded", true).apply()
                onDone()
            }, modifier = Modifier.fillMaxWidth()) { Text("Continuer") }
        }
    }
}
