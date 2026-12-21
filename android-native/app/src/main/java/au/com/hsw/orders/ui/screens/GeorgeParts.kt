package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.rememberWithCamera
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.material3.LocalTextStyle
import android.Manifest
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import au.com.hsw.orders.data.FunctionError
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.data.MemoryRow
import au.com.hsw.orders.domain.ChartSpec
import au.com.hsw.orders.domain.Choice
import au.com.hsw.orders.domain.DraftLine
import au.com.hsw.orders.domain.DraftMeta
import au.com.hsw.orders.domain.Measured
import au.com.hsw.orders.domain.QuoteCard
import au.com.hsw.orders.domain.REMINDER_MAX_TEXT
import au.com.hsw.orders.domain.ReminderDraft
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.advance
import au.com.hsw.orders.domain.checkReminder
import au.com.hsw.orders.domain.chosen
import au.com.hsw.orders.domain.compact
import au.com.hsw.orders.domain.draftSummary
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.jsNumber
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.reminderWhen
import au.com.hsw.orders.domain.spaceQuestion
import au.com.hsw.orders.domain.wholeDollars
import au.com.hsw.orders.domain.wholeQty
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

// The pieces of George's screen (the web's GeorgeStar, Reveal, GeorgeChart, GeorgeDraft, GeorgeReminder, GeorgeQuote, GeorgeMemory and SpaceMeasure).

// ---------- The star ----------

private const val POINTS = 8
private const val OUTER = 47f
private const val INNER = OUTER * 0.57f
private const val SHARPNESS = 1.5

/** George's eight-point star: soft points from a polar curve, in a 100 by 100 box (the web's GeorgeStar). */
object StarShape : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val s = size.minDimension / 100f
        val p = Path()
        val steps = 288
        for (i in 0 until steps) {
            val a = 2 * PI * i / steps - PI / 2
            val wave = (1 + cos(POINTS * (a + PI / 2))) / 2
            val r = INNER + (OUTER - INNER) * wave.pow(SHARPNESS).toFloat()
            val x = (50 + r * cos(a)).toFloat() * s; val y = (50 + r * sin(a)).toFloat() * s
            if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
        }
        p.close()
        return Outline.Generic(p)
    }
}

/** The star in its colour, a little lighter at the top and darker at the bottom. */
@Composable
fun GeorgeStar(modifier: Modifier = Modifier, color: Color = HswColor.accent) {
    Box(modifier.background(Brush.verticalGradient(listOf(lerp(color, Color.White, 0.12f), lerp(color, Color.Black, 0.10f))), StarShape))
}

// ---------- Icons: the web's own outline icons, drawn from the same path data ----------

private fun outline(name: String, vararg paths: String, width: Float = 2f): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
    paths.forEach { addPath(PathParser().parsePathString(it).toNodes(), fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = width, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) }
}.build()

object GeorgeIcons {
    val attach by lazy { outline("attach", "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48") }
    val mic by lazy { outline("mic", "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3") }
    val talk by lazy { outline("talk", "M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4") }
    val send by lazy { outline("send", "M12 19V5M5 12l7-7 7 7", width = 2.2f) }
    val aloudOn by lazy { outline("aloud", "M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13") }
    val aloudOff by lazy { outline("quiet", "M11 5 6 9H3v6h3l5 4zM16 9.5l5 5M21 9.5l-5 5") }
}

// ---------- Words ----------

/** George's words, with each "- " line set as a list line whose wrapped text lines up under itself. Other line breaks are kept. */
fun georgeWords(text: String): AnnotatedString = buildAnnotatedString {
    val lines = text.split("\n")
    fun item(l: String?) = l?.startsWith("- ") == true
    lines.forEachIndexed { i, l ->
        if (item(l)) withStyle(ParagraphStyle(textIndent = TextIndent(restLine = 0.9.em))) { append("• "); append(l.substring(2)) }
        else append(l + if (i < lines.size - 1 && !item(lines.getOrNull(i + 1))) "\n" else "")
    }
}

/**
 * An answer that has already passed every check, shown a few words at a time so the reply feels alive. TalkBack gets the whole text at once, and
 * anyone who has turned animations off gets it instantly. onDone fires once the whole text is showing and the answer is final (or when it leaves
 * the screen while final), so it is never typed out a second time.
 */
