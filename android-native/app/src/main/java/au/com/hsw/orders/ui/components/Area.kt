package au.com.hsw.orders.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.res.stringResource
import au.com.hsw.orders.R
import au.com.hsw.orders.ui.theme.Motion
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.ripple
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.BorderStroke
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.theme.rememberReducedMotion

// The pieces every area's screens are built from, so a list, a card, a total or a bar at the bottom looks the same in every area.
// Rules in DESIGN-ANDROID.md ("Inside an area").

/** More line icons, in the same 24 x 24 box and stroke as [LineIcon]'s: a chevron, a cross, plus and minus, a flag, a calendar, a scanner's frame. */
const val ICON_CHEVRON_DOWN = "M6 9l6 6 6-6"
const val ICON_CLOSE = "M6 6l12 12 M18 6L6 18"
const val ICON_PLUS = "M12 5v14 M5 12h14"
const val ICON_MINUS = "M5 12h14"
const val ICON_FLAG = "M5 21V4 M5 4h11l-2 4 2 4H5"
const val ICON_CALENDAR = "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z M4 10h16 M8 3v4 M16 3v4"
const val ICON_SCAN = "M4 8V5a1 1 0 0 1 1-1h3 M16 4h3a1 1 0 0 1 1 1v3 M20 16v3a1 1 0 0 1-1 1h-3 M8 20H5a1 1 0 0 1-1-1v-3 M7 12h10"
/** A chevron pointing on (a row that opens something), bars rising (sales), a page (a quote), a printer, a check mark. */
const val ICON_CHEVRON_RIGHT = "M9 6l6 6-6 6"
const val ICON_CHART = "M4 20h16 M7 16v-5 M12 16V6 M17 16v-8"
const val ICON_DOC = "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M9 13h6 M9 17h6"
const val ICON_PRINT = "M7 9V4h10v5 M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2 M7 14h10v6H7z"
const val ICON_CHECK = "M5 12l5 5 9-10"
/** Arrows up and down: a change on last year, so it never relies on colour alone. */
const val ICON_UP = "M12 19V5 M6 11l6-6 6 6"
const val ICON_DOWN = "M12 5v14 M6 13l6 6 6-6"

/** Figures that line up in a column (OpenType tabular numbers): money, quantities, counts. */
fun TextStyle.tabular(): TextStyle = copy(fontFeatureSettings = "tnum")

/**
 * The one card: paper-2 on the page, a hairline edge, the card radius, 16 dp inside and 8 dp between its lines. [selected] gives it the deep
 * teal edge (a line on the order, the recommended choice). Never put a card inside a card: inside one, separate things with [Rule]s.
 */
@Composable
fun HswCard(modifier: Modifier = Modifier, selected: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val shape = MaterialTheme.shapes.medium
    Column(
        modifier.fillMaxWidth().background(HswColor.paper2, shape)
            .border(if (selected) 2.dp else 1.dp, if (selected) HswColor.accentEdge else HswColor.rule, shape).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
        content = content,
    )
}

/**
 * The first line of a tab's screen, under the area's bar and tabs: what this screen is about (the store, a count), never the area's name again.
 * [detail] is a muted sentence under it; [trailing] sits at the end of the first line (a status chip).
 */
@Composable
fun ScreenLead(text: String, modifier: Modifier = Modifier, detail: String? = null, trailing: (@Composable () -> Unit)? = null) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        if (text.isNotEmpty() || trailing != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            if (text.isNotEmpty()) Text(text, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, color = HswColor.ink2)
            trailing?.invoke()
        }
        detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted) }
    }
}

