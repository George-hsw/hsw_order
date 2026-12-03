package au.com.hsw.orders.ui.theme

import android.content.Context
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Spring
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.animation.core.keyframes
import androidx.compose.runtime.mutableStateOf
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import androidx.compose.runtime.snapshotFlow
import au.com.hsw.orders.ui.Launch
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset

/**
 * Rune motion tokens, in Compose form.
 *
 * Five springs, not arbitrary easing. Use [settle] for the default state change,
 * [snap] for small controls, [glide] for sheets and page transitions, [reflow] for
 * layout moves, [morph] and [pop] for the one flourish per screen. Nothing here
 * exceeds 400 ms, and every helper degrades to a 150 ms fade under Reduce Motion.
 *
 * The same numbers live in the iOS starter as `DesignSystem/Motion.swift`.
 */
object Motion {
    const val SNAP_MS = 250
    const val SETTLE_MS = 300
    const val REFLOW_MS = 400
    const val GLIDE_MS = 320
    const val MORPH_MS = 300
    const val POP_MS = 250
    const val REDUCED_FADE_MS = 150

    /** Stagger between siblings in an entry sequence. 24–40 ms reads as one motion. */
    const val STAGGER_MS = 32

    private const val NO_BOUNCE = 0.9f

    /** Small controls, indicators, width changes. */
    fun <T> snap() = spring<T>(dampingRatio = NO_BOUNCE, stiffness = Spring.StiffnessMedium)

    /** The default state change. */
    fun <T> settle() = spring<T>(dampingRatio = NO_BOUNCE, stiffness = Spring.StiffnessMediumLow)

    /** Layout moves: reorder, expand, constraint changes. */
    fun <T> reflow() = spring<T>(dampingRatio = 0.85f, stiffness = Spring.StiffnessLow)

    /** Sheets and page transitions. */
    fun <T> glide() = spring<T>(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow)

    /** Morphing a shared element. One per screen. */
    fun <T> morph() = spring<T>(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow)

    /** Confirmations and pops. Never on a destructive action. */
    fun <T> pop() = spring<T>(dampingRatio = 0.70f, stiffness = Spring.StiffnessMedium)

    /** The only motion allowed when the user has turned animation off. */
    fun <T> reducedFade() = tween<T>(durationMillis = REDUCED_FADE_MS)
}

/**
 * True when the OS animation scale is zero (Developer options, accessibility
 * settings, or a battery saver). Read once per composition: re-reading on every
 * frame would be wasteful, and the setting rarely changes mid-screen.
 */
@Composable
fun rememberReducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) { reducedMotion(context) }
}

/** The same, outside Compose (the splash screen's exit). */
fun reducedMotion(context: Context): Boolean = runCatching {
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
}.getOrDefault(false)

/**
 * Entry animation for a block of content: a short rise plus a fade, or a plain
 * fade under Reduce Motion. Use one per screen region, not per row.
 */
@Composable
fun MotionEnter(
    visible: Boolean,
    modifier: Modifier = Modifier,
    reduced: Boolean = rememberReducedMotion(),
    content: @Composable AnimatedVisibilityScope.() -> Unit
) {
    AnimatedVisibility(
        visible = visible,
        modifier = modifier,
        enter = if (reduced) {
            fadeIn(Motion.reducedFade<Float>())
        } else {
            fadeIn(Motion.settle<Float>()) +
                slideInVertically(Motion.settle<IntOffset>()) { height -> height / 6 }
        },
        exit = if (reduced) {
            fadeOut(Motion.reducedFade<Float>())
        } else {
            fadeOut(Motion.snap<Float>()) +
                slideOutVertically(Motion.snap<IntOffset>()) { height -> height / 8 }
        },
        content = content
    )
}

/**
 * Press feedback: the target scales down on touch-down, not on release: quickly in (100 ms, ease-out), and back with a spring that has no
 * bounce, so a quick tap still shows. Attach to the same [MutableInteractionSource] the clickable uses.
 */
@Composable
fun Modifier.pressFeedback(
    interactionSource: MutableInteractionSource,
    reduced: Boolean = rememberReducedMotion(),
    pressedScale: Float = 0.97f
): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed && !reduced) pressedScale else 1f,
        animationSpec = if (reduced) Motion.reducedFade() else if (pressed) tween(PRESS_MS, 0, ShellMotion.EaseOut) else Motion.settle(),
        label = "pressFeedback"
    )
    return this.graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

