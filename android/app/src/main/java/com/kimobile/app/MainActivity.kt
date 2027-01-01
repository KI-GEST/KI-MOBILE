package com.kimobile.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.shape.RoundedCornerShape
import com.kimobile.app.device.AppVisibility
import com.kimobile.app.ui.HomeScreen
import com.kimobile.app.ui.PermissionsOnboarding

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Suit la visibilité de l'activité pour autoriser les lancements directs
        // (appel/déverrouillage) ou basculer sur des notifications en arrière-plan.
        lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver {
            override fun onStart(owner: androidx.lifecycle.LifecycleOwner) {
                AppVisibility.foreground = true
            }

            override fun onStop(owner: androidx.lifecycle.LifecycleOwner) {
                AppVisibility.foreground = false
            }
        })
        requestBatteryOptimizationExemption()
        val prefs = getSharedPreferences("kimobile_ui", MODE_PRIVATE)
        val initialDark = prefs.getBoolean("dark_theme", true)
        val initialOnboarded = prefs.getBoolean("permissions_onboarded", false)
        setContent {
            var dark by remember { mutableStateOf(initialDark) }
            var onboarded by remember { mutableStateOf(initialOnboarded) }
            val context = LocalContext.current
            // Material 3 Expressive : couleurs dynamiques Android 12+ (repli sur la palette KI-MOBILE).
            val dynamic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            val colors = if (dark) {
                if (dynamic) dynamicDarkColorScheme(context) else darkColorScheme(
                    primary = Color(0xFF5B9CFF),
                    secondary = Color(0xFF8FB4EA),
                    background = Color(0xFF0D1420),
                    surface = Color(0xFF141D2B),
                    surfaceVariant = Color(0xFF101A28),
                    onSurface = Color(0xFFE7EDF5),
                    onBackground = Color(0xFFE7EDF5),
                )
            } else {
                if (dynamic) dynamicLightColorScheme(context) else lightColorScheme(
                    primary = Color(0xFF2563EB),
                    secondary = Color(0xFF3B82F6),
                    background = Color(0xFFF4F7FB),
                    surface = Color(0xFFFFFFFF),
                    surfaceVariant = Color(0xFFF7F9FC),
                    onSurface = Color(0xFF1F2F42),
                    onBackground = Color(0xFF1F2F42),
                )
            }
            MaterialTheme(
                colorScheme = colors,
                shapes = Shapes(
                    small = RoundedCornerShape(12.dp),
                    medium = RoundedCornerShape(16.dp),
                    large = RoundedCornerShape(24.dp),
                ),
            ) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    Crossfade(targetState = onboarded, animationSpec = tween(280), label = "onboarding") { ready ->
                        if (!ready) {
                            PermissionsOnboarding(onDone = { onboarded = true })
                        } else {
                            HomeScreen(
                                darkTheme = dark,
                                onToggleTheme = {
                                    dark = !dark
                                    prefs.edit().putBoolean("dark_theme", dark).apply()
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Demande au mode non restreint (ignorer les optimisations de batterie) une seule fois. */
private fun ComponentActivity.requestBatteryOptimizationExemption() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val prefs = getSharedPreferences("kimobile_ui", Context.MODE_PRIVATE)
    if (prefs.getBoolean("battery_opt_ignore", false)) return
    val pm = getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
    if (pm.isIgnoringBatteryOptimizations(packageName)) return
    prefs.edit().putBoolean("battery_opt_ignore", true).apply()
    try {
        startActivity(
            Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:" + packageName),
            )
        )
    } catch (_: Exception) {
        // L’utilisateur peut refuser ; l’app reste utilisable.
    }
}