package au.com.hsw.orders.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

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
    // Material's surface roles (dialogs, sheets, menus, pickers) mapped onto the paper tokens, so nothing falls back to Material's own tints.
    surfaceTint = HswColor.paper2,
    surfaceBright = HswColor.paper2,
    surfaceDim = HswColor.paper3,
    surfaceContainerLowest = HswColor.paper2,
    surfaceContainerLow = HswColor.paper2,
    surfaceContainer = HswColor.paper2,
    surfaceContainerHigh = HswColor.paper2,
    surfaceContainerHighest = HswColor.paper3,
    secondaryContainer = HswColor.accentSoft,
    onSecondaryContainer = HswColor.ink,
    tertiary = HswColor.link,
    onTertiary = HswColor.paper2,
    tertiaryContainer = HswColor.accentSoft,
    onTertiaryContainer = HswColor.ink,
    inverseSurface = HswColor.ink,
    inverseOnSurface = HswColor.paper2,
    inversePrimary = HswColor.accentSoft,
    onErrorContainer = HswColor.error,
)

// Dialogs and sheets take extraLarge in Material; here it is the entry radius, the largest the design system has.
private val HswShapes = Shapes(
    small = RoundedCornerShape(HswSize.radiusPill),
    medium = RoundedCornerShape(HswSize.radiusCard),
    large = RoundedCornerShape(HswSize.radiusEntry),
    extraLarge = RoundedCornerShape(HswSize.radiusEntry),
)

/**
 * Native sizes the web tokens have no step for. Material's minimum touch target is 48 dp (the web's --hit is 44 px, for a browser), so the shell's
 * buttons and bar actions use [touch]; the app bar is 56 dp, the compact height, so the page starts closer to the status bar.
 */
object HswNative {
    val touch = 48.dp
    val bar = 56.dp
    /** The shelf strip: the thin teal band that marks the current thing (the last-used tile, the chosen tab), and nothing else. */
    val strip = 4.dp
    /** A Material text field's height: a button beside a field (Scan) is this tall so the two line up. */
    val field = 56.dp
}

/** The app is light only, like the web app. */
@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = HswColors, typography = AppTypography, shapes = HswShapes, content = content)
}
