package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.StockCountsRepository
import au.com.hsw.orders.domain.AU
import au.com.hsw.orders.domain.lastCounted
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.scopeLabel
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.pressFeedback
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.inject.Inject

/** One load as the web useLoad has it: not asked for, loading, failed, or the answer. */
sealed interface Loaded<out T> {
    data object Off : Loaded<Nothing>
    data object Loading : Loaded<Nothing>
    data object Failed : Loaded<Nothing>
    data class Ready<T>(val data: T) : Loaded<T>
}
val <T> Loaded<T>.data: T? get() = (this as? Loaded.Ready<T>)?.data

private val countDay = DateTimeFormatter.ofPattern("d MMM yyyy", AU)
/** "13 Nov 2026", as the web stock take screens show a date. */
fun countWhen(iso: String?): String = iso?.let(::parseInstant)?.let { countDay.format(it.atZone(ZoneId.systemDefault())) } ?: ""

/** Rethrows a cancellation, so a load that was replaced never reports a failure. */
internal fun Exception.unlessCancelled() { if (this is kotlinx.coroutines.CancellationException) throw this }

enum class Pick(val key: String, val label: String) { Vendor("vendor", "A vendor"), Category("category", "A category"), None("none", "Just scan") }

/** A vendor or category to count: what it is called, a line under it, and how many items the store holds of it. */
data class ScopeOption(val value: String, val label: String, val sub: String, val items: Int)

data class StockTakeState(
    val storeId: String = "",
    val active: CountRow? = null, // the count being counted
    val counts: Loaded<List<CountRow>> = Loaded.Loading,
    val rolling: Boolean = false, // the scope picker is showing
    val pick: Pick = Pick.Vendor,
    val filter: String = "",
    val starting: Boolean = false,
    val picker: Loaded<List<ScopeOption>> = Loaded.Off, // the vendors or categories, for the pick in use
)

