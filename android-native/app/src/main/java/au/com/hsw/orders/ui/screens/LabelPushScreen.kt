package au.com.hsw.orders.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.LabelsRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.data.plain
import au.com.hsw.orders.domain.LabelPush
import au.com.hsw.orders.domain.MAX_PUSH_ITEMS
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.PushItem
import au.com.hsw.orders.domain.PushLine
import au.com.hsw.orders.domain.PushResult
import au.com.hsw.orders.domain.SheetRow
import au.com.hsw.orders.domain.addPushLine
import au.com.hsw.orders.domain.dayOf
import au.com.hsw.orders.domain.decodeUtf8
import au.com.hsw.orders.domain.dollars
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.localeCompare
import au.com.hsw.orders.domain.parseCsv
import au.com.hsw.orders.domain.priceOn
import au.com.hsw.orders.domain.printedWhen
import au.com.hsw.orders.domain.pushLinesFromRows
import au.com.hsw.orders.domain.readWorkbook
import au.com.hsw.orders.domain.searchItems
import au.com.hsw.orders.domain.units
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.rememberBarcodeScanner
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What came of a send: the stores asked, and the ones that got labels. */
data class PushSent(val asked: List<String>, val got: List<PushResult>)

/** One item on the list as the screen shows it: the price that will print, and what stops it being sent (empty when it is fine). */
data class PushRow(val code: String, val item: PriceItem?, val price: Double?, val problem: String)

data class LabelPushState(
    val stores: List<StoreRow>? = null,
    val items: List<PriceItem>? = null, // the price list with today's offers
    val failed: Boolean = false, // the stores or prices did not load
    val sent: Loaded<List<LabelPush>> = Loaded.Loading,
    val name: String = "",
    val mode: String = "hand", // "hand" or "sheet"
    val lines: List<PushLine> = emptyList(),
    val chosen: Set<String>? = null, // null: every store
    val error: String = "",
    val reading: Boolean = false,
    val sending: Boolean = false,
    val result: PushSent? = null,
)

/** Thrown when a file cannot be read as a list of items; its message is for the person. */
private class PushSheetError(message: String) : Exception(message)

/** "1 item", "1,250 items". */
private fun count(n: Int, one: String, many: String) = "${units(n.toDouble())} ${if (n == 1) one else many}"

/** The items in an Excel or CSV file: the first sheet that has an item number column (the web's linesOf). */
private fun linesOf(file: String, bytes: ByteArray): List<PushLine> {
    val sheets: List<List<SheetRow?>> =
        if (Regex("\\.csv$", RegexOption.IGNORE_CASE).containsMatchIn(file)) listOf(parseCsv(decodeUtf8(bytes).first))
        else (try { readWorkbook(bytes) } catch (e: IllegalArgumentException) { throw PushSheetError(e.message ?: "That file could not be read.") }).filter { !it.hidden }.map { it.rows }
    for (rows in sheets) pushLinesFromRows(rows)?.let { return it }
    throw PushSheetError("No item number column was found. The sheet needs a column headed Item No, Code or SKU.")
}

/**
 * Operations: price update labels (the web LabelPush). Make a list of items whose price has changed and send it to all stores or some. Each
 * store gets only the items it has stock of, in Labels under Price updates, and chooses the label type to print.
 */
@HiltViewModel
class LabelPushViewModel @Inject constructor(private val closures: ClosuresRepository, private val labels: LabelsRepository, private val itemsRepo: ItemsRepository) : ViewModel() {
    private val _state = MutableStateFlow(LabelPushState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private val s get() = _state.value
    private var index = PriceIndex(emptyList())

    init { load(); loadSent() }

    private fun say(m: String) { _messages.tryEmit(m) }

    fun load() {
        _state.update { it.copy(stores = null, items = null, failed = false) }
        viewModelScope.launch {
            try {
                // The price that prints is today's price from the price list: the offer price when the item is on offer.
                val (stores, items) = coroutineScope {
                    val st = async { closures.opsStores() }
                    val list = async { labels.priceList() }
                    val offers = async { itemsRepo.liveOffers() }
                    val o = offers.await()
                    st.await() to list.await().map { p -> o[p.code]?.let { p.copy(offers = it) } ?: p }
                }
                index = withContext(Dispatchers.Default) { PriceIndex(items) }
                _state.update { it.copy(stores = stores, items = items) }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(failed = true) } }
        }
    }

