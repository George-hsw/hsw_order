package au.com.hsw.orders.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.ui.graphics.Shape
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.IconButton
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.drawWithContent
import au.com.hsw.orders.ui.theme.HswNative
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.Image
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.R
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.pressFeedback
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun HswLogo(width: Dp, modifier: Modifier = Modifier) {
    // The wordmark is 861 x 230.
    Image(painterResource(R.drawable.hsw_logo), contentDescription = "Howards Storage World", modifier = modifier.width(width).aspectRatio(861f / 230f))
}

/**
 * Primary: the brand teal with ink on it. Secondary: paper with a hairline ink edge. Both are 48 dp tall (Material's touch target), use the pill
 * radius, press down a touch, and show a focus ring for a keyboard or switch. [icon] puts a line icon before the words (Scan).
 *
 * A primary press gives a light haptic tick. Becoming enabled or disabled eases between the two looks rather than snapping. [busy] keeps the
 * button's look and width but swaps the words for a small turning ring and ignores presses (the words stay for TalkBack); [done] briefly shows
 * a check in place of the words once something has worked (see [rememberDone]). Under Reduce Motion the swaps are plain fades.
 */
@Composable
fun HswButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, primary: Boolean = true, enabled: Boolean = true, danger: Boolean = false,
    icon: String? = null, busy: Boolean = false, done: Boolean = false,
) {
    val source = remember { MutableInteractionSource() }
    val haptics = LocalHapticFeedback.current
    val shape = MaterialTheme.shapes.small
    val m = modifier.heightIn(min = HswNative.touch).focusRing(source, shape).pressFeedback(source)
    val padding = PaddingValues(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs)
    val ease = ShellMotion.move<Color>(HswDuration.durShort)
    val edge by animateColorAsState(if (enabled) HswColor.ink else HswColor.rule, ease, label = "buttonEdge")
    val press = { if (!busy) { if (primary) haptics.performHapticFeedback(HapticFeedbackType.VirtualKey); onClick() } }
    if (primary) {
        val fill by animateColorAsState(if (!enabled) HswColor.paper3 else if (danger) HswColor.error else HswColor.accent, ease, label = "buttonFill")
        val ink by animateColorAsState(if (!enabled) HswColor.muted else if (danger) HswColor.paper2 else HswColor.accentInk, ease, label = "buttonInk")
        Button(
            onClick = press, enabled = enabled, modifier = m, shape = shape, interactionSource = source, contentPadding = padding,
            colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = ink, disabledContainerColor = fill, disabledContentColor = ink),
            border = BorderStroke(1.dp, edge),
        ) { ButtonFace(text, icon, ink, busy, done) }
    } else {
        val ink by animateColorAsState(if (enabled) HswColor.ink else HswColor.muted, ease, label = "buttonInk")
        OutlinedButton(
            onClick = press, enabled = enabled, modifier = m, shape = shape, interactionSource = source, contentPadding = padding,
            colors = ButtonDefaults.outlinedButtonColors(containerColor = HswColor.paper2, contentColor = ink, disabledContainerColor = HswColor.paper2, disabledContentColor = ink),
            border = BorderStroke(1.dp, edge),
        ) { ButtonFace(text, icon, ink, busy, done) }
    }
}

/** The words (and icon) of a button; while [busy] or [done] they are kept for the width and for TalkBack, and a ring or a check shows over them. */
@Composable
private fun ButtonFace(text: String, icon: String?, color: Color, busy: Boolean = false, done: Boolean = false) {
    val reduced = rememberReducedMotion()
    val words by animateFloatAsState(if (busy || done) 0f else 1f, if (reduced) Motion.reducedFade() else ShellMotion.move(HswDuration.durMicro), label = "words")
    Box(contentAlignment = Alignment.Center) {
        Row(Modifier.graphicsLayer { alpha = words }, verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) { LineIcon(icon, color); androidx.compose.foundation.layout.Spacer(Modifier.width(HswSize.spaceXs)) }
            Text(text, style = MaterialTheme.typography.labelLarge)
        }
        AnimatedVisibility(busy, enter = fadeIn(if (reduced) Motion.reducedFade() else ShellMotion.enter()), exit = fadeOut(if (reduced) Motion.reducedFade() else ShellMotion.exit())) {
            CircularProgressIndicator(Modifier.size(18.dp), color = color, trackColor = Color.Transparent, strokeWidth = 2.dp)
        }
        AnimatedVisibility(
            done && !busy,
            enter = if (reduced) fadeIn(Motion.reducedFade()) else fadeIn(ShellMotion.enter()) + scaleIn(Motion.pop(), initialScale = 0.8f),
            exit = fadeOut(if (reduced) Motion.reducedFade() else ShellMotion.exit()),
        ) { LineIcon(ICON_CHECK, color) }
    }
}

