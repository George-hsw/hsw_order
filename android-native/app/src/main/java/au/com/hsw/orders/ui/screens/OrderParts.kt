package au.com.hsw.orders.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import au.com.hsw.orders.data.OrderStatus
import au.com.hsw.orders.domain.Cover
import au.com.hsw.orders.domain.MovCheck
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.ui.components.Chevron
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.ICON_FLAG
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.ValueRow
import androidx.compose.material3.IconButton
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.style.TextOverflow
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.components.shelfStrip
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import androidx.compose.animation.animateColorAsState
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalHapticFeedback
import au.com.hsw.orders.ui.components.slidingSelection
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.dialogEnter

// The small pieces the Order and Orders screens share, each the Android form of a web class in styles.css (.segmented, .chip, .tag,
// .cover, .note, .state, .movflag, .modalbox). Only the design tokens are used.

/** Tones of the web .chip and .tag classes. */
enum class Tone(val bg: Color, val fg: Color) {
    Plain(HswColor.paper3, HswColor.ink2),
    Ok(HswColor.successSoft, HswColor.success),
    Warn(HswColor.warnSoft, HswColor.warn),
    Bad(HswColor.errorSoft, HswColor.error),
    Promo(HswColor.accentSoft, HswColor.link),
    Purple(HswColor.purpleSoft, HswColor.purple),
}

/** A number as the store reads it: 6, not 6.0. */
fun n(v: Double?) = v?.let(::jsNum) ?: "–"

@Composable
fun ToneChip(text: String, tone: Tone = Tone.Plain, modifier: Modifier = Modifier) {
    Text(text, modifier.background(tone.bg, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceXs, vertical = HswSize.space3xs), color = tone.fg, style = MaterialTheme.typography.labelMedium, maxLines = 1)
}

/** Open, Copied, Ordered in NAV or Received, in the same chip as the web StatusChip. */
@Composable
fun StatusChip(status: String, received: Boolean = false) {
    if (received) return ToneChip("Received", Tone.Ok)
    ToneChip(OrderStatus.LABEL[status] ?: status, when (status) { OrderStatus.COPIED -> Tone.Warn; OrderStatus.ORDERED -> Tone.Ok; else -> Tone.Plain })
}

