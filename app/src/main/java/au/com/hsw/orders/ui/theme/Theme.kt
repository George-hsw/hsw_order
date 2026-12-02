package au.com.hsw.orders.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable

// The HSW design system (src/tokens.css in the web app), via the generated Tokens.kt.
// Brand teal is always a fill with ink on it; HswColor.link is the deepened teal for text on paper.
private val HswColors = lightColorScheme(
    primary = HswColor.accent,
    onPrimary = HswColor.accentInk,
    primaryContainer = HswColor.accentSoft,
    onPrimaryContainer = HswColor.ink,
    secondary = HswColor.link,
    onSecondary = HswColor.paper2,
    background = HswColor.paper,
    onBackground = HswColor.ink,
    surface = HswColor.paper2,
    onSurface = HswColor.ink,
    surfaceVariant = HswColor.paper3,
    onSurfaceVariant = HswColor.muted,
    outline = HswColor.field,
    outlineVariant = HswColor.rule,
    error = HswColor.error,
    errorContainer = HswColor.errorSoft,
    onError = HswColor.paper2,
    scrim = HswColor.scrim,
)

private val HswShapes = Shapes(
    small = RoundedCornerShape(HswSize.radiusPill),
    medium = RoundedCornerShape(HswSize.radiusCard),
    large = RoundedCornerShape(HswSize.radiusEntry),
)

/** The app is light only, like the web app. */
@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = HswColors, typography = AppTypography, shapes = HswShapes, content = content)
}