@HiltViewModel
class StockTakeViewModel @Inject constructor(private val repo: StockCountsRepository, private val orders: OrdersRepository) : ViewModel() {
    private val _state = MutableStateFlow(StockTakeState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private val s get() = _state.value
    private var countsJob: Job? = null
    private var pickerJob: Job? = null

    fun start(storeId: String) { if (s.storeId.isEmpty() && storeId.isNotEmpty()) { _state.update { it.copy(storeId = storeId) }; loadCounts() } }

    fun changeStore(id: String) {
        if (id == s.storeId) return
        pickerJob?.cancel()
        _state.update { it.copy(storeId = id, active = null, rolling = false, picker = Loaded.Off) }
        loadCounts()
    }

    fun loadCounts() {
        val id = s.storeId
        countsJob?.cancel()
        _state.update { it.copy(counts = Loaded.Loading) }
        countsJob = viewModelScope.launch {
            val r = try { Loaded.Ready(repo.listCounts(listOf(id))) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            if (s.storeId == id) _state.update { it.copy(counts = r) }
        }
    }

    /** Carry on with a count, or a count's new status (saved, posted) while it is open. */
    fun setActive(c: CountRow) = _state.update { it.copy(active = c) }

    /** Back to the start screen: the count stays open, and the list is read again. */
    fun leave() { _state.update { it.copy(active = null) }; loadCounts() }

    fun toggleRolling() { _state.update { it.copy(rolling = !it.rolling) }; loadPicker() }
    fun setPick(p: Pick) { _state.update { it.copy(pick = p, filter = "") }; loadPicker() }
    fun setFilter(v: String) = _state.update { it.copy(filter = v) }

    /** The vendors or the categories, read each time the picker opens on them, as the web does. */
    fun loadPicker() {
        pickerJob?.cancel()
        val id = s.storeId; val pick = s.pick
        if (!s.rolling || pick == Pick.None) { _state.update { it.copy(picker = Loaded.Off) }; return }
        _state.update { it.copy(picker = Loaded.Loading) }
        pickerJob = viewModelScope.launch {
            val r = try {
                Loaded.Ready(
                    if (pick == Pick.Vendor) orders.vendors(id).options.map { ScopeOption(it.vendor, it.vendor, "", it.items) }
                    else repo.categories(id).map { ScopeOption(it.category, it.category, it.division ?: "", it.items) },
                )
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            if (s.storeId == id && s.pick == pick) _state.update { it.copy(picker = r) }
        }
    }

    /** The store's open full count, if there is one. */
    fun openFull(): CountRow? = s.counts.data?.firstOrNull { it.status == "open" && it.kind == "full" }

    fun begin(kind: String, scopeType: String, scopeValue: String?) {
        if (s.starting) return
        _state.update { it.copy(starting = true) }
        viewModelScope.launch {
            try {
                val c = repo.openCount(s.storeId, kind, "", scopeType, scopeValue)
                Usage.track("stock_count_start", mapOf("kind" to kind, "scope" to scopeType), s.storeId)
                _state.update { it.copy(active = c, rolling = false, picker = Loaded.Off) }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("stock take", e); _messages.emit("Could not start the count. Try again.") }
            finally { _state.update { it.copy(starting = false) } }
        }
    }

    fun remove(c: CountRow) = viewModelScope.launch {
        try { repo.deleteCount(c.id); _messages.emit("Count deleted."); loadCounts() }
        catch (e: Exception) { e.unlessCancelled(); Usage.trackError("stock take", e); _messages.emit("Could not delete the count. Try again.") }
    }
}

private sealed interface StartAsk {
    data object Full : StartAsk
    data class Delete(val c: CountRow) : StartAsk
}

/** Start a stock take, or carry on with one that is open. A full count covers the whole store; a rolling count is one vendor or category. */
@Composable
fun StockTakeScreen(access: Access, onMessage: (String) -> Unit, vm: StockTakeViewModel) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val stores = access.stores
    val s by vm.state.collectAsState()
    ShareScreen(s.storeId) // George answers about the store chosen here
    LaunchedEffect(Unit) {
        val saved = prefs.getString(STORE_KEY, null) // the same store the Order tab last used
        vm.start(stores.firstOrNull { it.id == saved }?.id ?: stores.firstOrNull()?.id ?: "")
    }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    var ask by remember { mutableStateOf<StartAsk?>(null) }

    if (stores.isEmpty()) { StateBlock("No stores yet", "Add a store on the Stores tab first."); return }
    val store = stores.firstOrNull { it.id == s.storeId }
    val active = s.active
    if (active != null && store != null) {
        Scoped(active.id) {
            StockCountScreen(active, store, access.canManage(store.id), onChange = vm::setActive, onLeave = vm::leave, onMessage = onMessage, vm = hiltViewModel())
        }
        return
    }

    StockTakeBody(
        access, s, vm, onStore = { prefs.edit().putString(STORE_KEY, it).apply(); vm.changeStore(it) },
        onFull = { val existing = vm.openFull(); if (existing != null) vm.setActive(existing) else ask = StartAsk.Full },
        onDelete = { ask = StartAsk.Delete(it) },
    )

    when (val a = ask) {
        StartAsk.Full -> ConfirmDialog(
            "Start a full stock take at ${store?.name ?: "this store"}?",
            "Everyone at the store can scan into it from their own phone, and it stays open until you finish it. Items nobody scans are left alone unless you decide otherwise at the end.",
            "Start the stock take", onConfirm = { vm.begin("full", "none", null) }, onDismiss = { ask = null }, cancelLabel = "Not now",
        )
        is StartAsk.Delete -> ConfirmDialog(
            "Delete this ${scopeLabel(a.c).lowercase()}?", "Everything counted so far will be removed. This cannot be undone.",
            "Delete count", onConfirm = { vm.remove(a.c) }, onDismiss = { ask = null }, danger = true,
        )
        null -> Unit
    }
}

/** The Count tab's start screen for a state: counts in progress, the two ways to start, and the rolling count's list. Drawn in screenshot tests. */
@Composable
internal fun StockTakeBody(access: Access, s: StockTakeState, vm: StockTakeViewModel, onStore: (String) -> Unit, onFull: () -> Unit, onDelete: (CountRow) -> Unit) {
    val stores = access.stores
    val store = stores.firstOrNull { it.id == s.storeId }
    val counts = s.counts.data ?: emptyList()
    val openCounts = counts.filter { it.status == "open" }
    val options = remember(s.picker, s.filter) {
        val term = s.filter.trim().lowercase()
        (s.picker.data ?: emptyList()).filter { term.isEmpty() || it.label.lowercase().contains(term) || it.sub.lowercase().contains(term) }
    }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            // The bar says Stock take: the first line is the store.
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                ScreenLead(store?.name ?: "", detail = "Count the whole store, or a small part of it, and compare with the system as you go.")
                if (access.multi) Picker("Store", stores.map { it.id to it.name }, s.storeId, onStore, Modifier.fillMaxWidth())
            }
        }
        if (openCounts.isNotEmpty()) {
            item(key = "openhead") { SectionTitle("In progress", count = openCounts.size.toString()) }
            animatedItems(openCounts, key = { "open-" + it.id }) { c ->
                HswCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(scopeLabel(c), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Text("Started ${countWhen(c.createdAt)}", style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                    }
                    StatGrid(listOf(Stat("Counted", c.lines.toString()), Stat("Differ", c.differ.toString(), if (c.differ > 0) HswColor.warn else HswColor.ink)), columns = 2)
                    Row(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        HswButton("Continue", { vm.setActive(c) }, Modifier.weight(1f), primary = false)
                        DangerButton("Delete", { onDelete(c) })
                    }
                }
            }
        }
        item(key = "starthead") { SectionTitle(if (openCounts.isEmpty()) "Start a count" else "Start another") }
        item(key = "tiles") {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                StartTile("Full stock take", "Count every item in the store, then copy the gains and losses for NAV.", Modifier.weight(1f), enabled = !s.starting,
                    note = if (openCounts.any { it.kind == "full" }) "One is open. Tap to continue it." else null, onClick = onFull)
                StartTile("Rolling count", "Check one vendor or category, or just scan a few items, and fix the stock as you go.", Modifier.weight(1f), chosen = s.rolling, onClick = vm::toggleRolling)
            }
        }
        if (s.rolling) {
            item(key = "pickhead") {
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    SectionTitle("What are you counting?")
                    Segmented(Pick.entries.map { it to it.label }, s.pick, vm::setPick)
                }
            }
            when {
                s.pick == Pick.None -> item(key = "justscan") {
                    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Muted("Scan any items you like. There is no list to work through, so you finish when you are done.")
                        HswButton("Start scanning", { vm.begin("rolling", "none", null) }, Modifier.fillMaxWidth(), enabled = !s.starting, icon = ICON_SCAN)
                    }
                }
                s.picker is Loaded.Failed -> item(key = "pickfail") { StateBlock("The list did not load", error = true, onRetry = vm::loadPicker) }
                s.picker !is Loaded.Ready -> item(key = "pickload") { LoadingBlock(120.dp) }
                else -> {
                    val noun = s.pick.key
                    item(key = "pickfind") { HswField("Find a $noun", s.filter, vm::setFilter, placeholder = "Find a $noun…", imeAction = ImeAction.Search) }
                    if (options.isEmpty()) item(key = "picknone") { StateBlock("No $noun matches", compact = true) }
                    animatedItems(options, key = { "opt-$noun-" + it.value }) { o ->
                        val last = lastCounted(counts, noun, o.value)
                        HswCard {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                                    Text(o.label, style = MaterialTheme.typography.titleMedium)
                                    Text("${if (o.sub.isNotEmpty()) "${o.sub}, " else ""}${o.items} ${if (o.items == 1) "item" else "items"}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                                    ToneChip(if (last != null) "Counted ${countWhen(last)}" else "Not counted yet", if (last != null) Tone.Plain else Tone.Warn)
                                }
                                HswButton("Count", { vm.begin("rolling", noun, o.value) }, primary = false, enabled = !s.starting)
                            }
                        }
                    }
                }
            }
        }
        if (s.counts is Loaded.Failed) item(key = "countsfail") { StateBlock("Your counts did not load", error = true, onRetry = vm::loadCounts) }
    }
}

/** One of the two ways to start (the web .flagbtn.hometile): a title, what it does, and a note. */
@Composable
private fun StartTile(title: String, body: String, modifier: Modifier, enabled: Boolean = true, chosen: Boolean = false, note: String? = null, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    Column(
        modifier.fillMaxHeight().pressFeedback(source).clip(MaterialTheme.shapes.medium).background(HswColor.paper2)
            .border(if (chosen) 2.dp else 1.dp, if (chosen) HswColor.accentEdge else HswColor.rule, MaterialTheme.shapes.medium)
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = title + if (chosen) ", open" else "" }
            .padding(HswSize.spaceSm),
        verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(body, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
        note?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = HswColor.link) }
    }
}
