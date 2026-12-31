package com.kimobile.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import com.kimobile.app.ui.HomeScreen
import com.kimobile.app.ui.PermissionsOnboarding

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("kimobile_ui", MODE_PRIVATE)
        val initialDark = prefs.getBoolean("dark_theme", true)
        val initialOnboarded = prefs.getBoolean("permissions_onboarded", false)
        setContent {
            var dark by remember { mutableStateOf(initialDark) }
            var onboarded by remember { mutableStateOf(initialOnboarded) }
            val colors = if (dark) {
                darkColorScheme(
                    primary = Color(0xFF5B9CFF),
                    secondary = Color(0xFF8FB4EA),
                    background = Color(0xFF0D1420),
                    surface = Color(0xFF141D2B),
                    surfaceVariant = Color(0xFF101A28),
                    onSurface = Color(0xFFE7EDF5),
                    onBackground = Color(0xFFE7EDF5),
                )
            } else {
                lightColorScheme(
                    primary = Color(0xFF2563EB),
                    secondary = Color(0xFF3B82F6),
                    background = Color(0xFFF4F7FB),
                    surface = Color(0xFFFFFFFF),
                    surfaceVariant = Color(0xFFF7F9FC),
                    onSurface = Color(0xFF1F2F42),
                    onBackground = Color(0xFF1F2F42),
                )
            }
            MaterialTheme(colorScheme = colors) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    if (!onboarded) {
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