/** A heading over a group of rows or cards in a list, with an optional count beside it in muted figures. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, count: String? = null) {
    Row(modifier.fillMaxWidth().padding(top = HswSize.spaceXs), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, color = HswColor.ink)
        count?.let { Text(it, style = MaterialTheme.typography.bodyLarge.tabular(), color = HswColor.muted) }
    }
}

/** A label and its value on one line: the label muted at the left, the value at the right in tabular figures. [strong] for a total. */
@Composable
fun ValueRow(label: String, value: String, modifier: Modifier = Modifier, strong: Boolean = false, valueColor: Color = HswColor.ink) {
    Row(modifier.fillMaxWidth().heightIn(min = 28.dp), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), color = if (strong) HswColor.ink else HswColor.muted, style = if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium)
        RollingFigure(value, color = valueColor, style = if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** One figure in a [StatGrid]: its label, the value, and the value's colour when it means something (short, covered). */
data class Stat(val label: String, val value: String, val color: Color = HswColor.ink)

/**
 * Figures side by side in equal columns, so the same figure sits in the same place on every card of a list: the label small and muted, the
 * value under it in tabular figures. More than [columns] wrap to the next row, still in the same columns.
 */
@Composable
fun StatGrid(stats: List<Stat>, modifier: Modifier = Modifier, columns: Int = 4) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        stats.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                row.forEach { s ->
                    Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                        Text(s.label, style = MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        RollingFigure(s.value, style = MaterialTheme.typography.titleMedium, color = s.color, overflow = TextOverflow.Ellipsis)
                    }
                }
                repeat(columns - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

/** A chevron that turns to point up while what it opens is open (a turn of the drawing only; a snap under Reduce Motion). */
@Composable
fun Chevron(open: Boolean, color: Color = HswColor.muted) {
    val reduced = rememberReducedMotion()
    val turn by animateFloatAsState(if (open) 180f else 0f, if (reduced) snap() else ShellMotion.move(HswDuration.durShort), label = "chevron")
    LineIcon(ICON_CHEVRON_DOWN, color, Modifier.graphicsLayer { rotationZ = turn })
}

/**
 * A row that shows or hides more below it (the web details element): the words, then a chevron at the end. A 48 dp target. [title] in the
 * link colour for an aside ("How suggestions work"), in ink for a section of its own ("Store preferences"); [trailing] sits after the words.
 */
@Composable
fun Disclosure(title: String, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier, aside: Boolean = true, trailing: (@Composable () -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = HswNative.touch)
            .clickable(role = Role.Button, onClickLabel = if (open) "Hide" else "Show", onClick = onToggle)
            .semantics { stateDescription = if (open) "Open" else "Closed" },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) {
        Text(title, style = if (aside) MaterialTheme.typography.labelLarge else MaterialTheme.typography.titleMedium, color = if (aside) HswColor.link else HswColor.ink)
        trailing?.invoke()
        Box(Modifier.weight(1f))
        Chevron(open, if (aside) HswColor.link else HswColor.muted)
    }
}

/**
 * What a [Disclosure] shows and hides: it opens downward and fades in (the height grows with the [Motion.reflow] spring, the one place a
 * height animates, as an accordion's does) and closes a little quicker. A plain fade under Reduce Motion. Its rows are [spacing] apart.
 */
@Composable
fun Reveal(open: Boolean, modifier: Modifier = Modifier, spacing: Dp = HswSize.spaceXs, content: @Composable ColumnScope.() -> Unit) {
    val reduced = rememberReducedMotion()
    AnimatedVisibility(
        open, modifier,
        enter = if (reduced) fadeIn(Motion.reducedFade()) else expandVertically(Motion.reflow(), expandFrom = Alignment.Top) + fadeIn(ShellMotion.enter(HswDuration.durMicro)),
        exit = if (reduced) fadeOut(Motion.reducedFade()) else shrinkVertically(ShellMotion.move(HswDuration.durShort), shrinkTowards = Alignment.Top) + fadeOut(ShellMotion.exit()),
    ) { Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(spacing), content = content) }
}

/**
 * Where a tab strip's mark is: the chosen tab's bounds, reached with the [Motion.snap] spring (no bounce) instead of jumping, straight there
 * under Reduce Motion. Null until the tabs are measured.
 */
@Composable
private fun slideTo(target: Rect?): () -> Rect? {
    val reduced = rememberReducedMotion()
    val at = remember { Animatable(Rect.Zero, Rect.VectorConverter) }
    var placed by remember { mutableStateOf(false) }
    LaunchedEffect(target) {
        val t = target ?: return@LaunchedEffect
        if (!placed || reduced) { at.snapTo(t); placed = true } else at.animateTo(t, Motion.snap())
    }
    return { if (placed) at.value else null }
}

/**
 * The chosen option's mark in a [Segmented] control: paper-3 and an ink edge, drawn behind the options as one piece that slides to the chosen
 * one. [target] is the chosen option's bounds in the control's content box. Put it after the control's padding, so it draws in the same box
 * the options are placed in.
 */
@Composable
fun Modifier.slidingSelection(target: Rect?): Modifier {
    val shape = MaterialTheme.shapes.small
    val mark = slideTo(target)
    return drawBehind {
        val r = mark() ?: return@drawBehind
        val edge = 1.dp.toPx()
        val fill = shape.createOutline(r.size, layoutDirection, this)
        val ring = shape.createOutline(Size(r.width - edge, r.height - edge), layoutDirection, this)
        translate(r.left, r.top) {
            drawOutline(fill, HswColor.paper3)
            translate(edge / 2, edge / 2) { drawOutline(ring, HswColor.ink, style = Stroke(edge)) }
        }
    }
}

