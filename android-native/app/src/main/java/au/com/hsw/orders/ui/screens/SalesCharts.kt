package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.ICON_UP
import au.com.hsw.orders.ui.components.ICON_DOWN
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.hsw.orders.domain.compact
import au.com.hsw.orders.domain.niceMax
import au.com.hsw.orders.domain.pctText
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// The Sales charts, drawn natively: the web app's src/Charts.tsx (and its .viz rules in styles.css). Colours are the design tokens only.
// One accent, on the thing that matters: this year (or the chosen bar) is the brand teal; last year and the rest are a lighter neutral step
// (the field grey), so they read as context. Grid lines are few and in the rule colour, axis labels small, muted and in tabular figures; the
// chosen column is shaded paper-3, tracks are paper-3, the comparison mark ink. Every chart has a Table view, a spoken description, and grows
// in only when reduced motion is off.

/** This year or last year: the only two colours a chart uses. */
enum class VizTone(val color: Color) { Ty(HswColor.accent), Ly(HswColor.field) }

private val Tnum = "tnum"

/** The web .sw swatch. */
@Composable
private fun Swatch(tone: VizTone) = Box(Modifier.padding(end = HswSize.spaceXs).size(10.dp).background(tone.color, RoundedCornerShape(2.dp)))

@Composable
fun Legend(items: List<Pair<VizTone, String>>) {
    FlowRow(Modifier.fillMaxWidth().padding(bottom = HswSize.spaceXs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        items.forEach { (tone, label) ->
            Row(verticalAlignment = Alignment.CenterVertically) { Swatch(tone); Text(label, style = MaterialTheme.typography.bodySmall, color = HswColor.ink2) }
        }
    }
}

/** Up or down on last year, as an arrow and words so it never relies on colour alone. */
@Composable
fun Delta(f: Double?, label: String = "on last year") {
    if (f == null) { Text("No comparison", color = HswColor.muted, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold); return }
    val dir = if (f > 0.0005) 1 else if (f < -0.0005) -1 else 0
    val color = when (dir) { 1 -> HswColor.success; -1 -> HswColor.error; else -> HswColor.muted }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
        if (dir != 0) LineIcon(if (dir > 0) ICON_UP else ICON_DOWN, color, size = 14.dp, description = if (dir > 0) "Up" else "Down")
        Text(
            buildAnnotatedString {
                if (dir == 0) append("– ")
                append(pctText(f)); append(" ")
                withStyle(SpanStyle(fontWeight = FontWeight.Normal)) { append(label) }
            },
            color = color, style = MaterialTheme.typography.bodySmall.tabular(), fontWeight = FontWeight.SemiBold,
        )
    }
}

// ---------- Chart card with a chart / table switch ----------

data class TableData(val head: List<String>, val rows: List<List<String>>)

/** A card with a heading, a Chart / Table switch, and either the chart or its figures as a table (at phone width each row stacks, as the web's .cells). */
@Composable
fun ChartCard(title: String, sub: String? = null, table: TableData, legend: (@Composable () -> Unit)? = null, actions: (@Composable () -> Unit)? = null, chart: @Composable () -> Unit) {
    var view by rememberSaveable(title) { mutableStateOf("chart") }
    VizCard {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            SectionHead(title, sub)
            actions?.invoke()
            Segmented(listOf("chart" to "Chart", "table" to "Table"), view, { view = it }, Modifier.semantics { contentDescription = "$title view" })
        }
        if (view == "chart") { legend?.invoke(); chart() } else VizTable(table)
    }
}

/** The web .sheet.viz-card. */
@Composable
fun VizCard(content: @Composable () -> Unit) = HswCard { Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) { content() } }