@Composable
fun Reveal(text: String, final: Boolean, reduced: Boolean, onGrow: () -> Unit, onDone: () -> Unit, modifier: Modifier = Modifier) {
    var shown by remember { mutableIntStateOf(if (reduced) text.length else 0) }
    val done by rememberUpdatedState(onDone)
    val grow by rememberUpdatedState(onGrow)
    val isFinal by rememberUpdatedState(final)
    DisposableEffect(Unit) { onDispose { if (isFinal) done() } }
    LaunchedEffect(text, final) {
        if (reduced) shown = text.length
        if (shown > text.length) shown = 0 // the text was replaced by a shorter one
        while (shown < text.length) { withFrameNanos { }; shown = advance(shown, text); grow() }
        if (final) done()
    }
    Text(georgeWords(text.take(shown)), modifier.semantics { contentDescription = text })
}

// ---------- Small controls ----------

/** The web's .george-pill: a quiet outlined choice. */
@Composable
fun GeorgePill(label: String, onClick: () -> Unit, enabled: Boolean = true, wrap: Boolean = false) {
    Box(
        Modifier.heightIn(min = HswSize.hit).border(1.dp, HswColor.rule, MaterialTheme.shapes.small)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = HswSize.spaceSm, vertical = HswSize.space2xs),
        contentAlignment = Alignment.CenterStart,
    ) { Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = if (enabled) HswColor.ink2 else HswColor.muted, softWrap = wrap, maxLines = if (wrap) Int.MAX_VALUE else 1) }
}

/** A quiet text button (the web's .quiet). */
@Composable
fun Quiet(label: String, onClick: () -> Unit, enabled: Boolean = true, pressed: Boolean = false, description: String? = null) {
    TextButton(onClick, enabled = enabled, modifier = Modifier.heightIn(min = HswSize.hit).then(if (pressed) Modifier.border(1.dp, HswColor.ink, MaterialTheme.shapes.small) else Modifier)
        .then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier)) {
        Text(label, color = if (pressed) HswColor.ink else HswColor.ink2, style = MaterialTheme.typography.bodyMedium)
    }
}

