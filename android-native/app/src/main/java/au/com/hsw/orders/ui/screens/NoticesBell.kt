package au.com.hsw.orders.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.popOnChange
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.Notice
import au.com.hsw.orders.domain.NoticeLevel
import au.com.hsw.orders.domain.Target
import au.com.hsw.orders.ui.NoticesState
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.rememberReducedMotion

private val LEVEL_WORD = mapOf(NoticeLevel.Bad to "Urgent", NoticeLevel.Warn to "Check", NoticeLevel.Info to "For your information")
/** "Urgent", "Check" or "For your information": the word for a notice's level, shared with Home. */
internal fun noticeLevelWord(level: NoticeLevel): String = LEVEL_WORD.getValue(level)
private const val BELL = "M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7 M10 20a2 2 0 0 0 4 0"
private const val PHONE_MAX_DP = 704 // the web's phone layout: 44rem and under

/**
 * The bell in the top bar: what needs attention, one line each, with a button that goes straight to it (the web app's Notifications.tsx).
 * Opening it looks again and records `notices_open`; nothing is marked or hidden until the person taps Hide or Mark all read.
 */
@Composable
fun NoticesBell(state: NoticesState, onHide: (List<Notice>) -> Unit, onDone: (String) -> Unit, onGo: (Target) -> Unit, onReload: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    val count = state.badge.count
    val urgent = state.badge.urgent
    Box {
        TextButton(
            onClick = { if (!open) { onReload(); Usage.track("notices_open", mapOf("count" to count)) }; open = !open },
            modifier = Modifier.size(HswSize.hit).semantics { contentDescription = if (count > 0) "Notifications, $count to look at${if (urgent) ", some urgent" else ""}" else "Notifications, none" },
            contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
        ) {
            val path = remember { PathParser().parsePathString(BELL).toPath() }
            Canvas(Modifier.size(20.dp)) {
                withTransform({ scale(size.width / 24f, size.width / 24f, pivot = Offset.Zero) }) {
                    drawPath(path, HswColor.ink2, style = Stroke(width = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
            }
        }
        // The count arrives with a small grow and fade, and pops when it changes while shown (scale only; a plain fade under Reduce Motion).
        val reduced = rememberReducedMotion()
        AnimatedVisibility(
            count > 0, Modifier.align(Alignment.TopEnd),
            enter = if (reduced) fadeIn(Motion.reducedFade()) else fadeIn(ShellMotion.enter()) + scaleIn(Motion.pop(), initialScale = 0.6f),
            exit = if (reduced) fadeOut(Motion.reducedFade()) else fadeOut(ShellMotion.exit()) + scaleOut(ShellMotion.exit(), targetScale = 0.6f),
        ) {
            Text(
                if (count > 99) "99+" else "$count",
                Modifier.popOnChange(count).padding(top = 2.dp).heightIn(min = 20.dp).widthIn(min = 20.dp)
                    .background(if (urgent) HswColor.error else HswColor.ink, MaterialTheme.shapes.extraLarge).padding(horizontal = HswSize.space3xs),
                color = HswColor.paper2, style = MaterialTheme.typography.labelMedium.tabular(), fontWeight = FontWeight.SemiBold,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
        if (open) NoticePanel(state, onClose = { open = false }, onHide = onHide, onDone = onDone, onGo = { t -> open = false; onGo(t) }, onReload = onReload)
    }
}

/** The panel under the bell. On a phone it spans the screen under the top bar, as the web's does; back or a tap outside closes it. */
@Composable
private fun NoticePanel(state: NoticesState, onClose: () -> Unit, onHide: (List<Notice>) -> Unit, onDone: (String) -> Unit, onGo: (Target) -> Unit, onReload: () -> Unit) {
    val config = LocalConfiguration.current
    val phone = config.screenWidthDp <= PHONE_MAX_DP
    val width = if (phone) (config.screenWidthDp - 2 * 16).dp else 416.dp
    val maxH = minOf(544, config.screenHeightDp - 144).coerceAtLeast(240).dp
    val gap = with(LocalDensity.current) { HswSize.spaceXs.roundToPx() }
    val margin = with(LocalDensity.current) { HswSize.spaceMd.roundToPx() }
    val place = remember(phone, gap, margin) {
        object : PopupPositionProvider {
            override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
                val x = if (phone) margin else (anchorBounds.right - popupContentSize.width).coerceIn(margin, (windowSize.width - popupContentSize.width - margin).coerceAtLeast(margin))
                return IntOffset(x, anchorBounds.bottom + gap)
            }
        }
    }
    val reduced = rememberReducedMotion()
    val rise = remember { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(Unit) { rise.animateTo(1f, if (reduced) Motion.reducedFade() else Motion.settle()) }
    Popup(popupPositionProvider = place, onDismissRequest = onClose, properties = PopupProperties(focusable = true)) {
        Column(
            Modifier.width(width).heightIn(max = maxH)
                .graphicsLayer { alpha = rise.value; translationY = (1f - rise.value) * 12.dp.toPx() }
                .shadow(12.dp, MaterialTheme.shapes.medium).clip(MaterialTheme.shapes.medium)
                .background(HswColor.paper2).border(1.dp, HswColor.ink, MaterialTheme.shapes.medium)
                .verticalScroll(rememberScrollState()).padding(HswSize.spaceMd)
                .semantics { contentDescription = "Notifications" },
            verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Notifications", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                if (state.shown.isNotEmpty()) Quiet("Mark all read", { onHide(state.shown) })
            }
            when {
                state.loading && state.shown.isEmpty() -> Text("Checking…", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
                state.shown.isEmpty() -> Text("Nothing needs your attention right now.", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
                else -> state.shown.forEach { n -> NoticeRow(n, onHide, onDone, onGo) }
            }
            if (state.partial) Row(
                Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(start = HswSize.spaceMd, end = HswSize.spaceXs).semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Some checks could not load, so this list may be missing things.", Modifier.weight(1f).padding(vertical = HswSize.spaceSm), style = MaterialTheme.typography.bodyMedium)
                Quiet("Try again", onReload)
            }
            Text("Hidden items come back after a day (a week for information) if the problem is still there.", color = HswColor.muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** One notice: a coloured edge for how urgent it is, what and where, and Open, Done (a reminder) and Hide. */
@Composable
private fun NoticeRow(n: Notice, onHide: (List<Notice>) -> Unit, onDone: (String) -> Unit, onGo: (Target) -> Unit) {
    val edge = when (n.level) { NoticeLevel.Bad -> HswColor.error; NoticeLevel.Warn -> HswColor.warn; NoticeLevel.Info -> HswColor.accentEdge }
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium)) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(edge))
        Column(Modifier.weight(1f).padding(start = HswSize.spaceMd - 4.dp, end = HswSize.spaceSm, top = HswSize.spaceSm, bottom = HswSize.spaceSm), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
                Text("${LEVEL_WORD[n.level]}, ${n.group}", color = HswColor.muted, style = MaterialTheme.typography.bodySmall)
                Text(n.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                n.detail?.let { Text(it, color = HswColor.muted, style = MaterialTheme.typography.bodyMedium) }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                n.go?.let { g -> HswButton("Open", { onGo(g) }, primary = false) }
                n.done?.let { id -> HswButton("Done", { onDone(id) }, primary = false) }
                Quiet("Hide", { onHide(listOf(n)) })
            }
        }
    }
}
