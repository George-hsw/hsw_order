package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.CountConflictException
import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockCountsRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.Uncounted
import au.com.hsw.orders.domain.Side
import au.com.hsw.orders.domain.fmtQty
import au.com.hsw.orders.domain.onHand
import au.com.hsw.orders.domain.scopeLabel
import au.com.hsw.orders.domain.stillToCount
import au.com.hsw.orders.domain.syncedLabel
import au.com.hsw.orders.domain.variance
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.BackLink
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.ICON_CHEVRON_RIGHT
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.style.TextOverflow
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

private const val LIST = 20 // rows of "still to count" shown at a time
private const val RECENT = 25 // counted items shown at a time
private const val UNCOUNTED_SHOWN = 300

/** Someone else counted the item while it was open: their line, or null when they removed it. */
data class CountConflict(val current: CountLine?)

/** The item being counted. version changes with each conflict, so the sheet starts the comparison again. */
data class CountSheetState(val product: Product, val conflict: CountConflict? = null, val fromScan: Boolean = false, val version: Int = 0)

data class StockCountState(
    val count: CountRow? = null,
    val storeId: String = "",
    val lines: List<CountLine> = emptyList(),
    val loaded: Boolean = false,
    val text: String = "",
    val results: List<Product> = emptyList(),
    val noMatch: String = "", // what was typed when the suggestions found nothing
    val looking: Boolean = false,
    val message: String = "",
    val sheet: CountSheetState? = null,
    val busy: Boolean = false,
    val finishing: Boolean = false,
    val navOpen: Boolean = false,
    val syncedAt: String? = null,
    val toCountShown: Int = LIST,
    val recentShown: Int = RECENT,
    val range: Loaded<List<Product>> = Loaded.Off, // a rolling count's vendor or category
    val withStock: Boolean = true, // list only items with stock on the system (not 0)
    val uncounted: Loaded<Uncounted> = Loaded.Off, // a full count's items nobody scanned, while finishing
    val finishBusy: Boolean = false,
)

/** What the counting screen works out from its state, as the web StockCount does. */
class CountDerived(s: StockCountState) {
    val count = s.count
    val scoped = count != null && count.kind == "rolling" && count.scopeType != "none" && !count.scopeValue.isNullOrEmpty()
    val rangeData = s.range.data
    val inScope = (rangeData ?: emptyList()).map { it.item.code }.toSet()
    val stocked = onHand(rangeData ?: emptyList())
    val listed = if (s.withStock) stocked else rangeData ?: emptyList()
    val remaining = stillToCount(listed, s.lines)
    val lineOf = s.lines.associateBy { it.itemCode }
    val differ = s.lines.count { variance(it) != 0.0 }
    val scopeTotal = listed.size
    val countedInScope = if (rangeData != null) scopeTotal - remaining.size else 0
    val recent = s.lines.sortedByDescending { it.updatedAt }.take(s.recentShown)
}