/**
 * The chosen tab's mark in an area's own tabs: the teal shelf strip along the foot of the row, under the chosen tab's words, sliding from tab
 * to tab. [target] is the chosen tab's bounds in the row's content box.
 */
@Composable
fun Modifier.slidingShelf(target: Rect?): Modifier {
    val mark = slideTo(target)
    return drawBehind {
        val r = mark() ?: return@drawBehind
        val h = HswNative.strip.toPx()
        val inset = HswSize.spaceSm.toPx()
        drawRoundRect(HswColor.accent, Offset(r.left + inset, size.height - h), Size(r.width - 2 * inset, h), CornerRadius(h / 2))
    }
}

/**
 * An area's tab content, moving the way the tabs did: the new tab slides in a short way from the side of the tab that was chosen (from the
 * right when moving right) and fades in, the old one fades out quicker. A plain cross-fade under Reduce Motion. [order] is the tabs' order.
 */
@Composable
fun <T> TabContent(tab: T, order: List<T>, modifier: Modifier = Modifier, content: @Composable (T) -> Unit) {
    val reduced = rememberReducedMotion()
    AnimatedContent(
        tab, modifier.fillMaxSize().clipToBounds(),
        transitionSpec = {
            if (reduced) fadeIn(Motion.reducedFade()) togetherWith fadeOut(Motion.reducedFade())
            else {
                val dir = if (order.indexOf(targetState) >= order.indexOf(initialState)) 1 else -1
                (fadeIn(ShellMotion.enter()) + slideInHorizontally(ShellMotion.enter()) { w -> dir * w / TAB_SLIDE_PART }) togetherWith
                    (fadeOut(ShellMotion.exit()) + slideOutHorizontally(ShellMotion.exit()) { w -> -dir * w / (2 * TAB_SLIDE_PART) })
            }
        },
        label = "tab",
    ) { t -> content(t) }
}

/**
 * Pull to refresh for a list that can already load again: the HSW indicator, a paper-2 disc with the link-teal ring (the colour the loading
 * ring always had), following the finger. [loading] is the list's own loading state ([onRefresh] must set it); the ring shows from a pull
 * until that load ends, never for the first load.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RefreshBox(loading: Boolean, onRefresh: () -> Unit, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val state = rememberPullToRefreshState()
    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(loading) { if (!loading) pulled = false }
    val refreshing = pulled
    PullToRefreshBox(
        refreshing, { pulled = true; onRefresh() }, modifier.fillMaxSize(), state = state,
        indicator = { PullToRefreshDefaults.Indicator(state = state, isRefreshing = refreshing, modifier = Modifier.align(Alignment.TopCenter), containerColor = HswColor.paper2, color = HswColor.link) },
        content = content,
    )
}

/** How far a tab's content slides in: a twelfth of the width, enough to say which way, not a page turn. */
private const val TAB_SLIDE_PART = 12

/**
 * The bar fixed to the bottom of a screen (Order's totals, the Builder's total): paper-2 one step up from the page, a hairline along its top,
 * the main action at the right in thumb reach. Its surface carries on down behind the system navigation bar, so the bar and the phone's own
 * bar read as one.
 */
@Composable
fun BottomBar(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    val density = LocalDensity.current
    val below = WindowInsets.navigationBars.getBottom(density).toFloat()
    Row(
        modifier.fillMaxWidth().drawBehind {
            drawRect(HswColor.paper2, Offset.Zero, Size(size.width, size.height + below))
            drawRect(HswColor.rule, Offset.Zero, Size(size.width, 1.dp.toPx()))
        }.heightIn(min = 72.dp).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceMd),
        content = content,
    )
}

/** How far a list must leave room at its end for a [BottomBar] over it. */
val BottomBarRoom: Dp = 120.dp

/**
 * A filter's choices as chips that wrap to the next line (never scroll sideways, so none is hidden): the chosen one on paper-3 with an ink
 * edge, the rest on paper-2 with a hairline. For filters with more than three choices; an area's own tabs and two or three way switches use
 * the segmented control. Each chip is 40 dp to look at and 48 dp to touch.
 */