/** A line that opens to show more (the web's details and summary). */
@Composable
fun Details(summary: String, content: @Composable () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column {
        Text(summary + if (open) " ▴" else " ▾", Modifier.heightIn(min = HswSize.hit).clickable(role = Role.Button) { open = !open }.padding(vertical = HswSize.spaceSm),
            color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        if (open) content()
    }
}

// ---------- A chart in the chat ----------

private fun tone(t: String?) = if (t == "ly") VizTone.Ly else VizTone.Ty

/** A chart drawn from the rows an answer was worked from (never from the model's words), with chart and table views like the rest of the app. */
@Composable
fun GeorgeChart(spec: ChartSpec) {
    val table = TableData(spec.table.head, spec.table.rows)
    when (spec) {
        is ChartSpec.Columns -> {
            // Weekly figures can also be a line: this switch, or asking George "Line chart?" (which arrives as spec.shape).
            var shape by remember(spec) { mutableStateOf(spec.shape) }
            ChartCard(spec.title, spec.sub, table, legend = if (spec.series.size > 1) ({ Legend(spec.series.map { tone(it.tone) to it.name }) }) else null,
                actions = { Segmented(listOf("columns" to "Columns", "line" to "Line"), shape, { shape = it }, Modifier.semantics { contentDescription = "${spec.title} shape" }) }) {
                ColumnChart(spec.cats, spec.series.map { ColumnSeries(it.name, tone(it.tone), it.values) },
                    fmt = if (spec.money) ({ n -> if (n >= 1000) "$${compact(n)}" else wholeDollars(n) }) else ({ n -> jsNum(Math.round(n * 10) / 10.0) }), label = spec.label, height = 180.dp, line = shape == "line")
            }
        }
        is ChartSpec.Bars -> ChartCard(spec.title, spec.sub, table) { BarList(spec.rows.map { BarRow(it.key, it.label, it.value, it.text, it.sub, tone = it.tone?.let(::tone)) }) }
    }
}

// ---------- A draft order ----------

private enum class CardState { Open, Busy, Done, Discarded }

/**
 * A draft order George prepared. Nothing is ordered until the person taps Add: then each ticked line goes into the store's order for this vendor through
 * the Order screen's own functions. The person can untick a line or change a quantity first, and see why each line is there.
 */
@Composable
fun GeorgeDraftCard(meta: DraftMeta, lines: List<DraftLine>, vm: GeorgeViewModel, onMessage: (String) -> Unit) {
    val rows = remember(meta.id) { mutableStateListOf(*lines.map { Choice(it, true, it.qty) }.toTypedArray()) }
    var state by remember(meta.id) { mutableStateOf(CardState.Open) }
    var asking by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val picked = chosen(rows)
    val units = picked.sumOf { wholeQty(it.qty) }
    if (state == CardState.Done) { Muted("Added to your order for vendor ${meta.vendorNo}.", Modifier.semantics { liveRegion = LiveRegionMode.Polite }); return }
    if (state == CardState.Discarded) { Muted("Draft discarded. Nothing was ordered.", Modifier.semantics { liveRegion = LiveRegionMode.Polite }); return }
    OrderCard {
        Muted("Draft order, vendor ${meta.vendorNo}. Untick a line or change a quantity before you add it.${if (meta.tags.isNotEmpty()) " Store tags used: ${meta.tags.joinToString(", ")}." else ""}")
        rows.forEachIndexed { i, c ->
            Rule()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).heightIn(min = HswSize.hit).clickable(role = Role.Checkbox) { rows[i] = c.copy(keep = !c.keep) }.semantics { contentDescription = "Include ${c.line.itemCode}" }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(c.keep, null, colors = CheckboxDefaults.colors(checkedColor = HswColor.accent, checkmarkColor = HswColor.accentInk, uncheckedColor = HswColor.field))
                    Column(Modifier.padding(start = HswSize.spaceXs)) {
                        Text(c.line.itemCode, style = MaterialTheme.typography.titleMedium)
                        Text(c.line.description, style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                    }
                }
                QtyBox(if (c.qty == 0) "" else "${c.qty}", { v -> rows[i] = c.copy(qty = v.filter(Char::isDigit).take(6).toIntOrNull() ?: 0) }, "Quantity for ${c.line.itemCode}")
            }
            Details("Why") { Muted(c.line.why) }
        }
        if (meta.skipped > 0) Muted(if (meta.skipped == 1) "1 smaller line was left out to keep this short." else "${meta.skipped} smaller lines were left out to keep this short.")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Discard", { vm.markDraft(meta, "discarded"); state = CardState.Discarded }, primary = false, enabled = state != CardState.Busy)
            HswButton(if (state == CardState.Busy) "Adding" else "Add ${picked.size} to my order", { asking = true }, enabled = picked.isNotEmpty() && state != CardState.Busy)
        }
    }
    if (asking) ConfirmDialog(
        "Add ${picked.size} line${if (picked.size == 1) "" else "s"} to your order?", "$units units for vendor ${meta.vendorNo}. You can still change the order afterwards on the Order screen.", "Add to my order",
        onConfirm = {
            state = CardState.Busy
            scope.launch {
                try {
                    val r = vm.addDraft(meta, rows.toList())
                    if (r.added.size + r.changed.size == 0) { onMessage(draftSummary(r)); state = CardState.Open; return@launch }
                    onMessage(draftSummary(r)); vm.markDraft(meta, "applied"); state = CardState.Done
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    onMessage("Could not add to your order: ${e.message ?: "try again"}"); state = CardState.Open
                }
            }
        },
        onDismiss = { asking = false },
    )
}

// ---------- A reminder ----------

/**
 * A reminder George prepared. Nothing is saved until the person taps Save: they can change the words or the time first. It is saved as them (theirs
 * alone) and shown in the bell when it is due, as on the web, and as a notification on this phone.
 */