@HiltViewModel
class StockCountViewModel @Inject constructor(
    private val repo: StockCountsRepository,
    private val items: ItemsRepository,
    private val orders: OrdersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(StockCountState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private val s get() = _state.value
    private var onChange: (CountRow) -> Unit = {}
    private var searchJob: Job? = null
    private var rangeJob: Job? = null
    private var uncountedJob: Job? = null
    private fun say(m: String) { _messages.tryEmit(m) }
    private fun label() = s.count?.let(::scopeLabel).orEmpty()

    /** Called with the count (again whenever its status changes) and where it is counted. */
    fun start(count: CountRow, storeId: String, changed: (CountRow) -> Unit) {
        onChange = changed
        val first = s.count == null
        _state.update { it.copy(count = count, storeId = storeId) }
        if (!first) return
        // The lines: read once, then kept current as anyone counting this store changes them.
        viewModelScope.launch {
            runCatching { repo.countLines(count.id) }.onSuccess { l -> setLines(l) }
            _state.update { it.copy(loaded = true) }
        }
        viewModelScope.launch { repo.watchCount(count.id).collect { l -> setLines(l); _state.update { it.copy(loaded = true) } } }
        if (CountDerived(s).scoped) loadRange()
    }

    private fun setLines(l: List<CountLine>) {
        val before = s.lines.size
        _state.update { it.copy(lines = l) }
        if (s.finishing && l.size != before) loadUncounted() // the web reloads it when the number of lines changes
    }

    fun loadRange() {
        val c = s.count ?: return
        val value = c.scopeValue ?: return
        rangeJob?.cancel()
        _state.update { it.copy(range = Loaded.Loading) }
        rangeJob = viewModelScope.launch {
            val r = try { Loaded.Ready(if (c.scopeType == "vendor") orders.range(s.storeId, value) else repo.categoryRange(s.storeId, value)) }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(range = r) }
        }
    }

    // ---------- Finding an item ----------

    /** Suggestions as you type: after a short pause, the items that match what is in the box. An older answer never replaces a newer one. */
    fun onText(v: String) {
        _state.update { it.copy(text = v) }
        searchJob?.cancel()
        val t = v.trim()
        if (t.length < 2) { _state.update { it.copy(results = emptyList(), noMatch = "") }; return }
        searchJob = viewModelScope.launch {
            delay(250)
            try {
                val found = items.find(s.storeId, t)
                if (s.sheet == null) _state.update { it.copy(results = found.take(8), noMatch = if (found.isEmpty()) t else "") }
            } catch (e: Exception) { e.unlessCancelled(); _state.update { it.copy(results = emptyList(), noMatch = "") } }
        }
    }

    fun submitFind() { viewModelScope.launch { find(s.text, fromScan = false) } }

    /** Looks the value up. One match (or any scan) opens it; several are listed to pick from. Returns true when something was found. */
    suspend fun find(value: String, fromScan: Boolean): Boolean {
        val v = value.trim()
        if (v.isEmpty()) return false
        _state.update { it.copy(looking = true, message = "") }
        try {
            val found = items.find(s.storeId, v)
            if (found.isEmpty()) { if (!fromScan) _state.update { it.copy(message = "No item matches “$v”. Check the number or try part of the name.") }; return false }
            if (found.size == 1 || fromScan) {
                val p = found[0]
                val d = CountDerived(s)
                openItem(p, if (d.scoped && d.rangeData != null && p.item.code !in d.inScope) "${p.item.code} is not in ${label().lowercase()}. It will be counted here anyway." else "", fromScan)
                _state.update { it.copy(results = emptyList()) }
                return true
            }
            _state.update { it.copy(results = found) }
            return true
        } catch (e: Exception) {
            e.unlessCancelled()
            Usage.trackError("stock count", e)
            _state.update { it.copy(message = "Could not look that up. Check your connection and try again.") }
            return false
        } finally { _state.update { it.copy(looking = false) } }
    }

    fun openItem(p: Product, note: String = "", fromScan: Boolean = false) {
        _state.update { it.copy(syncedAt = p.stock?.syncedAt ?: it.syncedAt, message = note, sheet = CountSheetState(p, fromScan = fromScan)) }
    }

    /** A suggestion was picked from the list. */
    fun pick(p: Product) { onText(""); openItem(p) }

    /** Counts an item again, from the Counted list or the review. */
    fun openByCode(code: String) {
        viewModelScope.launch {
            try {
                val found = items.find(s.storeId, code)
                (found.firstOrNull { it.item.code == code } ?: found.firstOrNull())?.let { openItem(it) }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("stock count", e); say("Could not open that item. Try again.") }
        }
    }

    // ---------- Saving a count ----------

    /** Saves the sheet's count (null removes it). Returns true when it saved. */
    suspend fun save(counted: Int?): Boolean {
        val sheet = s.sheet ?: return false
        val c = s.count ?: return false
        if (s.busy) return false
        val p = sheet.product
        val base = CountDerived(s).lineOf[p.item.code]?.revision ?: 0
        _state.update { it.copy(busy = true) }
        try {
            val next = repo.saveCountLine(c.id, p.item, p.stock, counted, base)
            _state.update { it.copy(lines = next, sheet = null) }
            Usage.track("stock_count_item", mapOf("kind" to c.kind, "removed" to (counted == null)), s.storeId)
            // The web says so over the camera; here it is a message, shown during a scan session.
            if (sheet.fromScan) say(if (counted == null) "${p.item.description} removed" else "${p.item.description}: $counted")
            onText("")
            return true
        } catch (e: CountConflictException) {
            val cur = e.current
            _state.update { st ->
                st.copy(
                    lines = if (cur != null) listOf(cur) + st.lines.filter { it.itemCode != cur.itemCode } else st.lines.filter { it.itemCode != p.item.code },
                    sheet = sheet.copy(conflict = CountConflict(cur), version = sheet.version + 1),
                )
            }
            return false
        } catch (e: Exception) {
            e.unlessCancelled()
            Usage.trackError("stock count", e)
            say("Could not save that count. Try again.")
            return false
        } finally { _state.update { it.copy(busy = false) } }
    }

    fun closeSheet() = _state.update { it.copy(sheet = null) }

    // ---------- Lists ----------

    fun setWithStock(on: Boolean) = _state.update { it.copy(withStock = on, toCountShown = LIST) }
    fun moreToCount() = _state.update { it.copy(toCountShown = it.toCountShown + LIST * 3) }
    fun moreRecent() = _state.update { it.copy(recentShown = it.recentShown + RECENT * 4) }

    // ---------- Finishing ----------

    fun setFinishing(on: Boolean) {
        _state.update { it.copy(finishing = on) }
        if (on) loadUncounted() else { uncountedJob?.cancel(); _state.update { it.copy(uncounted = Loaded.Off) } }
    }

    fun loadUncounted() {
        val c = s.count ?: return
        if (c.kind != "full") return
        uncountedJob?.cancel()
        _state.update { it.copy(uncounted = Loaded.Loading) }
        uncountedJob = viewModelScope.launch {
            val r = try { Loaded.Ready(repo.uncounted(c.id, UNCOUNTED_SHOWN)) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(uncounted = r) }
        }
    }

    fun recount(l: CountLine) { setFinishing(false); openByCode(l.itemCode) }

    /** Saves the count: Copy for NAV comes next. */
    fun saveCount() {
        val c = s.count ?: return
        if (s.finishBusy) return
        _state.update { it.copy(finishBusy = true) }
        viewModelScope.launch {
            try {
                val next = repo.setCountStatus(c.id, "saved")
                changed(next)
                setFinishing(false)
                _state.update { it.copy(navOpen = true) }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("count save", e); say("Could not save the count. Try again.") }
            finally { _state.update { it.copy(finishBusy = false) } }
        }
    }

    /** A manager treats every unscanned item as zero. */
    fun zeroUncounted() {
        val c = s.count ?: return
        _state.update { it.copy(finishBusy = true) }
        viewModelScope.launch {
            try { val added = repo.zeroUncounted(c.id); say("$added ${if (added == 1) "item" else "items"} counted as zero.") }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("count zero", e); say("Could not do that. Try again.") }
            finally { _state.update { it.copy(finishBusy = false) } }
        }
    }

    suspend fun record(side: Side, ref: String): CountRow {
        val c = s.count ?: error("No count")
        return repo.postCountSide(c.id, side.key, ref)
    }

    fun changed(c: CountRow) { _state.update { it.copy(count = c) }; onChange(c) }
    fun closeNav() = _state.update { it.copy(navOpen = false) }
}

