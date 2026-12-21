package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.RollingFigure
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.boundsInParent
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.LocalHapticFeedback
import au.com.hsw.orders.ui.components.slidingShelf
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.components.TabContent
import au.com.hsw.orders.ui.theme.popOnChange
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.ui.semantics.heading
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.QUOTE_PRICE_LIST
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.searchItems
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.components.shelfStrip
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.pressFeedback
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import javax.inject.Inject
import kotlin.math.floor

/** The tabs of the Stock transfers area (web sections.ts): the store's own transfers, and for operations, Send to stores, Always in stock and Labels (price update labels, the web's pushlabels). */
enum class TransferTab { Transfers, Closures, Holds, PushLabels }

/** The tabs this person may open, in the web's order, with the web's labels ("All transfers" when the store's own tab is there too). */
fun transferTabs(access: Access): List<Pair<TransferTab, String>> = buildList {
    if (access.inbox.isNotEmpty()) add(TransferTab.Transfers to "Stock transfers")
    if (access.isOps) {
        add(TransferTab.Closures to if (access.inbox.isNotEmpty()) "All transfers" else "Send to stores")
        add(TransferTab.Holds to "Always in stock")
        add(TransferTab.PushLabels to "Labels")
    }
}

/**
 * The number on the Stock transfers tab: requests waiting for this person's stores to copy into NAV, kept current as requests change (the web
 * shell's `waiting`).
 */
@HiltViewModel
class TransferBadgeViewModel @Inject constructor(private val repo: ClosuresRepository, private val context: OrderContextRepository) : ViewModel() {
    private val _waiting = MutableStateFlow(0)
    val waiting = _waiting.asStateFlow()
    private var started = false
    private var job: Job? = null

    fun start(storeIds: List<String>) {
        if (started || storeIds.isEmpty()) return
        started = true
        fun load() { job?.cancel(); job = viewModelScope.launch { runCatching { repo.incoming(storeIds) }.onSuccess { r -> _waiting.value = r.requests.count { it.status == "sent" } } } }
        load()
        viewModelScope.launch { context.watchTransfers().collect { load() } }
    }
}

/**
 * The Stock transfers area. A store sees what management sent it (Stock transfers); operations and the admin also send items to stores and
 * share a closing store's stock (Send to stores, or All transfers beside the store's own tab) and keep items always in stock. Each tab starts
 * fresh every time it is shown, as on the web; system back leaves the area for Home.
 */
@Composable
fun TransferArea(access: Access, onMessage: (String) -> Unit, start: String? = null, badge: TransferBadgeViewModel = hiltViewModel()) {
    val tabs = remember(access) { transferTabs(access) }
    // start: a web view name (transfers, closures, holds, pushlabels), from the bell; a tab this person cannot open falls back to their first
    var tab by rememberSaveable { mutableStateOf(tabs.firstOrNull { it.first.name.lowercase() == start }?.first ?: tabs.first().first) }
    val waiting by badge.waiting.collectAsState()
    LaunchedEffect(Unit) { badge.start(access.inbox.map { it.id }) }
    LaunchedEffect(tab) { Usage.track("tab_view", mapOf("tab" to tab.name.lowercase())); GeorgeBridge.setPage(tab.name.lowercase()) } // the usage log, as the web names its views (transfers, closures, holds)
    val scopes = rememberTabScopes()
    Column(Modifier.fillMaxSize()) {
        AreaTabs(tabs, tab, { tab = it }, Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm), badgeOn = TransferTab.Transfers, badge = waiting)
        Box(Modifier.weight(1f)) {
            TabContent(tab, tabs.map { it.first }) { t ->
                when (t) {
                    TransferTab.Transfers -> Kept(scopes, t) { TransfersScreen(access, onMessage, vm = hiltViewModel()) }
                    TransferTab.Closures -> Kept(scopes, t) { ClosuresScreen(access, onMessage, vm = hiltViewModel()) }
                    TransferTab.Holds -> Kept(scopes, t) { HoldsScreen(onMessage, vm = hiltViewModel()) }
                    TransferTab.PushLabels -> Kept(scopes, t) { LabelPushScreen(access, onMessage, vm = hiltViewModel()) }
                }
            }
        }
    }
}

