package au.com.hsw.orders.ui

import android.view.animation.PathInterpolator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.splashscreen.SplashScreenViewProvider
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.ShellMotion
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * The hand-off from the splash screen (the "h" drawn in on paper) to the first screen. On a cold start [MainActivity] holds the first screen's
 * wordmark and entrance ([hold]) while the splash is up; when the splash leaves ([release]) the wordmark comes in at the middle of the screen,
 * where the mark was, and settles into its own place on that screen (sign-in's, the loading state's or Home's bar) while the content rises in
 * ([au.com.hsw.orders.ui.theme.riseIn] waits for it). Anything else (a screen opened later, a test, Reduce Motion) sees [Phase.Idle] and draws
 * as it always has.
 */
object Launch {
    enum class Phase { Idle, Holding, Arriving }

    var phase by mutableStateOf(Phase.Idle)
        private set

    /** Where the first screen draws the wordmark, in root coordinates ([launchTarget]). */
    internal var target by mutableStateOf<Rect?>(null)

    fun hold() { target = null; phase = Phase.Holding }
    fun release() { if (phase == Phase.Holding) phase = Phase.Arriving }
    fun settle() { phase = Phase.Idle }

    /** The wordmark's width as it comes in at the middle of the screen: sign-in's own size. */
    internal val START_WIDTH = 176.dp
}

/**
 * Marks the first screen's wordmark as where the launch wordmark lands. Until it has landed this one is hidden (the moving one is drawn in its
 * place), so the hand-off is the same pixels. Does nothing on a screen first drawn after the launch.
 */
@Composable
fun Modifier.launchTarget(): Modifier {
    val waits = remember { Launch.phase != Launch.Phase.Idle }
    if (!waits) return this
    var mine by remember { mutableStateOf<Rect?>(null) }
    DisposableEffect(Unit) { onDispose { if (Launch.target == mine) Launch.target = null } }
    return onGloballyPositioned { c -> c.boundsInRoot().let { mine = it; Launch.target = it } }
        .graphicsLayer { alpha = if (Launch.phase == Launch.Phase.Idle) 1f else 0f }
}

/**
 * The launch wordmark, over everything: it fades in at the middle of the screen at [Launch.START_WIDTH] and moves and scales into the first
 * screen's wordmark in 400 ms (the shell's longest motion, its ease-out), transform and alpha only. Then the screen's own wordmark shows.
 */
@Composable
fun LaunchOverlay() {
    val phase = Launch.phase
    if (phase == Launch.Phase.Idle) return
    val placed = remember { Animatable(0f) }
    val shown = remember { Animatable(0f) }
    LaunchedEffect(phase) {
        if (phase != Launch.Phase.Arriving) return@LaunchedEffect
        if (Launch.target == null) { Launch.settle(); return@LaunchedEffect } // the first screen has no wordmark (no access, say)
        launch { shown.animateTo(1f, ShellMotion.enter()) }
        placed.animateTo(1f, tween(ShellMotion.MAX_MS, easing = ShellMotion.EaseOut))
        Launch.settle()
    }
    val to = Launch.target ?: return
    val window = LocalWindowInfo.current.containerSize
    val density = LocalDensity.current
    val startWidth = with(density) { Launch.START_WIDTH.toPx() }
    HswLogo(
        width = with(density) { to.width.toDp() },
        modifier = Modifier
            .clearAndSetSemantics { }
            .offset { IntOffset(to.left.roundToInt(), to.top.roundToInt()) }
            .graphicsLayer {
                val p = placed.value
                val from = startWidth / to.width
                val s = from + (1f - from) * p
                scaleX = s; scaleY = s
                translationX = (window.width / 2f - to.center.x) * (1f - p)
                translationY = (window.height / 2f - to.center.y) * (1f - p)
                alpha = shown.value
            },
    )
}

/**
 * The splash screen leaves: once the "h" has finished drawing in (it is never cut off half way), it shrinks a touch and fades, the paper behind it
 * fades to the app's own paper, and the wordmark is let go to settle ([Launch.release]). Under Reduce Motion the splash simply fades.
 */
fun leaveSplash(splash: SplashScreenViewProvider, reduced: Boolean, onRelease: () -> Unit) {
    if (reduced) {
        splash.view.animate().alpha(0f).setDuration(REDUCED_MS).withEndAction(splash::remove).start()
        onRelease()
        return
    }
    val drawing = (splash.iconAnimationStartMillis + splash.iconAnimationDurationMillis - System.currentTimeMillis()).coerceIn(0L, DRAW_IN_MS)
    val easeIn = PathInterpolator(0.7f, 0f, 0.84f, 0f) // the web's --ease-in
    splash.iconView.animate().setStartDelay(drawing).alpha(0f).scaleX(0.92f).scaleY(0.92f)
        .setDuration(MARK_OUT_MS).setInterpolator(easeIn).start()
    splash.view.animate().setStartDelay(drawing + 60).alpha(0f).setDuration(HswDuration.durShort.toLong())
        .withEndAction(splash::remove).start()
    splash.view.postDelayed(onRelease, drawing)
}

private const val REDUCED_MS = 150L
private const val MARK_OUT_MS = 180L
/** The draw-in's length (drawable-v31/splash_mark.xml). */
private const val DRAW_IN_MS = 550L