@Composable
fun GeorgeReminderCard(draft: ReminderDraft, vm: GeorgeViewModel, onMessage: (String) -> Unit) {
    val context = LocalContext.current
    var words by remember(draft) { mutableStateOf(draft.text) }
    var due by remember(draft) { mutableStateOf(parseInstant(draft.dueAt)?.atZone(ZoneId.systemDefault())?.toLocalDateTime()) }
    var state by remember(draft) { mutableStateOf(CardState.Open) }
    var problem by remember(draft) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val notify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val at = due?.atZone(ZoneId.systemDefault())?.toInstant()
    if (state == CardState.Done) { Muted("Saved. It will show in the bell, and as a notification, ${if (at != null) "from ${reminderWhen(at)}" else "when it is due"}.", Modifier.semantics { liveRegion = LiveRegionMode.Polite }); return }
    if (state == CardState.Discarded) { Muted("Reminder discarded. Nothing was saved.", Modifier.semantics { liveRegion = LiveRegionMode.Polite }); return }
    OrderCard {
        Muted("Reminder to check. Change anything, then save it.")
        HswField("What", words, { words = it.take(REMINDER_MAX_TEXT) })
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            Text("When", style = MaterialTheme.typography.labelMedium, color = HswColor.ink)
            Row(
                Modifier.fillMaxWidth().heightIn(min = HswSize.hit).background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.field, MaterialTheme.shapes.medium)
                    .clickable(role = Role.Button, onClickLabel = "Choose the date and time") {
                        val d = due ?: LocalDateTime.now().plusHours(1)
                        DatePickerDialog(context, { _, y, m, day ->
                            TimePickerDialog(context, { _, h, min -> due = LocalDateTime.of(y, m + 1, day, h, min) }, d.hour, d.minute, false).show()
                        }, d.year, d.monthValue - 1, d.dayOfMonth).show()
                    }
                    .semantics { contentDescription = "When, ${at?.let(::reminderWhen) ?: "not set"}" }
                    .padding(horizontal = HswSize.spaceSm),
                verticalAlignment = Alignment.CenterVertically,
            ) { Text(at?.let(::reminderWhen) ?: "", Modifier.weight(1f)); Text("▾", color = HswColor.muted) }
        }
        if (problem.isNotEmpty()) Text(problem, color = HswColor.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Discard", { state = CardState.Discarded }, primary = false, enabled = state != CardState.Busy)
            HswButton(if (state == CardState.Busy) "Saving" else "Save reminder", {
                val why = checkReminder(words, at?.toEpochMilli())
                if (why.isNotEmpty()) { problem = why; return@HswButton }
                problem = ""; state = CardState.Busy
                scope.launch {
                    val r = vm.saveReminder(words, at!!)
                    if (r.isNotEmpty()) { state = CardState.Open; problem = r; onMessage(r); return@launch }
                    onMessage("Reminder saved.")
                    state = CardState.Done
                    if (Build.VERSION.SDK_INT >= 33 && !GeorgeReminders.mayNotify(context)) notify.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }, enabled = state != CardState.Busy)
        }
    }
}

// ---------- A quote or customer order made by chatting ----------

/** The quote or customer order George prepared by asking: shown to check, saved only when the person taps Save. */
@Composable
fun GeorgeQuoteCard(card: QuoteCard, active: Boolean, vm: GeorgeViewModel, onMessage: (String) -> Unit) {
    var busy by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val q = card.quote; val c = q.customer; val totals = card.computed
    OrderCard(Modifier.semantics { contentDescription = "${q.docType} to check" }) {
        Text(buildAnnotatedString { withStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold)) { append(q.docType) }; append(" for ${q.storeName}") })
        Muted(listOf(c.name, c.phone, c.email, c.address).filter { it.isNotEmpty() }.joinToString(", "))
        totals.lines.forEach { l ->
            Row(verticalAlignment = Alignment.Top) {
                Text("${jsNum(l.qty)} × ${l.description} (${l.code})", Modifier.weight(1f))
                Text(money(l.totalCents), style = LocalTextStyle.current.tabular())
            }
        }
        if (totals.deliveryCents > 0) Row { Text("Delivery", Modifier.weight(1f)); Text(money(totals.deliveryCents), style = LocalTextStyle.current.tabular()) }
        if (totals.installCents > 0) Row { Text("Installation", Modifier.weight(1f)); Text(money(totals.installCents), style = LocalTextStyle.current.tabular()) }
        Text("Total ${money(totals.totalCents)}", style = LocalTextStyle.current.tabular(), fontWeight = FontWeight.SemiBold)
        Muted("GST included ${money(totals.gstCents)}")
        when {
            saved.isNotEmpty() -> Muted("Saved as $saved. Open it under Quote, Documents${if (q.docType == DocType.ORDER) "; it is also listed on the Order screen to be ordered" else ""}.", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            active -> HswButton(if (busy) "Saving…" else "Save", {
                if (busy || saved.isNotEmpty()) return@HswButton
                busy = true
                scope.launch {
                    try { val n = vm.saveFlow(); saved = n; onMessage("Saved $n.") }
                    catch (e: Exception) { if (e is CancellationException) throw e; onMessage(e.message ?: "Could not save it. Try again.") }
                    finally { busy = false }
                }
            }, enabled = !busy && totals.problems.isEmpty())
            else -> Muted("Changed below.")
        }
    }
}

// ---------- What George remembers ----------

private val MEMORY_LABEL = mapOf("report_by" to "Group sales reports by", "period" to "Period in sales reports")
private val MEMORY_CHOICES = mapOf(
    "report_by" to listOf("category" to "Category", "vendor" to "Vendor", "division" to "Division", "status" to "Status", "item" to "Item", "store" to "Store"),
    "period" to listOf("weeks:4" to "Last 4 weeks", "weeks:8" to "Last 8 weeks", "weeks:13" to "Last 13 weeks", "month" to "This month", "last_month" to "Last month"),
)