/**
 * A button's brief "it worked" check: [Done.flash] shows it for [DONE_MS], then the words come back. For something done in one step that
 * the person can see nowhere else at once (copied to the clipboard). Never for a payment or a delete.
 */
class Done internal constructor(private val scope: CoroutineScope) {
    var shown by mutableStateOf(false)
        private set
    private var job: Job? = null
    fun flash() {
        job?.cancel()
        shown = true
        job = scope.launch { delay(DONE_MS); shown = false }
    }
}

@Composable
fun rememberDone(): Done {
    val scope = rememberCoroutineScope()
    return remember(scope) { Done(scope) }
}

/** How long a button's check shows before its words come back. */
const val DONE_MS = 1400L

/** The web's :focus-visible: a 2 dp ring in the focus colour, just outside the control, while it has keyboard focus. */
@Composable
fun Modifier.focusRing(source: MutableInteractionSource, shape: Shape): Modifier {
    val focused by source.collectIsFocusedAsState()
    if (!focused) return this
    return drawWithContent {
        drawContent()
        val gap = 3.dp.toPx(); val w = 2.dp.toPx()
        val ring = shape.createOutline(Size(size.width + 2 * gap, size.height + 2 * gap), layoutDirection, this)
        translate(-gap, -gap) { drawOutline(ring, HswColor.focus, style = Stroke(w)) }
    }
}

/**
 * A labelled text field: the label above, a hairline box below. A password field has a show or hide button. [contentType] tells the phone's
 * autofill (a password manager) what the field holds; Next moves to the following field.
 */
@Composable
fun HswField(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text, password: Boolean = false, placeholder: String? = null,
    imeAction: ImeAction = ImeAction.Next, onDone: (() -> Unit)? = null, contentType: ContentType? = null,
) {
    var shown by rememberSaveable { mutableStateOf(false) }
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    // The label takes the focus colour with the field's edge, so the field being typed in is plain at a glance.
    val labelInk by animateColorAsState(if (focused) HswColor.focus else HswColor.ink, ShellMotion.move(HswDuration.durMicro), label = "fieldLabel")
    Column(modifier, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = labelInk)
        OutlinedTextField(
            value = value, onValueChange = onChange, singleLine = true, interactionSource = source,
            modifier = Modifier.fillMaxWidth().heightIn(min = HswSize.hit)
                .then(if (contentType != null) Modifier.semantics { this.contentType = contentType } else Modifier),
            shape = MaterialTheme.shapes.medium,
            placeholder = placeholder?.let { { Text(it, color = HswColor.muted) } },
            trailingIcon = if (password) {
                {
                    IconButton(onClick = { shown = !shown }) {
                        LineIcon(if (shown) ICON_EYE_OFF else ICON_EYE, HswColor.ink2, description = if (shown) "Hide password" else "Show password")
                    }
                }
            } else null,
            visualTransformation = if (password && !shown) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (password && keyboard == KeyboardType.Text) KeyboardType.Password else keyboard, imeAction = imeAction), // a passcode keeps its number pad
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = HswColor.focus, unfocusedBorderColor = HswColor.field,
                focusedContainerColor = HswColor.paper2, unfocusedContainerColor = HswColor.paper2,
                cursorColor = HswColor.focus,
            ),
        )
    }
}

/**
 * The shelf strip, the HSW signature: the teal band of a shelf label along the bottom edge. It marks the one current thing (the area used
 * last on Home, an area's chosen tab) and is used nowhere else. A fill with nothing on it, as the teal always is.
 */
fun Modifier.shelfStrip(): Modifier = drawWithContent {
    drawContent()
    val h = HswNative.strip.toPx()
    drawRect(HswColor.accent, Offset(0f, size.height - h), Size(size.width, h))
}

/** Line icons in a 24 x 24 box, stroked like the web's (1.75, round caps): an eye, the eye struck through, a back arrow. */
const val ICON_EYE = "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0"
const val ICON_EYE_OFF = "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M4 4l16 16"
const val ICON_BACK = "M19 12H5 M11 18l-6-6 6-6"

/** A line drawing from an SVG path in a 24 x 24 box, stroked 1.75 with round caps, the same as the web icons. Decorative unless [description] is given. */
@Composable
fun LineIcon(svgPath: String, color: Color, modifier: Modifier = Modifier, size: Dp = 24.dp, description: String? = null) {
    val path = remember(svgPath) { PathParser().parsePathString(svgPath).toPath() }
    Canvas(modifier.size(size).then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier)) {
        withTransform({ scale(this.size.width / 24f, this.size.width / 24f, pivot = Offset.Zero) }) {
            drawPath(path, color, style = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