/** A short label whose explanation shows when it is tapped, so a row stays clean (the web Tag). */
@Composable
fun Tag(text: String, tip: String, tone: Tone = Tone.Plain, dot: Boolean = false) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.heightIn(min = 28.dp).clip(MaterialTheme.shapes.small).background(tone.bg)
                .clickable(role = Role.Button, onClickLabel = "Why") { open = true }
                .semantics { contentDescription = "$text: $tip" }
                .padding(horizontal = HswSize.spaceXs, vertical = HswSize.space3xs),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs),
        ) {
            if (dot) Canvas(Modifier.size(8.dp)) { drawCircle(tone.fg) }
            Text(text, color = tone.fg, style = MaterialTheme.typography.labelMedium, maxLines = 1)
        }
        DropdownMenu(open, { open = false }, containerColor = HswColor.paper2) {
            Text(tip, Modifier.widthIn(max = 280.dp).padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** Short, Enough or Covered, with a dot (the web .cover chip). */
@Composable
fun CoverChip(c: Cover) = Tag(c.label, c.help, when (c) { Cover.Short -> Tone.Bad; Cover.Even -> Tone.Warn; Cover.Covered -> Tone.Ok }, dot = true)

/** The web .note: a soft teal band, or red when something is wrong. */
@Composable
fun Note(text: String, bad: Boolean = false, modifier: Modifier = Modifier) {
    Text(text, modifier.fillMaxWidth().background(if (bad) HswColor.errorSoft else HswColor.accentSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
        color = if (bad) HswColor.error else HswColor.ink, style = MaterialTheme.typography.bodyMedium)
}

/** The web .state block: a plain line and a muted one, with Try again when it is an error. */
@Composable
fun StateBlock(title: String, detail: String? = null, error: Boolean = false, onRetry: (() -> Unit)? = null, compact: Boolean = false) {
    Column(Modifier.fillMaxWidth().padding(vertical = if (compact) HswSize.spaceXs else HswSize.spaceLg), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(title, style = MaterialTheme.typography.titleMedium, color = if (error) HswColor.error else HswColor.ink, textAlign = TextAlign.Center)
        detail?.let { Muted(it, Modifier.fillMaxWidth()) }
        onRetry?.let { HswButton("Try again", it, primary = false) }
    }
}

/**
 * A few options side by side; the chosen one is outlined in ink (the web .segmented). More than three wrap two to a row. [shelf] also marks the
 * chosen one with the shelf strip: only for an area's own tabs, never a filter.
 */
@Composable
fun <T> Segmented(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier, shelf: Boolean = false) {
    val bounds = remember { mutableStateMapOf<Int, Rect>() }
    val chosen = options.indexOfFirst { it.first == selected }
    val haptics = LocalHapticFeedback.current
    FlowRow(
        modifier.fillMaxWidth().border(1.dp, HswColor.field, MaterialTheme.shapes.small).background(HswColor.paper2, MaterialTheme.shapes.small).padding(HswSize.space3xs)
            .slidingSelection(bounds[chosen], shelf), // the chosen tab's mark, sliding from tab to tab
        horizontalArrangement = Arrangement.spacedBy(HswSize.space3xs), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs),
        maxItemsInEachRow = if (options.size > 3) 2 else options.size.coerceAtLeast(1), // more than three: two a row, so no label is cut short
    ) {
        options.forEachIndexed { i, (value, label) ->
            val on = i == chosen
            Box(
                Modifier.weight(1f).heightIn(min = HswSize.hit).onPlaced { bounds[i] = it.boundsInParent() }.clip(MaterialTheme.shapes.small)
                    .clickable(role = Role.Tab) { if (!on) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick); onSelect(value) }
                    .semantics { contentDescription = label + if (on) ", chosen" else "" }
                    .padding(horizontal = HswSize.spaceSm),
                contentAlignment = Alignment.Center,
            ) { Text(label, style = MaterialTheme.typography.labelLarge, color = tabInk(on), maxLines = 1) }
        }
    }
}

/** A tab's words: ink when chosen, ink-2 otherwise, changing with the sliding mark. */
@Composable
internal fun tabInk(on: Boolean): Color =
    animateColorAsState(if (on) HswColor.ink else HswColor.ink2, ShellMotion.move(HswDuration.durMicro), label = "tabInk").value

/** A labelled drop-down: the web label.inline with a select in it. */
@Composable
fun Picker(label: String, options: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, placeholder: String = "") {
    var open by remember { mutableStateOf(false) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(label, style = MaterialTheme.typography.labelMedium)
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = HswSize.hit).background(if (enabled) HswColor.paper2 else HswColor.paper3, MaterialTheme.shapes.medium)
                    .border(1.dp, if (enabled) HswColor.field else HswColor.rule, MaterialTheme.shapes.medium)
                    .clickable(enabled = enabled, role = Role.DropdownList) { open = true }.padding(horizontal = HswSize.spaceSm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(options.firstOrNull { it.first == selected }?.second ?: placeholder, Modifier.weight(1f), color = if (enabled) HswColor.ink else HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Chevron(open)
            }
            DropdownMenu(open, { open = false }, containerColor = HswColor.paper2) {
                options.forEach { (id, name) ->
                    DropdownMenuItem(text = { Text(name, style = MaterialTheme.typography.bodyLarge, color = if (id == selected) HswColor.ink else HswColor.ink2, fontWeight = if (id == selected) FontWeight.SemiBold else FontWeight.Normal) }, onClick = { open = false; onPick(id) })
                }
            }
        }
    }
}

/** A compact number box for a quantity (the web input.qty). Digits only; Done or leaving the box commits. */
@Composable
fun QtyBox(
    value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, enabled: Boolean = true, placeholder: String = "0",
    highlight: Boolean = false, imeAction: ImeAction = ImeAction.Done, onIme: () -> Unit = {}, onBlur: () -> Unit = {},
    keyboard: KeyboardType = KeyboardType.Number,
) {
    var focused by remember { mutableStateOf(false) }
    BasicTextField(
        value = value, onValueChange = onChange, enabled = enabled, singleLine = true,
        textStyle = MaterialTheme.typography.titleMedium.tabular().copy(color = if (enabled) HswColor.ink else HswColor.muted, textAlign = TextAlign.End, fontWeight = if (highlight) FontWeight.SemiBold else FontWeight.Normal),
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = imeAction),
        keyboardActions = KeyboardActions(onDone = { onIme() }, onNext = { onIme() }),
        cursorBrush = SolidColor(HswColor.focus),
        modifier = modifier.width(84.dp).heightIn(min = HswSize.hit)
            .onFocusChanged { if (focused && !it.isFocused) onBlur(); focused = it.isFocused }
            .semantics { contentDescription = label },
        decorationBox = { inner ->
            Box(
                Modifier.background(if (enabled) HswColor.paper2 else HswColor.paper3, MaterialTheme.shapes.small)
                    .border(if (focused) 2.dp else 1.dp, if (focused) HswColor.focus else if (highlight) HswColor.accentEdge else HswColor.field, MaterialTheme.shapes.small)
                    .padding(horizontal = HswSize.spaceXs, vertical = HswSize.spaceSm),
                contentAlignment = Alignment.CenterEnd,
            ) {
                if (value.isEmpty() && enabled) Text(placeholder, color = HswColor.muted, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Normal))
                inner()
            }
        },
    )
}

/** A label and its value on one line (the web dl rows): the shared [ValueRow]. */
@Composable
fun FactRow(label: String, value: String, strong: Boolean = false) = ValueRow(label, value, strong = strong)