/**
 * An area's own tabs (Customer order, Order, Stock take, Sales, Stock transfers): one row of names on the page with a hairline under it, the
 * chosen one in ink over the teal shelf strip, which slides from tab to tab; the others muted. The tabs share the width when their names fit;
 * when they don't, the row scrolls sideways and keeps the chosen tab in view. One tab may carry a count (the web's .tabbadge).
 */
@Composable
internal fun <T> AreaTabs(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit, modifier: Modifier = Modifier, badgeOn: T? = null, badge: Int = 0) {
    val bounds = remember { mutableStateMapOf<Int, Rect>() }
    val chosen = options.indexOfFirst { it.first == selected }
    val haptics = LocalHapticFeedback.current
    val scroll = rememberScrollState()
    LaunchedEffect(chosen, bounds[chosen]) { // bring the chosen tab into view when the names are wider than the screen
        val r = bounds[chosen] ?: return@LaunchedEffect
        val view = scroll.viewportSize
        if (r.left < scroll.value) scroll.animateScrollTo(r.left.toInt())
        else if (r.right > scroll.value + view) scroll.animateScrollTo((r.right - view).toInt())
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val share = maxWidth / options.size.coerceAtLeast(1)
        Row(
            Modifier.fillMaxWidth()
                .drawBehind { val h = 1.dp.toPx(); drawRect(HswColor.rule, Offset(0f, size.height - h), Size(size.width, h)) } // the hairline under the row
                .horizontalScroll(scroll)
                .slidingShelf(bounds[chosen]), // the chosen tab's mark, sliding from tab to tab
        ) {
            options.forEachIndexed { i, (value, label) ->
                val on = i == chosen
                val count = if (value == badgeOn && badge > 0) badge else 0
                Row(
                    Modifier.widthIn(min = share).heightIn(min = HswNative.touch).onPlaced { bounds[i] = it.boundsInParent() }
                        .clickable(role = Role.Tab) { if (!on) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick); onSelect(value) }
                        .semantics { contentDescription = label + (if (count > 0) ", $count to copy into LS" else "") + if (on) ", chosen" else "" }
                        .padding(horizontal = HswSize.spaceSm, vertical = HswSize.space2xs),
                    horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, style = MaterialTheme.typography.labelLarge, color = tabInk(on, off = HswColor.muted), maxLines = 1)
                    if (count > 0) Text(
                        count.toString(), Modifier.padding(start = HswSize.spaceXs).popOnChange(count).background(HswColor.error, RoundedCornerShape(HswSize.radiusPill)).padding(horizontal = HswSize.space2xs),
                        color = HswColor.paper, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

// ---------- Pieces the area's screens share ----------

/** The web chip classes by name (warn, quote, bad, paid, or plain) as tones. */
fun chipTone(kind: String): Tone = when (kind) { "warn" -> Tone.Warn; "quote" -> Tone.Promo; "bad" -> Tone.Bad; "paid" -> Tone.Ok; else -> Tone.Plain }

// en-AU short months as the browser writes them ("3 June", "3 Sept").
private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec")

/** "17 Nov, 3:05 pm": the web's toLocaleDateString('en-AU', { day, month: 'short', hour, minute }). Empty for none. */
fun transferWhen(iso: String?, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = parseInstant(iso)?.atZone(zone) ?: return ""
    val h = d.hour % 12
    return "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]}, ${if (h == 0) 12 else h}:${d.minute.toString().padStart(2, '0')} ${if (d.hour < 12) "am" else "pm"}"
}

/** "17 Nov 2026": the web's toLocaleDateString('en-AU', { day, month: 'short', year }). */
fun transferDay(iso: String?, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = parseInstant(iso)?.atZone(zone) ?: return ""
    return "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]} ${d.year}"
}

/** "1 unit", "3 units". */
fun unitsWord(n: Int) = "$n ${if (n == 1) "unit" else "units"}"

/** The web's whole(): the digits in a box as a whole number, 0 when there are none. */
fun wholeOf(text: String): Int = text.filter { it in '0'..'9' }.take(9).toIntOrNull() ?: 0

/** Bold item code, then the rest. */
fun boldCode(code: String, rest: String) = buildAnnotatedString { withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum")) { append(code) }; append(rest) }

/** One figure with its label and a line under it (the web StatTile in Charts.tsx: .stat, .stat-label, .stat-value, .stat-ly). `delta` sits under the value (Sales). */
@Composable
fun StatTile(label: String, value: String, ly: String? = null, modifier: Modifier = Modifier, delta: (@Composable () -> Unit)? = null) {
    Column(
        modifier.background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.space3xs),
    ) {
        Text(label, color = HswColor.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2)
        RollingFigure(value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, countUp = true) // a headline figure: counts up as it arrives
        delta?.invoke()
        ly?.let { Text(it, color = HswColor.muted, style = MaterialTheme.typography.bodySmall.tabular()) }
    }
}

/** The web .kpis grid: two tiles to a row at phone width. */
@Composable
fun Kpis(content: @Composable androidx.compose.foundation.layout.FlowRowScope.() -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), maxItemsInEachRow = 2) { content() }
}

/** A checkbox and its words, the whole row a 44 dp target (the web label with a checkbox). */
@Composable
fun TickRow(label: String, checked: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        modifier.heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small).clickable(enabled = enabled, role = Role.Checkbox) { onChange(!checked) },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked, null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = HswColor.accent, checkmarkColor = HswColor.accentInk, uncheckedColor = HswColor.field))
        Text(label, color = if (enabled) HswColor.ink else HswColor.muted, style = MaterialTheme.typography.bodyLarge)
    }
}