/** What the person asked George to remember, theirs alone: change it or remove it. Nothing is shown until there is something. */
@Composable
fun GeorgeMemory(rows: List<MemoryRow>, vm: GeorgeViewModel) {
    if (rows.isEmpty()) return
    Muted("What George remembers for you.")
    rows.forEach { row ->
        val label = MEMORY_LABEL[row.key] ?: row.key
        val choices = MEMORY_CHOICES[row.key].orEmpty()
        val options = (if (choices.any { it.first == row.value }) emptyList() else listOf(row.value to "Last ${row.value.removePrefix("weeks:")} weeks")) + choices
        Row(verticalAlignment = Alignment.Bottom) {
            Picker(label, options, row.value, { vm.changeMemory(row, it) }, Modifier.weight(1f))
            Quiet("Forget", { vm.forgetMemory(row) }, description = "Forget: $label")
        }
    }
}

// ---------- Measuring a space from a photo ----------

/**
 * Measure a space with the camera: the camera opens straight away, one photo is taken, and a model estimates the width and height from what is in the
 * picture (a door, a power point, a sheet of paper). The numbers are an estimate and can be corrected before they go into George. The photo is sent
 * once to be measured and is not kept. The phone's camera app takes the photo (the web shows its own live camera with a guide).
 */
@Composable
fun SpaceMeasureDialog(vm: GeorgeViewModel, onUse: (String) -> Unit, onClose: () -> Unit) {
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<Measured?>(null) }
    var error by remember { mutableStateOf("") }
    var w by remember { mutableStateOf("") }; var h by remember { mutableStateOf("") }; var d by remember { mutableStateOf("") }; var levels by remember { mutableStateOf("1") }
    val scope = rememberCoroutineScope()
    fun measure(uri: Uri) {
        busy = true; error = ""; result = null
        scope.launch {
            try {
                val r = vm.measure(uri)
                result = r; w = jsNum(r.widthMm); h = jsNum(r.heightMm); d = r.depthMm?.takeIf { it != 0.0 }?.let(::jsNum) ?: ""; levels = "1"
            } catch (e: FunctionError) { error = e.message ?: "That could not be measured. Try again, or use a tape measure." }
            catch (e: Exception) { if (e is CancellationException) throw e; error = "That could not be measured. Try again, or use a tape measure." }
            finally { busy = false }
        }
    }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> cameraUri?.let { if (ok) measure(it) } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let(::measure) }
    val withCamera = rememberWithCamera { error = "Allow the camera to take a photo." }
    fun openCamera() = withCamera { error = ""; vm.cameraFile().also { cameraUri = it; runCatching { camera.launch(it) }.onFailure { error = "The camera could not open. Choose a photo instead." } } }
    LaunchedEffect(Unit) { openCamera() } // the camera opens as soon as this screen does

    val wn = jsNumber(w); val hn = jsNumber(h); val dn = jsNumber(d)
    val lv = maxOf(1, jsNumber(levels).let { if (it.isNaN()) 1 else it.toInt() })
    val canUse = result != null && wn > 0 && hn > 0 && dn > 0 && dn <= 20000 && wn <= 20000 && hn <= 20000
    HswDialog("Measure a space", onClose) {
        Muted("Stand square to the front of the shelf or cupboard and take one photo. Having something of known size in the picture, like a door, a power point or a sheet of paper, makes the estimate better.")
        if (busy) Text("Measuring…", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (error.isNotEmpty()) Text(error, color = HswColor.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
        result?.let { r ->
            Text("About ${jsNum(r.widthMm)} mm wide and ${jsNum(r.heightMm)} mm high")
            Muted("Could be about ${jsNum(r.uncertaintyPct)}% off${if (r.reference.isNotEmpty() && r.reference != "none") ". Judged by: ${r.reference}" else ""}.")
            r.warnings.forEach { x -> if (r.confidence == "low") Text(x, color = HswColor.error) else Muted(x) }
            HswField("Width (mm)", w, { w = it }, keyboard = KeyboardType.Number)
            HswField("Height (mm)", h, { h = it }, keyboard = KeyboardType.Number)
            Muted("A photo from the front cannot see depth: measure it with a tape.")
            HswField("Depth (mm)", d, { d = it }, keyboard = KeyboardType.Number)
            HswField("Number of shelves", levels, { levels = it }, keyboard = KeyboardType.Number)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton(if (result != null || error.isNotEmpty()) "Take another photo" else "Open camera", { openCamera() }, primary = false, enabled = !busy)
            HswButton("Choose a photo", { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, primary = false, enabled = !busy)
            HswButton("Use in George", { onUse(spaceQuestion(wn, hn, result?.uncertaintyPct ?: 30.0, dn, lv)) }, enabled = canUse && !busy)
        }
    }
}