/**
 * Counting. Scan an item (or type its number or name and pick it from the suggestions), enter what is there, and the system's number is
 * revealed. A full count covers the whole store; a rolling count has a vendor or category to work through, so it also shows what is still to count.
 */
@Composable
fun StockCountScreen(
    count: CountRow, store: StoreRow, canManage: Boolean,
    onChange: (CountRow) -> Unit, onLeave: () -> Unit, onMessage: (String) -> Unit, vm: StockCountViewModel,
) {
    val context = LocalContext.current
    val s by vm.state.collectAsState()
    LaunchedEffect(count) { vm.start(count, store.id, onChange) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val c = s.count ?: count
    val open = c.status == "open"
    val d = remember(s) { CountDerived(s) }

    var scanning by remember { mutableStateOf(false) } // a scan session: after each item the scanner opens again, as the web scanner stays open
    fun scan() {
        scanning = true
        val options = GmsBarcodeScannerOptions.Builder().enableAutoZoom().build()
        GmsBarcodeScanning.getClient(context, options).startScan()
            .addOnSuccessListener { b: Barcode ->
                val v = b.rawValue ?: return@addOnSuccessListener
                if (s.sheet != null) return@addOnSuccessListener // one item at a time
                vm.viewModelScope.launch {
                    if (vm.find(v, fromScan = true)) Beep.ok() else { Beep.miss(); scanning = false; onMessage("$v is not an item we know") }
                }
            }
            .addOnCanceledListener { scanning = false }
            .addOnFailureListener { scanning = false; onMessage("The scanner could not start. Type the item number instead.") }
    }
    val afterSheet = { fromScan: Boolean -> if (fromScan && scanning) scan() }

    StockCountBody(c, store, s, d, vm, onLeave, onScan = ::scan)

    val sheet = s.sheet
    if (sheet != null && open) {
        CountSheet(
            sheet, existing = d.lineOf[sheet.product.item.code], busy = s.busy,
            onSave = { n -> vm.viewModelScope.launch { if (vm.save(n)) afterSheet(sheet.fromScan) } },
            onRemove = { vm.viewModelScope.launch { if (vm.save(null)) afterSheet(sheet.fromScan) } },
            onClose = { vm.closeSheet(); afterSheet(sheet.fromScan) },
        )
    }
    if (s.finishing) {
        CountFinish(c, s.lines, canManage, s.uncounted, s.finishBusy, onRecount = vm::recount, onBack = { vm.setFinishing(false) }, onSave = vm::saveCount, onZero = vm::zeroUncounted, onRetryUncounted = vm::loadUncounted)
    }
    if (s.navOpen) {
        CountNavDialog(c, s.lines, onRecord = vm::record, onChanged = vm::changed, onClose = { vm.closeNav(); onLeave() }, onMessage = onMessage)
    }
}

/** Counting, for a state: the count's heading, the finder, what is still to count and what is counted. Drawn in screenshot tests. */
@Composable
internal fun StockCountBody(c: CountRow, store: StoreRow, s: StockCountState, d: CountDerived, vm: StockCountViewModel, onLeave: () -> Unit, onScan: () -> Unit) {
    val label = scopeLabel(c)
    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                // The count's own name is the heading (it changes with each count), the store and stock time under it.
                BackLink("Leave", onLeave, Modifier.semantics { contentDescription = "Leave, keep counting later" })
                Text(label, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                Muted("${store.name}${if (c.name.isNotEmpty()) ", ${c.name}" else ""}. ${s.syncedAt?.let { syncedLabel(it) + "." } ?: "The system figure appears after you enter each count."}")
            }
        }
        item(key = "find") {
            HswCard {
                HswField("Item number, barcode or name", s.text, vm::onText, placeholder = "Item number, barcode or name", imeAction = ImeAction.Search, onDone = vm::submitFind)
                Row(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Find", vm::submitFind, Modifier.weight(1f), primary = false, enabled = !s.looking)
                    HswButton("Scan", onScan, Modifier.weight(1f), icon = ICON_SCAN)
                }
                if (s.message.isNotEmpty()) Note(s.message, bad = true)
                if (s.message.isEmpty() && s.noMatch.isNotEmpty() && s.results.isEmpty()) Muted("No item matches “${s.noMatch}”. Check the number, try part of the name, or scan it.")
                if (s.results.isNotEmpty()) Column {
                    s.results.forEach { r ->
                        Rule()
                        PickRow(r.item.description.ifEmpty { r.item.code }, r.item.code + if (d.lineOf.containsKey(r.item.code)) ", already counted" else "") { vm.pick(r) }
                    }
                }
                Rule()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (d.scoped) when (s.range) {
                            Loaded.Loading, Loaded.Off -> "Loading the range…"
                            Loaded.Failed -> "The range did not load."
                            is Loaded.Ready -> "${d.countedInScope} of ${d.scopeTotal} counted${differText(d.differ)}"
                        } else "${s.lines.size} ${if (s.lines.size == 1) "item" else "items"} counted${differText(d.differ)}",
                        Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.ink2,
                    )
                }
                if (d.scoped && d.rangeData != null && d.scopeTotal > 0) CountBar(d.countedInScope, d.scopeTotal)
                if (!d.scoped && c.kind == "full" && s.lines.isEmpty() && s.loaded) Muted("Scan every item you can find, shelf by shelf. Items you do not scan are left alone unless you decide otherwise at the end.")
                HswButton("Finish count", { vm.setFinishing(true) }, Modifier.fillMaxWidth().padding(top = HswSize.space2xs), primary = false, enabled = s.lines.isNotEmpty())
            }
        }
        if (d.scoped && s.range is Loaded.Failed) item(key = "rangefail") { StateBlock("The range did not load", error = true, onRetry = vm::loadRange) }
        val range = d.rangeData
        if (d.scoped && range != null) {
            item(key = "withstock") { Segmented(listOf(true to "With stock (${d.stocked.size})", false to "All items (${range.size})"), s.withStock, vm::setWithStock) }
            if (s.withStock && d.stocked.isEmpty() && range.isNotEmpty()) item(key = "nostock") { Note("Nothing in ${label.lowercase()} has stock on the system. Choose All items to count them anyway.") }
            if (d.remaining.isNotEmpty()) {
                item(key = "tocounthead") { SectionTitle("Still to count", count = d.remaining.size.toString()) }
                item(key = "tocount") {
                    HswCard {
                        d.remaining.take(s.toCountShown).forEachIndexed { i, p ->
                            if (i > 0) Rule()
                            PickRow(p.item.description.ifEmpty { p.item.code }, p.item.code + if ((p.stock?.inventory ?: 0.0) < 0) ", negative on the system" else "") { vm.openItem(p) }
                        }
                    }
                }
                if (d.remaining.size > s.toCountShown) item(key = "tocountmore") { HswButton("Show more", vm::moreToCount, Modifier.fillMaxWidth(), primary = false) }
            }
            if (d.remaining.isEmpty() && d.scopeTotal > 0) item(key = "alldone") { Note("Everything in ${label.lowercase()} is counted. Finish the count when you are ready.") }
        }
        item(key = "countedhead") { SectionTitle("Counted", count = s.lines.size.toString()) }
        when {
            !s.loaded -> item(key = "countedload") { LoadingBlock(96.dp) }
            s.lines.isEmpty() -> item(key = "countednone") { StateBlock("Nothing counted yet", "Scan an item to start.", compact = true) }
            else -> {
                animatedItems(d.recent, key = { "line-" + it.id }) { l -> CountLineCard(l, showValue = false) { HswButton("Recount", { vm.openByCode(l.itemCode) }, primary = false) } }
                if (s.lines.size > s.recentShown) item(key = "countedmore") { HswButton("Show more", vm::moreRecent, Modifier.fillMaxWidth(), primary = false) }
            }
        }
    }
}