    fun loadSent() {
        _state.update { it.copy(sent = Loaded.Loading) }
        viewModelScope.launch {
            val r = try { Loaded.Ready(labels.labelPushes()) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(sent = r) }
        }
    }

    fun active(): List<StoreRow> = s.stores.orEmpty().filter { it.active }.sortedWith { a, b -> localeCompare(a.name, b.name) }
    fun picked(): Set<String> = s.chosen ?: active().map { it.id }.toSet()
    fun toggle(id: String) { val p = picked(); _state.update { it.copy(chosen = if (id in p) p - id else p + id) } }
    fun chooseAll() = _state.update { it.copy(chosen = null) }
    fun chooseNone() = _state.update { it.copy(chosen = emptySet()) }
    fun setName(n: String) = _state.update { it.copy(name = n.take(100)) }
    fun setMode(m: String) = _state.update { it.copy(mode = m, error = "") }
    fun storeName(id: String) = s.stores?.firstOrNull { it.id == id }?.name ?: "A store"

    /** A scanned or typed value to an item of the price list. */
    fun find(value: String): PriceItem? = findByScan(value, index)

    /** The list as it shows: each item with the price that will print. */
    fun rows(): List<PushRow> {
        val day = dayOf()
        return s.lines.map { l ->
            val it = index.byCode[l.code]
            val price = it?.let { i -> priceOn(i.price, i.offers, day) }
            PushRow(l.code, it, price, if (it == null) "Not in the price list" else if (price == null || price <= 0) "No price" else "")
        }
    }

    /** Adds items to the list. Returns false when that would be more than can be sent at once. */
    fun add(more: List<PushLine>): Boolean {
        val next = more.fold(s.lines, ::addPushLine)
        if (next.size > MAX_PUSH_ITEMS) {
            _state.update { it.copy(error = "That makes ${units(next.size.toDouble())} items. Send ${units(MAX_PUSH_ITEMS.toDouble())} at most at a time.") }
            return false
        }
        _state.update { it.copy(error = "", result = null, lines = next) }
        return true
    }

    fun remove(code: String) = _state.update { it.copy(lines = it.lines.filter { l -> l.code != code }) }

    fun removeBad() {
        val bad = rows().filter { it.problem.isNotEmpty() }.map { it.code }.toSet()
        _state.update { it.copy(lines = it.lines.filter { l -> l.code !in bad }) }
    }

    fun pick(file: String, bytes: ByteArray?) {
        _state.update { it.copy(reading = true) }
        viewModelScope.launch {
            try {
                if (bytes == null) throw PushSheetError("That file could not be read.")
                val found = withContext(Dispatchers.Default) { linesOf(file, bytes) }
                if (found.isEmpty()) _state.update { it.copy(error = "That sheet has no item numbers under its heading.") }
                else if (add(found)) say("${count(found.size, "item", "items")} read from $file.")
            } catch (e: Exception) {
                e.unlessCancelled()
                _state.update { it.copy(error = if (e is PushSheetError) e.message.orEmpty() else "That file could not be read.") }
            } finally { _state.update { it.copy(reading = false) } }
        }
    }

    fun send() {
        val st = s
        val picked = picked()
        val asked = active().filter { it.id in picked }.map { it.id }
        val rows = rows()
        val items = rows.mapNotNull { r -> if (r.item != null && r.price != null) PushItem(r.code, r.item.description, r.price, r.item.barcode) else null }
        if (st.sending || items.isEmpty() || rows.any { it.problem.isNotEmpty() } || asked.isEmpty()) return
        _state.update { it.copy(sending = true) }
        viewModelScope.launch {
            try {
                val got = labels.pushPriceLabels(st.name.trim().ifEmpty { "Price update" }, asked, items)
                _state.update { it.copy(result = PushSent(asked, got), lines = emptyList(), name = "") }
                say(if (got.isNotEmpty()) "Sent. ${count(got.size, "store", "stores")} got labels." else "Sent, but no chosen store has stock of these items.")
                loadSent()
            } catch (e: Exception) {
                e.unlessCancelled()
                Usage.trackError("label push", e)
                say(e.plain("Could not send. Check your connection and try again."))
            } finally { _state.update { it.copy(sending = false) } }
        }
    }
}