/** Stores as ticks, two to a row (the web .storepick and fieldset .grid). */
@Composable
fun StoreTicks(stores: List<Pair<String, String>>, picked: Set<String>, onToggle: (String, Boolean) -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), maxItemsInEachRow = 2) {
        stores.forEach { (id, name) -> TickRow(name, id in picked, Modifier.weight(1f)) { onToggle(id, it) } }
    }
}

/**
 * A quantity box whose figure is chosen when it is focused, so typing replaces it (the web input.qty with onFocus select). Each change goes
 * straight to `onChange` as a whole number.
 */
@Composable
fun SelectQtyBox(value: Int, onChange: (Int) -> Unit, label: String, modifier: Modifier = Modifier, enabled: Boolean = true) {
    var field by remember { mutableStateOf(TextFieldValue(value.toString())) }
    if (field.text != value.toString() && wholeOf(field.text) != value) field = TextFieldValue(value.toString())
    var focused by remember { mutableStateOf(false) }
    BasicTextField(
        value = field,
        onValueChange = { v -> field = v; onChange(wholeOf(v.text)) },
        enabled = enabled, singleLine = true,
        textStyle = MaterialTheme.typography.titleMedium.tabular().copy(color = if (enabled) HswColor.ink else HswColor.muted, textAlign = TextAlign.End),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        cursorBrush = SolidColor(HswColor.focus),
        modifier = modifier.width(84.dp).heightIn(min = HswSize.hit)
            .onFocusChanged {
                if (it.isFocused && !focused) field = field.copy(selection = TextRange(0, field.text.length))
                if (!it.isFocused && focused) field = TextFieldValue(value.toString())
                focused = it.isFocused
            }
            .semantics { contentDescription = label },
        decorationBox = { inner ->
            Box(
                Modifier.background(if (enabled) HswColor.paper2 else HswColor.paper3, MaterialTheme.shapes.small)
                    .border(if (focused) 2.dp else 1.dp, if (focused) HswColor.focus else HswColor.field, MaterialTheme.shapes.small)
                    .padding(horizontal = HswSize.spaceXs, vertical = HswSize.spaceSm),
                contentAlignment = Alignment.CenterEnd,
            ) { inner() }
        },
    )
}

