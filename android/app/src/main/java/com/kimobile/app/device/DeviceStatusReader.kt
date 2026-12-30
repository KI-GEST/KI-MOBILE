package com.kimobile.app.device

import android.bluetooth.BluetoothManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Environment
import android.os.StatFs
import com.kimobile.app.protocol.Message

/** Lit l'état du téléphone (batterie, stockage, Wi-Fi, Bluetooth). */
object DeviceStatusReader {
    private const val BYTES_PER_GB = 1024f * 1024f * 1024f

    fun read(context: Context): Message.Status {
        val battery = context.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY).coerceIn(0, 100)

        val stat = StatFs(Environment.getDataDirectory().path)
        val totalGb = stat.totalBytes / BYTES_PER_GB
        val usedGb = (stat.totalBytes - stat.availableBytes) / BYTES_PER_GB

        val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val capabilities = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
        val wifi = capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true

        val bluetooth = try {
            (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter?.isEnabled == true
        } catch (e: SecurityException) {
            false
        }

        return Message.Status(level, usedGb, totalGb, wifi, bluetooth)
    }
}