@Composable
fun LabelPushScreen(access: Access, onMessage: (String) -> Unit, vm: LabelPushViewModel) {
    val s by vm.state.collectAsState()
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    var confirm by remember { mutableStateOf(false) }

    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            val name = runCatching { context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } }.getOrNull() ?: "sheet.xlsx"
            vm.pick(name, runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull())
        }
    }

    // A scan session: the scanner reads one code at a time, so it opens again after each item until it is closed or a scan misses.
    val scanner = rememberBarcodeScanner(onMessage)
    fun scan() {
        scanner.read({}) { value ->
            val it = vm.find(value)
            if (it == null) {
                Beep.miss()
                onMessage(if (vm.state.value.items.isNullOrEmpty()) "The item list is still loading. Scan again in a moment." else "$value is not in the price list")
            } else {
                Beep.ok()
                if (vm.add(listOf(PushLine(it.code)))) { onMessage("Added: ${it.description}"); scan() }
            }
        }
    }

    val stores = s.stores
    val items = s.items
    if (stores == null || items == null) {
        if (s.failed) StateBlock("The stores and prices did not load", error = true, onRetry = vm::load) else LoadingBlock()
        return
    }

    val active = remember(stores) { vm.active() }
    val picked = s.chosen ?: active.map { it.id }.toSet()
    val rows = remember(s.lines, items) { vm.rows() }
    val bad = rows.filter { it.problem.isNotEmpty() }
    val where = if (picked.size == active.size) "every store" else count(picked.size, "store", "stores")

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            // The tab says Labels: the first line here says what it is for.
            ScreenLead("When a price changes, send the items to stores so they can print new labels.", detail = "Each store sees only the items it has stock of, in Labels under Price updates.")
        }
        s.result?.let { r ->
            item(key = "result") {
                val none = r.asked.filter { id -> r.got.none { it.storeId == id } }
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Note(
                        "Sent. " + if (r.got.isNotEmpty()) "${count(r.got.size, "store", "stores")} of ${r.asked.size} got labels: ${r.got.joinToString(", ") { "${vm.storeName(it.storeId)} (${it.items})" }}."
                        else "No chosen store has stock of these items, so no labels were added.",
                    )
                    if (r.got.isNotEmpty() && none.isNotEmpty()) Note("No stock of these items, so nothing was added: ${none.joinToString(", ") { vm.storeName(it) }}.")
                }
            }
        }
        item(key = "items") {
            OrderCard {
                SectionHead("Items", "Search and add each item, or upload a sheet of item numbers. The price shown is the one that will print.")
                HswField("Name (shown in the list of what was sent)", s.name, vm::setName, placeholder = "July price changes")
                Segmented(listOf("hand" to "Add by hand", "sheet" to "Upload a sheet"), s.mode, vm::setMode)
                if (s.mode == "hand") {
                    Muted("Find or scan an item to add it. Each store decides how many labels to print.")
                    PushFinder(items, disabled = s.sending, find = vm::find, onScan = ::scan) { vm.add(listOf(PushLine(it.code))) }
                } else {
                    Column(
                        Modifier.fillMaxWidth().background(HswColor.paper3, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
                        verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(if (s.reading) "Reading…" else "Choose the sheet of items", style = MaterialTheme.typography.bodyLarge)
                        HswButton("Choose a file", {
                            chooser.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv", "text/comma-separated-values", "application/csv", "text/plain", "application/vnd.ms-excel"))
                        }, primary = false, enabled = !s.reading && !s.sending)
                        Muted("An Excel (.xlsx) or CSV file with an item number column. Its items are added to the list below.")
                    }
                }
                if (s.error.isNotEmpty()) Note(s.error, bad = true)
                if (rows.isEmpty()) StateBlock("No items yet", "Add the items whose price has changed.", compact = true)
                else if (bad.isNotEmpty()) {
                    Note("${count(bad.size, "item", "items")} cannot be sent: not in the price list, or no price.", bad = true)
                    HswButton("Remove ${if (bad.size == 1) "it" else "them"}", vm::removeBad, primary = false)
                }
            }
        }
        items(rows, key = { "row-" + it.code }) { r ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                Column(Modifier.weight(1f)) {
                    Text(r.code, style = MaterialTheme.typography.titleMedium.tabular())
                    r.item?.description?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    if (r.problem.isNotEmpty()) Text(r.problem, style = MaterialTheme.typography.bodySmall, color = HswColor.error)
                }
                Text(r.price?.let(::dollars) ?: "–", style = MaterialTheme.typography.titleMedium.tabular())
                HswIconButton(ICON_CLOSE, "Remove ${r.code}", { vm.remove(r.code) }, enabled = !s.sending)
            }
        }
        item(key = "stores") {
            OrderCard {
                SectionHead("Which stores", "Choose every store, or only some. A store with none of the items in stock gets nothing.")
                StoreTicks(active.map { it.id to it.name }, picked) { id, _ -> vm.toggle(id) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Choose all", vm::chooseAll, primary = false)
                    HswButton("Choose none", vm::chooseNone, primary = false)
                }
            }
        }
        item(key = "send") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton(if (s.sending) "Sending…" else "Send to $where", { confirm = true }, enabled = !s.sending && rows.isNotEmpty() && bad.isEmpty() && picked.isNotEmpty(), busy = s.sending)
                if (rows.isNotEmpty() && picked.isEmpty()) Muted("Choose at least one store.")
            }
        }
        item(key = "senthead") { SectionTitle("Sent before", Modifier.padding(top = HswSize.spaceMd), count = s.sent.data?.size?.toString()) }
        when (val sent = s.sent) {
            Loaded.Loading -> item(key = "sentload") { Muted("Loading what was sent…") }
            Loaded.Failed -> item(key = "sentfail") { StateBlock("What was sent before did not load", error = true, onRetry = vm::loadSent) }
            is Loaded.Ready -> if (sent.data.isEmpty()) item(key = "sentnone") { StateBlock("Nothing sent yet", "Each list you send is kept here.") }
            else items(sent.data, key = { "push-" + it.id }) { p ->
                OrderCard {
                    Text(p.name.ifEmpty { "Price update" }, style = MaterialTheme.typography.titleMedium)
                    FactRow("Sent", printedWhen(p.sentAt))
                    FactRow("By", access.names[p.sentBy.lowercase()] ?: p.sentBy)
                    FactRow("Items", units(p.itemCount.toDouble()))
                    FactRow("Stores with labels", "${p.storeCount} of ${p.askedCount}")
                }
            }
            Loaded.Off -> Unit
        }
    }

    if (confirm) ConfirmDialog(
        "Send ${count(rows.size, "item", "items")} to $where?",
        "Each store gets labels only for the items it has stock of now. They show in Labels under Price updates, for the store to choose the label type and print.",
        "Send", onConfirm = vm::send, onDismiss = { confirm = false },
    )
}

