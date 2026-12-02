package au.com.hsw.orders.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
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
        Text(value, color = valueColor, style = (if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge).tabular(), maxLines = 2, overflow = TextOverflow.Ellipsis)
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
                        Text(s.value, style = MaterialTheme.typography.titleMedium.tabular(), color = s.color, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
            Box(
                Modifier.minimumInteractiveComponentSize().heightIn(min = HswSize.control).focusRing(source, shape).clip(shape)
                    .background(if (on) HswColor.paper3 else HswColor.paper2)
                    .border(1.dp, if (on) HswColor.ink else HswColor.field, shape)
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

/** Loading inside a list or a card: the shared spinner in a block of [height]. */
@Composable
fun LoadingBlock(height: Dp = 160.dp) {
    Box(Modifier.fillMaxWidth().height(height)) { LoadingState() }
}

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