@Composable
fun <T> FilterChips(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier) {
    FlowRow(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        options.forEach { (value, label) ->
            val on = value == selected
            val source = remember { MutableInteractionSource() }
            val shape = MaterialTheme.shapes.small
            val fill by animateColorAsState(if (on) HswColor.paper3 else HswColor.paper2, ShellMotion.move(HswDuration.durMicro), label = "chip")
            val edge by animateColorAsState(if (on) HswColor.ink else HswColor.field, ShellMotion.move(HswDuration.durMicro), label = "chipEdge")
            Box(
                Modifier.minimumInteractiveComponentSize().heightIn(min = HswSize.control).pressFeedback(source).focusRing(source, shape).clip(shape)
                    .background(fill)
                    .border(1.dp, edge, shape)
                    .selectable(on, interactionSource = source, indication = ripple(), role = Role.RadioButton) { onSelect(value) }
                    .padding(horizontal = HswSize.spaceSm),
                contentAlignment = Alignment.Center,
            ) { Text(label, style = MaterialTheme.typography.labelLarge.tabular(), color = if (on) HswColor.ink else HswColor.ink2, maxLines = 1) }
        }
    }
}

/**
 * A secondary action as a row in a list of them (the things you might do next with an item, after the one primary): a line icon, the words,
 * a chevron at the end. 52 dp tall, the whole row is the target. Put [Rule]s between rows, or none inside a card's last group.
 */
@Composable
fun ActionRow(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: String? = null, enabled: Boolean = true) {
    val color = if (enabled) HswColor.ink else HswColor.muted
    Row(
        modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(vertical = HswSize.spaceXs),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        icon?.let { LineIcon(it, if (enabled) HswColor.ink2 else HswColor.muted) }
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = color, maxLines = 2, overflow = TextOverflow.Ellipsis)
        LineIcon(ICON_CHEVRON_RIGHT, HswColor.muted, size = 20.dp)
    }
}

/** A quiet way back inside a screen (back to a list): the back arrow and the words in the link colour, 48 dp to touch, no button chrome. */
@Composable
fun BackLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.heightIn(min = HswNative.touch).clip(MaterialTheme.shapes.small).clickable(role = Role.Button, onClick = onClick).padding(end = HswSize.spaceXs),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs),
    ) {
        LineIcon(ICON_BACK, HswColor.link, size = 20.dp)
        Text(text, style = MaterialTheme.typography.labelLarge, color = HswColor.link)
    }
}

/** Loading inside a list or a card: calm placeholder lines in a block of [height], the size of what they stand for, so nothing jumps. */
@Composable
fun LoadingBlock(height: Dp = 160.dp) {
    Skeleton(Modifier.fillMaxWidth().height(height))
}

/**
 * Placeholder lines where content is loading: groups of a heading bar over two shorter lines, in paper-3 with the pill radius, as many as fit.
 * Still (no shimmer, no pulse); it fades in only after [SKELETON_DELAY_MS], so a quick load never flashes it, and the content that replaces it
 * fades in as list rows do. Read out as "Loading".
 */
@Composable
fun Skeleton(modifier: Modifier = Modifier, groups: Int = 4) {
    val label = stringResource(R.string.state_loading)
    val reduced = rememberReducedMotion()
    val shown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(SKELETON_DELAY_MS); shown.animateTo(1f, if (reduced) Motion.reducedFade() else ShellMotion.enter()) }
    val radius = HswSize.radiusPill
    Canvas(modifier.graphicsLayer { alpha = shown.value }.semantics { contentDescription = label }) {
        val r = CornerRadius(radius.toPx())
        val title = 16.dp.toPx(); val line = 12.dp.toPx(); val gap = 8.dp.toPx(); val between = 24.dp.toPx()
        val group = title + 2 * (gap + line)
        var y = 0f
        repeat(groups) { i ->
            if (y + title > size.height) return@Canvas
            drawRoundRect(HswColor.paper3, Offset(0f, y), Size(size.width * (if (i % 2 == 0) 0.45f else 0.38f), title), r)
            listOf(0.86f, 0.62f).forEachIndexed { j, part ->
                val top = y + title + gap + j * (line + gap)
                if (top + line <= size.height) drawRoundRect(HswColor.paper3, Offset(0f, top), Size(size.width * part, line), r)
            }
            y += group + between
        }
    }
}

/** A load shorter than this shows no placeholder at all. */
private const val SKELETON_DELAY_MS = 120L

/** A square 48 dp button holding one line icon (a stepper's minus or plus, removing a line): paper with a hairline ink edge, like [HswButton]'s secondary. */
@Composable
fun HswIconButton(icon: String, description: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.small
    OutlinedButton(
        onClick = onClick, enabled = enabled, interactionSource = source, shape = shape,
        modifier = modifier.size(HswNative.touch).focusRing(source, shape).pressFeedback(source).semantics { contentDescription = description },
        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = HswColor.paper2, contentColor = HswColor.ink, disabledContentColor = HswColor.muted),
        border = BorderStroke(1.dp, if (enabled) HswColor.ink else HswColor.rule),
    ) { LineIcon(icon, if (enabled) HswColor.ink else HswColor.muted) }
}