private fun differText(n: Int) = if (n > 0) ", $n ${if (n == 1) "differs" else "differ"}" else ""

/** A row to tap in a list of items (the web .pricehits): the name, and a small line under it. */
@Composable
private fun PickRow(title: String, sub: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = onClick).padding(vertical = HswSize.spaceXs),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(sub, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
        }
        LineIcon(ICON_CHEVRON_RIGHT, HswColor.muted, size = 20.dp)
    }
}

/** How far through the range the count is (the web progress.countbar). */
@Composable
private fun CountBar(done: Int, total: Int) {
    Box(Modifier.fillMaxWidth().height(8.dp).clip(MaterialTheme.shapes.small).background(HswColor.paper3).semantics { contentDescription = "Items counted: $done of $total" }) {
        Box(Modifier.fillMaxWidth((done.toFloat() / total).coerceIn(0f, 1f)).height(8.dp).background(HswColor.accent))
    }
}

/** One counted line, as a card on the phone (the web .book.counted table): the item, what was counted, the system's figure and the difference. */
@Composable
fun CountLineCard(l: CountLine, showValue: Boolean, systemFirst: Boolean = false, action: (@Composable () -> Unit)? = null) {
    val d = variance(l)
    OrderCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Column(Modifier.weight(1f)) {
                Text(l.description, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(l.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
            }
            if (d == 0.0) ToneChip("Matches", Tone.Ok) else ToneChip(au.com.hsw.orders.domain.fmtDiff(d), if (d < 0) Tone.Bad else Tone.Warn)
        }
        // The same figures in the same columns on every card; the difference is the chip above.
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            StatGrid(buildList {
                if (systemFirst) { add(Stat("System", fmtQty(l.systemQty))); add(Stat("Counted", l.counted.toString())) }
                else { add(Stat("Counted", l.counted.toString())); add(Stat("System", fmtQty(l.systemQty))) }
                if (showValue) add(Stat("Value", money(kotlin.math.abs(d) * l.unitCost)))
            }, Modifier.weight(1f), columns = 3)
            action?.invoke()
        }
    }
}

@Composable
fun CountFact(label: String, value: String) {
    Column {
        Text(label, style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
        Text(value, style = MaterialTheme.typography.titleMedium.tabular())
    }
}