/** Find an item by code, barcode or name, or scan it; choosing it adds it (the web ItemPicker with onPick: no quantity is asked). */
@Composable
private fun PushFinder(items: List<PriceItem>, disabled: Boolean, find: (String) -> PriceItem?, onScan: () -> Unit, onPick: (PriceItem) -> Unit) {
    var text by remember { mutableStateOf("") }
    val matches = remember(items, text) { searchItems(items, text) }
    fun choose(it: PriceItem) { text = ""; onPick(it) }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswField("Find an item", text, { if (!disabled) text = it }, Modifier.weight(1f), placeholder = "Type a code, barcode or name…", imeAction = ImeAction.Search, onDone = {
                (find(text) ?: matches.singleOrNull())?.let { choose(it) }
            })
            HswButton("Scan", onScan, Modifier.heightIn(min = HswNative.field), primary = false, enabled = !disabled, icon = ICON_SCAN)
        }
        if (matches.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).background(HswColor.paper2, MaterialTheme.shapes.medium)) {
            matches.forEachIndexed { n, m ->
                if (n > 0) Rule()
                Row(
                    Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(enabled = !disabled) { choose(m) }.padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
                ) {
                    Text(boldCode(m.code, " ${m.description}"), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    if (m.status.isNotEmpty() && m.status != "ACTIVE") ToneChip(m.status)
                }
            }
        }
    }
}