/** The shared card ([HswCard]), under the name the Order screens gave it first. */
@Composable
fun OrderCard(modifier: Modifier = Modifier, selected: Boolean = false, content: @Composable () -> Unit) = HswCard(modifier, selected) { content() }

/** "Are you sure?" before anything that cannot be undone, the same dialog as Home's (the web Confirm). */
@Composable
fun ConfirmDialog(title: String, body: String?, confirmLabel: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = false, cancelLabel: String = "Cancel") {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = body?.let { { Text(it) } },
        confirmButton = { TextButton(onClick = { onDismiss(); onConfirm() }) { Text(confirmLabel, color = if (danger) HswColor.error else HswColor.link) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(cancelLabel, color = HswColor.ink) } },
        containerColor = HswColor.paper2,
        modifier = Modifier.dialogEnter(),
    )
}

/** A popup box with a title and a close cross (the web .modal > .modalbox). Back closes it. */
@Composable
fun HswDialog(title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.fillMaxWidth().padding(HswSize.spaceSm).imePadding().dialogEnter().clip(MaterialTheme.shapes.large).background(HswColor.paper2)
                .verticalScroll(rememberScrollState()).padding(start = HswSize.spaceLg, end = HswSize.spaceXs, top = HswSize.spaceXs, bottom = HswSize.spaceLg),
            verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f).padding(top = HswSize.spaceSm, bottom = HswSize.space2xs).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = onClose) { LineIcon(ICON_CLOSE, HswColor.ink2, description = "Close") }
            }
            Column(Modifier.padding(end = HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) { content() }
        }
    }
}

/**
 * A small "Review" flag shown when an order is under the supplier's minimum order value (the web MovFlag). Tapping it shows the working:
 * how far the order is from the minimum, and any fee. It never stops anything. `float` opens the working above the bar at the bottom.
 */
@Composable
fun MovFlag(check: MovCheck, total: Double, float: Boolean = false) {
    var open by remember { mutableStateOf(false) }
    val reduced = rememberReducedMotion()
    Column {
        Box {
            // In the bar at the bottom ([float]) it is a compact chip, so the bar stays two lines of figures and a button.
            Row(
                Modifier.heightIn(min = if (float) HswSize.control else HswNative.touch).clip(MaterialTheme.shapes.small).background(HswColor.warnSoft).border(1.dp, HswColor.warn, MaterialTheme.shapes.small)
                    .clickable(role = Role.Button) { open = !open }.padding(horizontal = if (float) HswSize.spaceXs else HswSize.spaceSm),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (float) HswSize.space2xs else HswSize.spaceXs),
            ) { LineIcon(ICON_FLAG, HswColor.warn); Text("Review: below minimum", color = HswColor.warn, style = if (float) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge, maxLines = 1) }
            if (float) DropdownMenu(open, { open = false }, containerColor = HswColor.paper2) { Box(Modifier.widthIn(max = 320.dp).padding(HswSize.spaceMd)) { MovPanel(check, total) } }
        }
        if (!float) AnimatedVisibility(open, enter = fadeIn(if (reduced) Motion.reducedFade() else Motion.settle()), exit = fadeOut(Motion.reducedFade())) {
            Column(Modifier.padding(top = HswSize.spaceXs).fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceMd)) { MovPanel(check, total) }
        }
    }
}

@Composable
private fun MovPanel(check: MovCheck, total: Double) {
    val share = (total / check.mov).coerceIn(0.0, 1.0).toFloat()
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Text("Under this supplier’s minimum order value", style = MaterialTheme.typography.titleMedium)
        Box(Modifier.fillMaxWidth().heightIn(min = 8.dp).clip(MaterialTheme.shapes.small).background(HswColor.paper3)
            .semantics { contentDescription = "${money(total)} of ${money(check.mov)}" }) {
            Box(Modifier.fillMaxWidth(share).heightIn(min = 8.dp).background(HswColor.warn))
        }
        FactRow("Order so far", money(total))
        FactRow("Minimum", money(check.mov))
        FactRow("Still to add", money(check.short), strong = true)
        Muted("Amounts exclude GST.${check.note?.let { " Supplier terms: $it." } ?: ""} You can still copy this order, but add more items to reach the minimum first if you can.")
    }
}

/** A thin rule between rows. */
@Composable
fun Rule() = Spacer(Modifier.fillMaxWidth().heightIn(min = 1.dp, max = 1.dp).background(HswColor.rule))

/** Puts text on the clipboard. Returns false when the phone would not take it. */
fun copyText(context: Context, label: String, text: String): Boolean = runCatching {
    (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText(label, text))
}.isSuccess

/** A short beep for a good scan, a lower tone for a miss (the web beep.ts). */
object Beep {
    private val tones by lazy { runCatching { ToneGenerator(AudioManager.STREAM_MUSIC, 60) }.getOrNull() }
    fun ok() { tones?.startTone(ToneGenerator.TONE_PROP_BEEP, 100) }
    fun miss() { tones?.startTone(ToneGenerator.TONE_PROP_NACK, 300) }
}