/**
 * A quantity box that changes a line when it is left or Done is pressed (the web's defaultValue input with onBlur). `commit` gets the box's
 * whole number and returns whether to keep what was typed; when it returns false the box goes back to `value`.
 */
@Composable
fun CommitQtyBox(value: Int, label: String, enabled: Boolean = true, commit: suspend (Int) -> Boolean) {
    var text by remember(value) { mutableStateOf(value.toString()) }
    var sent by remember(value) { mutableStateOf<String?>(null) } // Done and then leaving the box commit once
    val scope = rememberCoroutineScope()
    fun done() {
        if (text == sent) return
        sent = text
        val q = wholeOf(text)
        scope.launch { if (!commit(q)) { text = value.toString(); sent = null } }
    }
    QtyBox(text, { text = it }, label, enabled = enabled, onIme = ::done, onBlur = ::done)
}

/** The bundled price list (the web's items.json), read off the main thread once. */
@Composable
fun rememberPriceList(): List<PriceItem>? = produceState<List<PriceItem>?>(null) { value = withContext(Dispatchers.IO) { QUOTE_PRICE_LIST } }.value

/**
 * Find an item by code, barcode or name, choose it, give a quantity and add it (the web ItemPicker, as this area uses it: without a camera).
 * `onAdd` returns false to keep the item and quantity on screen, for example when it could not be saved.
 */
@Composable
fun ItemPicker(disabled: Boolean = false, onMessage: (String) -> Unit, onAdd: suspend (PriceItem, Int) -> Boolean) {
    val items = rememberPriceList() ?: emptyList()
    var find by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<PriceItem?>(null) }
    var qty by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val index = remember(items) { PriceIndex(items) }
    val matches = remember(items, find, picked) { if (picked != null) emptyList() else searchItems(items, find) }

    fun choose(it: PriceItem) { picked = it; find = ""; qty = "" }
    fun add() {
        val p = picked ?: return
        val n = floor(qty.filter { it in '0'..'9' }.take(9).toDoubleOrNull() ?: 0.0).toInt()
        if (n < 1) return onMessage("Enter a quantity of 1 or more.")
        busy = true
        scope.launch {
            try { if (onAdd(p, n)) { picked = null; qty = "" } } finally { busy = false }
        }
    }

    val p = picked
    if (p != null) {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Text(boldCode(p.code, " ${p.description}"), style = MaterialTheme.typography.bodyLarge)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                QtyBox(qty, { qty = it }, "Quantity of ${p.code}", placeholder = "Qty", onIme = ::add)
                HswButton("Add", ::add, enabled = !disabled && !busy)
                HswButton("Cancel", { picked = null; qty = "" }, primary = false, enabled = !busy)
            }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswField("Find an item", find, { if (!disabled) find = it }, placeholder = "Type a code, barcode or name…", imeAction = ImeAction.Search, onDone = {
                (findByScan(find, index) ?: matches.singleOrNull())?.let(::choose)
            })
            if (matches.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).background(HswColor.paper2, MaterialTheme.shapes.medium)) {
                matches.forEachIndexed { n, m ->
                    if (n > 0) Rule()
                    val source = remember { MutableInteractionSource() }
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp).pressFeedback(source).clickable(source, null) { choose(m) }.padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
                    ) {
                        Text(boldCode(m.code, " ${m.description}"), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                        if (m.status.isNotEmpty() && m.status != "ACTIVE") ToneChip(m.status)
                    }
                }
            }
        }
    }
}

/** The web's quiet muted line with a heading over it, as a section of a sheet (.viz-card .viz-head). */
@Composable
fun SectionHead(title: String, note: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        note?.let { Muted(it) }
    }
}