/**
 * The shell's motion: one easing family (the web's --ease-* curves), durations from [HswDuration], nothing over 400 ms, transform and alpha only.
 * Under Reduce Motion each of these becomes a plain [Motion.reducedFade].
 */
object ShellMotion {
    /** The web's --ease-out (expo out), --ease-in and --ease-in-out. */
    val EaseOut = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
    val EaseIn = CubicBezierEasing(0.7f, 0f, 0.84f, 0f)
    val EaseInOut = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)

    /** The longest motion allowed anywhere in the app. */
    const val MAX_MS = 400

    /** The tile growing into its area (the web's --dur-long, held to the 400 ms ceiling). */
    val CONTAINER_MS = minOf(HswDuration.durLong, MAX_MS)

    /** Something arriving: a fade and short rise, or the content of a growing tile. */
    fun <T> enter(delay: Int = 0) = tween<T>(HswDuration.durShort, delay, EaseOut)
    /** Something leaving: quicker than arriving, so the new thing is never waiting on the old. */
    fun <T> exit() = tween<T>(HswDuration.durMicro, 0, EaseIn)
    /** Something moving or changing size: a container, a list row taking its new place. */
    fun <T> move(duration: Int = HswDuration.durShort) = tween<T>(duration, 0, EaseInOut)
}

/** The shared-element scope of the shell's navigation, when there is one (not in a screenshot test or a preview). */
val LocalSharedScope = staticCompositionLocalOf<SharedTransitionScope?> { null }
/** The navigation slot the content is in, which the shared element follows. */
val LocalNavScope = staticCompositionLocalOf<AnimatedVisibilityScope?> { null }

/**
 * Marks the container that grows between a Home tile and its area: put it on the tile and on the area's screen with the same [key]. The content
 * inside is drawn at its own size and scaled to the moving bounds, so the area grows out of the tile and shrinks back into it, and with predictive
 * back the swipe drives it. Does nothing under Reduce Motion (the screens cross-fade) or outside the shell.
 */
@Composable
fun Modifier.areaBounds(key: String, shape: Shape): Modifier {
    val shared = LocalSharedScope.current ?: return this
    val nav = LocalNavScope.current ?: return this
    if (rememberReducedMotion()) return this
    return with(shared) {
        this@areaBounds.sharedBounds(
            rememberSharedContentState("area-$key"), nav,
            enter = fadeIn(ShellMotion.enter(HswDuration.durMicro)),
            exit = fadeOut(ShellMotion.exit()),
            boundsTransform = { _, _ -> ShellMotion.move(ShellMotion.CONTAINER_MS) },
            resizeMode = SharedTransitionScope.ResizeMode.scaleToBounds(),
            clipInOverlayDuringTransition = OverlayClip(shape),
        )
    }
}

/**
 * A first-time entrance: a fade and an 8 dp rise, [index] steps of [Motion.STAGGER_MS] after the first, drawn as a layer so nothing reflows.
 * Off when [enabled] is false (the screen has been seen) and a plain fade under Reduce Motion. On a cold start it waits for the splash to leave.
 */
@Composable
fun Modifier.riseIn(index: Int, enabled: Boolean): Modifier {
    if (!enabled) return this
    val reduced = rememberReducedMotion()
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (Launch.phase == Launch.Phase.Holding) { // the app is starting: rise in just after the wordmark starts to settle
            snapshotFlow { Launch.phase }.first { it != Launch.Phase.Holding }
            delay(LAUNCH_CONTENT_DELAY_MS)
        }
        delay(staggerDelay(index, reduced).toLong())
        shown.animateTo(1f, if (reduced) Motion.reducedFade() else ShellMotion.enter())
    }
    return graphicsLayer {
        alpha = shown.value
        if (!reduced) translationY = (1f - shown.value) * 8.dp.toPx()
    }
}

/** How long after the launch wordmark starts to settle the first screen's content begins to rise in. */
private const val LAUNCH_CONTENT_DELAY_MS = 100L

/** A list row finding its new place when rows come and go (placement and fade only), for rows with stable keys. Still under Reduce Motion. */
@Composable
fun LazyItemScope.listItem(): Modifier =
    if (rememberReducedMotion()) Modifier
    else Modifier.animateItem(fadeInSpec = ShellMotion.enter(), placementSpec = ShellMotion.move(), fadeOutSpec = ShellMotion.exit())

