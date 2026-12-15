package com.mackindro.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object LiquidGlassColors {
    val Background = Color(0xFF0A0A0A)
    val Surface = Color(0x14FFFFFF)
    val SurfaceElevated = Color(0x22FFFFFF)
    val Hairline = Color(0x28FFFFFF)
    val PureWhite = Color(0xFFFFFFFF)
    val TextPrimary = Color(0xFFF5F5F5)
    val TextSecondary = Color(0xFFA8A8A8)
}

private val MonochromeScheme = darkColorScheme(
    primary = LiquidGlassColors.PureWhite,
    onPrimary = Color.Black,
    secondary = LiquidGlassColors.TextSecondary,
    background = LiquidGlassColors.Background,
    surface = Color(0xFF121212),
    onBackground = LiquidGlassColors.TextPrimary,
    onSurface = LiquidGlassColors.TextPrimary
)

@Composable
fun MackindroTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MonochromeScheme,
        content = content
    )
}