/** A table that stacks at phone width: the first cell as the row's heading, then each other cell beside its column name. */
@Composable
fun VizTable(t: TableData) {
    Column {
        t.rows.forEachIndexed { i, r ->
            if (i > 0) Rule()
            Column(Modifier.fillMaxWidth().padding(vertical = HswSize.spaceXs)) {
                r.firstOrNull()?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
                r.drop(1).forEachIndexed { j, c ->
                    Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space3xs), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(t.head.getOrElse(j + 1) { "" }, color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
                        Text(c, style = MaterialTheme.typography.bodyMedium.tabular(), fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

/** Grows a chart in once, unless reduced motion is on (the web .viz-card.grow animations). */
@Composable
private fun rememberGrow(key: Any?): Float {
    val reduced = rememberReducedMotion()
    val a = remember(key) { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(key, reduced) { if (reduced) a.snapTo(1f) else a.animateTo(1f, tween(HswDuration.durLong, easing = FastOutSlowInEasing)) }
    return a.value
}

// ---------- Grouped column chart ----------

data class ColumnSeries(val name: String, val tone: VizTone, val values: List<Double>)

/**
 * Columns for each category, this year beside last year. Tapping a column shows its figures (the web's read-out) and selects it; the
 * selected or read column is shaded. Every column is also a button for TalkBack, with all its figures in its description.
 */
@Composable
fun ColumnChart(cats: List<String>, series: List<ColumnSeries>, fmt: (Double) -> String, label: String, selected: Int? = null, onSelect: ((Int) -> Unit)? = null, height: Dp = 232.dp, line: Boolean = false) {
    var hover by remember(cats, series) { mutableStateOf<Int?>(null) }
    val grow = rememberGrow(cats to series)
    val measurer = rememberTextMeasurer()
    val axisStyle = TextStyle(color = HswColor.muted, fontSize = 12.sp, fontFamily = MaterialTheme.typography.bodySmall.fontFamily, fontFeatureSettings = Tnum)
    BoxWithConstraints(Modifier.fillMaxWidth().height(height).semantics { contentDescription = label }) {
        val wDp = maxWidth
        val L = 46.dp; val R = 6.dp; val T = 10.dp; val B = 26.dp
        val iwDp = max(0f, (wDp - L - R).value).dp
        val bandDp = if (cats.isNotEmpty()) iwDp / cats.size else 0.dp
        val top = niceMax(series.flatMap { it.values }.fold(0.0) { a, v -> max(a, v) })
        Canvas(Modifier.fillMaxWidth().height(height)) {
            val l = L.toPx(); val r = R.toPx(); val t = T.toPx(); val b = B.toPx()
            val w = size.width; val ih = size.height - t - b; val iw = max(0f, w - l - r)
            val band = if (cats.isNotEmpty()) iw / cats.size else 0f
            val gap = 2.dp.toPx()
            val barW = max(3.dp.toPx(), min(26.dp.toPx(), (band * 0.78f - gap * (series.size - 1)) / series.size))
            fun y(v: Double) = (t + ih - (v / top) * ih).toFloat()
            // the shaded column behind the bars: the one being read, or the chosen one
            listOfNotNull(selected?.takeIf { it >= 0 }, hover).distinct().forEach { i -> drawRect(HswColor.paper3, Offset(l + band * i, t), Size(band, ih + b)) }
            // Three quiet grid lines (the base, half and the top), hairlines in the rule colour.
            for (f in listOf(0.0, 0.5, 1.0)) {
                val yy = y(f * top)
                drawLine(HswColor.rule, Offset(l, yy), Offset(w - r, yy), 1.dp.toPx())
                val txt = measurer.measure(compact(f * top), axisStyle)
                drawText(txt, topLeft = Offset(l - 8.dp.toPx() - txt.size.width, yy - txt.size.height / 2f))
            }
            val step = max(1, ceil(46.dp.toPx() / max(band, 1f)).toInt())
            // The line view of the same figures (George's Columns / Line switch): a line through each week's value and a dot on each week; last year dashed.
            if (line) series.forEach { s ->
                val c = if (s.tone == VizTone.Ty) HswColor.link else HswColor.muted
                val pts = cats.indices.map { i -> Offset(l + band * (i + 0.5f), t + ih - (((s.values.getOrElse(i) { 0.0 }).coerceAtLeast(0.0) / top) * ih).toFloat() * grow) }
                if (pts.size > 1) drawPath(Path().apply { moveTo(pts[0].x, pts[0].y); pts.drop(1).forEach { lineTo(it.x, it.y) } }, c,
                    style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = if (s.tone == VizTone.Ty) null else PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))))
                pts.forEachIndexed { i, p -> drawCircle(c, (if (i == hover || i == selected) 4.5f else 3f).dp.toPx(), p) }
            }
            cats.forEachIndexed { i, c ->
                val cx = l + band * (i + 0.5f)
                val x0 = cx - (barW * series.size + gap * (series.size - 1)) / 2
                if (!line) series.forEachIndexed { k, s ->
                    val v = s.values.getOrElse(i) { 0.0 }
                    val h = max(if (v > 0) 1f else 0f, ((v / top) * ih).toFloat()) * grow
                    if (h > 0f) {
                        val x = x0 + k * (barW + gap); val y0 = t + ih
                        val rad = min(min(4.dp.toPx(), barW / 2), h)
                        val p = Path().apply {
                            moveTo(x, y0); lineTo(x, y0 - h + rad); quadraticTo(x, y0 - h, x + rad, y0 - h); lineTo(x + barW - rad, y0 - h)
                            quadraticTo(x + barW, y0 - h, x + barW, y0 - h + rad); lineTo(x + barW, y0); close()
                        }
                        drawPath(p, s.tone.color)
                    }
                }
                if (i % step == 0) {
                    val txt = measurer.measure(c, axisStyle)
                    drawText(txt, topLeft = Offset(cx - txt.size.width / 2f, size.height - 8.dp.toPx() - txt.size.height * 0.75f))
                }
            }
        }
        // One tap target per column, over the plot, for touch and TalkBack.
        Row(Modifier.padding(start = L, end = R, top = T).fillMaxWidth().fillMaxHeight()) {
            cats.forEachIndexed { i, c ->
                Box(
                    Modifier.weight(1f).fillMaxHeight()
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, role = Role.Button) { hover = i; onSelect?.invoke(i) }
                        .semantics {
                            contentDescription = "$c: " + series.joinToString(", ") { s -> "${s.name} ${fmt(s.values.getOrElse(i) { 0.0 })}" }
                            if (selected == i) stateDescription = "chosen"
                        },
                )
            }
        }
        hover?.let { i ->
            if (i < cats.size) {
                val cx = L + bandDp * (i + 0.5f)
                val tipW = 184.dp
                val tipX = min(max(cx.value, 92f), max(92f, wDp.value - 92f)).dp
                Column(
                    Modifier.offset(x = tipX - tipW / 2).width(tipW).background(HswColor.paper2, RoundedCornerShape(HswSize.radiusCard))
                        .border(1.dp, HswColor.ink, RoundedCornerShape(HswSize.radiusCard))
                        .clickable(role = Role.Button, onClickLabel = "Close") { hover = null }
                        .padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs),
                ) {
                    Text(cats[i], style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                    series.forEach { s ->
                        Row(Modifier.fillMaxWidth().padding(top = HswSize.space3xs), verticalAlignment = Alignment.CenterVertically) {
                            Swatch(s.tone)
                            Text(s.name, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                            Text(fmt(s.values.getOrElse(i) { 0.0 }), Modifier.padding(start = HswSize.spaceSm), style = MaterialTheme.typography.bodySmall.tabular(), fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
    }
}

// ---------- Horizontal bars: rankings and top lists ----------

data class BarRow(val key: String, val label: String, val value: Double, val text: String, val sub: String? = null, val compare: Double? = null, val tone: VizTone? = null)

/** Bars for a ranking or a top list: label and value on one line, the bar under them (the phone layout of the web .barlist). */
@Composable
fun BarList(rows: List<BarRow>, selected: String? = null, onSelect: ((String) -> Unit)? = null, tone: VizTone = VizTone.Ty, empty: String = "Nothing to show.") {
    if (rows.isEmpty()) { Muted(empty, Modifier.padding(vertical = HswSize.spaceLg)); return }
    val max = rows.fold(1.0) { a, r -> max(a, max(r.value, r.compare ?: 0.0)) }
    val grow = rememberGrow(rows)
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        rows.forEach { r ->
            val on = selected == r.key
            var m = Modifier.fillMaxWidth().heightIn(min = if (onSelect != null) HswSize.hit else 40.dp).clip(MaterialTheme.shapes.small)
            if (on) m = m.background(HswColor.paper3)
            if (onSelect != null) m = m.clickable(role = Role.Button) { onSelect(r.key) }.semantics { if (on) stateDescription = "chosen" }
            Column(m.padding(horizontal = HswSize.spaceXs, vertical = HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(r.label, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        r.sub?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    Text(r.text, Modifier.padding(start = HswSize.spaceSm), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium.tabular(), maxLines = 1)
                }
                Box(Modifier.fillMaxWidth().height(12.dp)) {
                    val shape = RoundedCornerShape(topEnd = 4.dp, bottomEnd = 4.dp)
                    Box(Modifier.fillMaxWidth().height(12.dp).background(HswColor.paper3, shape))
                    Box(
                        Modifier.fillMaxWidth().height(12.dp)
                            .graphicsLayer { scaleX = (max(0.0, r.value) / max).toFloat() * grow; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f) }
                            .background(if (selected != null && !on) VizTone.Ly.color else (r.tone ?: tone).color, shape),
                    )
                    r.compare?.let { c ->
                        Canvas(Modifier.fillMaxWidth().height(12.dp)) {
                            val x = (max(0.0, c) / max).toFloat() * size.width
                            drawRect(HswColor.ink, Offset(x, -3.dp.toPx()), Size(2.dp.toPx(), size.height + 6.dp.toPx()))
                        }
                    }
                }
            }
        }
    }
}

// ---------- Donut ----------

data class DonutPart(val key: String, val label: String, val value: Double, val tone: VizTone)

/** A ring of parts with the total (or the part being read) in the middle, and a key under it that also reads each part. */
@Composable
fun Donut(parts: List<DonutPart>, centre: String, sub: String, fmt: (Double) -> String, selected: String? = null, onSelect: ((String) -> Unit)? = null, size: Dp = 168.dp) {
    var hover by remember(parts) { mutableStateOf<String?>(null) }
    val total = parts.fold(0.0) { a, p -> a + max(0.0, p.value) }
    val shown = hover ?: selected
    val part = parts.firstOrNull { it.key == shown }
    val grow = rememberGrow(parts)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HswSize.spaceLg)) {
        Box(
            Modifier.size(size).semantics { contentDescription = "$sub: " + parts.joinToString(", ") { "${it.label} ${fmt(it.value)}" } }
                .graphicsLayer { scaleX = 0.9f + 0.1f * grow; scaleY = 0.9f + 0.1f * grow; alpha = grow },
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(size)) {
                val sw = 22.dp.toPx()
                val rad = (this.size.width - sw) / 2
                val topLeft = Offset(sw / 2, sw / 2); val arc = Size(rad * 2, rad * 2)
                drawCircle(HswColor.paper3, rad, style = Stroke(sw))
                if (total > 0) {
                    val gapDeg = if (parts.size > 1) (3.dp.toPx() / rad) * 180f / PI.toFloat() else 0f
                    var start = -90f
                    parts.forEach { p ->
                        val sweep = (max(0.0, p.value) / total * 360).toFloat()
                        val dim = shown != null && shown != p.key
                        if (sweep - gapDeg > 0) drawArc(p.tone.color.copy(alpha = if (dim) 0.55f else 1f), start, sweep - gapDeg, false, topLeft, arc, style = Stroke(sw))
                        start += sweep
                    }
                }
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(part?.let { fmt(it.value) } ?: centre, style = MaterialTheme.typography.titleLarge.tabular(), color = HswColor.ink)
                Text(part?.label ?: sub, style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
            }
        }
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            parts.forEach { p ->
                val on = shown == p.key
                Row(
                    Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small).background(if (on) HswColor.paper3 else Color.Transparent)
                        .clickable(role = Role.Button) { hover = if (hover == p.key) null else p.key; onSelect?.invoke(p.key) }
                        .semantics { contentDescription = "${p.label}: ${fmt(p.value)}" }
                        .padding(horizontal = HswSize.spaceSm),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Swatch(p.tone)
                    Text(p.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    Text("${if (total > 0) (p.value / total * 100).roundToInt() else 0}%", Modifier.padding(start = HswSize.spaceMd), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium.tabular())
                }
            }
        }
    }
}

// ---------- Rank meter ----------

/** Where a store sits in the league: the fill is how many stores it is ahead of. */
@Composable
fun Meter(rank: Int, of: Int, label: String, text: String, selected: Boolean = false, onSelect: (() -> Unit)? = null) {
    val ahead = if (of > 1) (of - rank).toFloat() / (of - 1) else 1f
    val grow = rememberGrow(rank to of)
    var m = Modifier.fillMaxWidth().heightIn(min = if (onSelect != null) HswSize.hit else 40.dp).clip(MaterialTheme.shapes.small)
    if (selected) m = m.background(HswColor.paper3)
    if (onSelect != null) m = m.clickable(role = Role.Button) { onSelect() }.semantics { if (selected) stateDescription = "chosen" }
    Column(m.padding(horizontal = HswSize.spaceXs, vertical = HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            Text(text, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium.tabular(), maxLines = 1)
        }
        val shape = RoundedCornerShape(topEnd = 4.dp, bottomEnd = 4.dp)
        Box(Modifier.fillMaxWidth().height(10.dp).clip(shape).background(HswColor.paper3)) {
            Box(
                Modifier.fillMaxWidth().height(10.dp)
                    .graphicsLayer { scaleX = max(0.03f, ahead) * grow; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f) }
                    .background(HswColor.accent, shape),
            )
        }
    }
}

/** The web .viz-pick: a soft pill under a chart saying what was picked. */
@Composable
fun VizPick(content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().background(HswColor.paper3, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs), verticalAlignment = Alignment.CenterVertically) { content() }
}