/**
 * `items` for rows with stable keys, each in a [listItem] so it fades in, takes its new place and fades out as rows come and go. The rows and
 * their order are exactly the caller's.
 */
fun <T> LazyListScope.animatedItems(items: List<T>, key: (T) -> Any, entrance: ListEntrance? = null, content: @Composable LazyItemScope.(T) -> Unit) {
    itemsIndexed(items, key = { _, item -> key(item) }) { index, item ->
        val scope = this
        val rise = remember { entrance?.claim(System.currentTimeMillis()) == true }
        Box(listItem().riseIn(index, rise)) { scope.content(item) }
    }
}

/** The same for a grid cell. */
@Composable
fun LazyGridItemScope.gridItem(): Modifier =
    if (rememberReducedMotion()) Modifier
    else Modifier.animateItem(fadeInSpec = ShellMotion.enter(), placementSpec = ShellMotion.move(), fadeOutSpec = ShellMotion.exit())

/** Per-item delay for a staggered entry. Zero when Reduce Motion is on. */
fun staggerDelay(index: Int, reduced: Boolean): Int =
    if (reduced) 0 else index.coerceAtMost(6) * Motion.STAGGER_MS

/** How long a press takes to go down (the web's button press, 100–160 ms). */
private const val PRESS_MS = 100

/**
 * A refusal: a few dp left and right, translation only, 320 ms, each time [trigger] goes up (a wrong password, a code that was not right).
 * Nothing moves under Reduce Motion: the message says it. The same shake as the staff keypad's dots.
 */
@Composable
fun Modifier.shake(trigger: Int): Modifier {
    val reduced = rememberReducedMotion()
    val x = remember { Animatable(0f) }
    LaunchedEffect(trigger) {
        if (trigger == 0 || reduced) return@LaunchedEffect
        x.animateTo(0f, keyframes { durationMillis = SHAKE_MS; -8f at 40; 8f at 100; -5f at 160; 5f at 220; -2f at 280 })
    }
    return graphicsLayer { translationX = x.value.dp.toPx() }
}

private const val SHAKE_MS = 320

/**
 * A small pop when [value] changes after it is first shown (the bell's count going up): up to 1.15 and back with the [Motion.pop] spring,
 * scale only. Never for a destructive action, and still under Reduce Motion.
 */
@Composable
fun Modifier.popOnChange(value: Any): Modifier {
    val reduced = rememberReducedMotion()
    val scale = remember { Animatable(1f) }
    val first = remember { mutableStateOf(true) }
    LaunchedEffect(value) {
        if (first.value) { first.value = false; return@LaunchedEffect }
        if (reduced) return@LaunchedEffect
        scale.animateTo(1.15f, tween(HswDuration.durMicro, 0, ShellMotion.EaseOut))
        scale.animateTo(1f, Motion.pop())
    }
    return graphicsLayer { scaleX = scale.value; scaleY = scale.value }
}

/**
 * A popup's content arriving: from 96% and transparent to full size with the [Motion.glide] spring, about its centre (Emil Kowalski: never from
 * nothing; modals grow from the centre). A plain fade under Reduce Motion.
 */
@Composable
fun Modifier.dialogEnter(): Modifier {
    val reduced = rememberReducedMotion()
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, if (reduced) Motion.reducedFade() else Motion.glide()) }
    return graphicsLayer {
        alpha = shown.value.coerceIn(0f, 1f)
        if (!reduced) { val s = 0.96f + 0.04f * shown.value; scaleX = s; scaleY = s }
    }
}

/**
 * A list's first arrival: the rows on screen when the list first fills rise in one after another ([riseIn]); rows that come into view later
 * by scrolling, or after the first fill, are simply there. Make one per list with [rememberListEntrance] and pass it to [animatedItems].
 */
class ListEntrance internal constructor() {
    private var start = -1L
    /** Whether the row at [index], being shown now, is part of the first arrival. */
    fun claim(now: Long): Boolean {
        if (start < 0) start = now
        return now - start <= ENTRANCE_WINDOW_MS
    }
}

/** The window after a list first fills in which its rows still take part in the entrance. */
internal const val ENTRANCE_WINDOW_MS = 250L

@Composable
fun rememberListEntrance(): ListEntrance = remember { ListEntrance() }
