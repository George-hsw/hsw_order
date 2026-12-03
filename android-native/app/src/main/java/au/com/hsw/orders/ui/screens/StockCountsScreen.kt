package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.theme.rememberListEntrance
import au.com.hsw.orders.ui.components.RefreshBox
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.StockCountsRepository
import au.com.hsw.orders.domain.Side
import au.com.hsw.orders.domain.byImpact
import au.com.hsw.orders.domain.scopeLabel
import au.com.hsw.orders.domain.variance
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.FilterChips
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswColor
import androidx.compose.foundation.layout.padding
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** All, Counting, Waiting for NAV and In NAV: the web Counts status filter. */
enum class CountsFilter(val status: String?, val label: String) { All(null, "All"), Open("open", "Counting"), Saved("saved", "Waiting for NAV"), Posted("posted", "In NAV") }

private val STATUS_LABEL = mapOf("open" to "Counting", "saved" to "Waiting for NAV", "posted" to "In NAV")
private val STATUS_TONE = mapOf("open" to Tone.Promo, "saved" to Tone.Warn, "posted" to Tone.Ok)

@Composable
fun CountStatusChip(status: String) = ToneChip(STATUS_LABEL[status] ?: status, STATUS_TONE[status] ?: Tone.Plain)

data class CountsState(
    val counts: Loaded<List<CountRow>> = Loaded.Loading,
    val filter: CountsFilter = CountsFilter.All,
    val q: String = "",
    val openId: String? = null,
    val current: CountRow? = null, // the opened count, as Copy for NAV changes it
    val lines: Loaded<List<CountLine>> = Loaded.Off,
    val nav: Boolean = false,
)

@HiltViewModel
class StockCountsViewModel @Inject constructor(private val repo: StockCountsRepository) : ViewModel() {
    private val _state = MutableStateFlow(CountsState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var storeIds: List<String> = emptyList()
    private var loadJob: Job? = null
    private var linesJob: Job? = null

    fun start(ids: List<String>) { if (storeIds.isEmpty()) { storeIds = ids; load() } }

    fun load() {
        loadJob?.cancel()
        _state.update { it.copy(counts = Loaded.Loading) }
        loadJob = viewModelScope.launch {
            val r = try { Loaded.Ready(repo.listCounts(storeIds)) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(counts = r) }
        }
    }

    fun setFilter(f: CountsFilter) = _state.update { it.copy(filter = f) }
    fun setQ(q: String) = _state.update { it.copy(q = q) }

    /** Opens one saved count: what was found, with Copy for NAV. */
    fun open(c: CountRow?) {
        linesJob?.cancel()
        _state.update { it.copy(openId = c?.id, current = c, nav = false, lines = if (c == null) Loaded.Off else Loaded.Loading) }
        if (c == null) return
        linesJob = viewModelScope.launch {
            val r = try { Loaded.Ready(repo.countLines(c.id)) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(lines = r) }
        }
    }

    fun setNav(on: Boolean) = _state.update { it.copy(nav = on) }

    suspend fun record(side: Side, ref: String): CountRow {
        val c = _state.value.current ?: error("No count")
        return repo.postCountSide(c.id, side.key, ref)
    }

    /**
     * A journal was recorded. The web reloads the list, which takes the open count off the screen and puts it back once the list is read,
     * with Copy for NAV closed: the count stays open here, updated, with Copy for NAV closed, while the list is read again.
     */
    fun changed(c: CountRow) {
        _state.update { st -> st.copy(current = st.current?.copy(status = c.status, navPosRef = c.navPosRef, navNegRef = c.navNegRef, savedAt = c.savedAt, postedAt = c.postedAt), nav = false) }
        refresh()
    }

    /** Reads the list again without hiding it. */
    private fun refresh() = viewModelScope.launch {
        runCatching { repo.listCounts(storeIds) }.onSuccess { l -> _state.update { it.copy(counts = Loaded.Ready(l)) } }
    }

    fun remove(c: CountRow) = viewModelScope.launch {
        try { repo.deleteCount(c.id); _messages.emit("Count deleted."); load() }
        catch (e: Exception) { e.unlessCancelled(); Usage.trackError("counts", e); _messages.emit("Could not delete the count. Try again.") }
    }
}

/** Every stock take for the store, newest first. Open a saved one to copy its adjustments for NAV, or to look back at what was found. */
@Composable
fun StockCountsScreen(access: Access, onMessage: (String) -> Unit, vm: StockCountsViewModel) {
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) { vm.start(access.stores.map { it.id }) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    var ask by remember { mutableStateOf<CountRow?>(null) }
    val who = { e: String? -> access.who(e).ifEmpty { "–" } }
    val all = s.counts.data

    RefreshBox(loading = s.counts is Loaded.Loading, onRefresh = vm::load) { StockCountsBody(access, s, vm, onDelete = { ask = it }) }

    val current = s.current
    if (current != null && all?.any { it.id == s.openId } == true) CountDetail(current, who, s.lines, s.nav, vm, onMessage)
    ask?.let { c ->
        ConfirmDialog(
            "Delete this ${scopeLabel(c).lowercase()}?", "${c.lines} ${if (c.lines == 1) "item" else "items"} counted at ${c.storeName} will be removed. This cannot be undone.",
            "Delete count", onConfirm = { vm.remove(c) }, onDismiss = { ask = null }, danger = true,
        )
    }
}

/** The Counts list for a state: search, the status filter and a card per count. Drawn in screenshot tests. */
@Composable
internal fun StockCountsBody(access: Access, s: CountsState, vm: StockCountsViewModel, onDelete: (CountRow) -> Unit) {
    val who = { e: String? -> access.who(e).ifEmpty { "–" } }
    val multi = access.multi
    val all = s.counts.data

    val shown = remember(all, s.filter, s.q) {
        val term = s.q.trim().lowercase()
        (all ?: emptyList()).filter { c ->
            (s.filter.status == null || c.status == s.filter.status) &&
                (term.isEmpty() || listOf(scopeLabel(c), c.storeName, c.navPosRef, c.navNegRef, c.createdBy).any { it?.lowercase()?.contains(term) == true })
        }
    }

    val entrance = rememberListEntrance() // the cards rise in one after another when the list first fills
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                // The bar and the tab say Counts: the first line says what the list holds.
                ScreenLead("Every stock take for your ${if (multi) "stores" else "store"}, newest first")
                HswField("Search counts", s.q, vm::setQ, placeholder = "Search by vendor, category, NAV number, person or store…")
                FilterChips(CountsFilter.entries.map { it to it.label }, s.filter, vm::setFilter)
            }
        }
        when {
            s.counts is Loaded.Failed -> item(key = "failed") { StateBlock("Counts did not load", "Check your connection and try again.", error = true, onRetry = vm::load) }
            all == null -> item(key = "loading") { LoadingBlock(160.dp) }
            shown.isEmpty() -> item(key = "empty") {
                val none = all.isEmpty()
                StateBlock(if (none) "No stock takes yet" else "No counts match", if (none) "Start one on the Count tab." else "Try a different search or status.")
            }
            else -> animatedItems(shown, key = { it.id }, entrance = entrance) { c ->
                HswCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(scopeLabel(c), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        CountStatusChip(c.status)
                    }
                    Text("Started ${countWhen(c.createdAt)}${if (multi) ", ${c.storeName}" else ""}, by ${who(c.createdBy)}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                    StatGrid(listOf(Stat("Items", c.lines.toString()), Stat("Differ", c.differ.toString()), Stat("More", money(c.gainValue)), Stat("Fewer", money(c.lossValue))))
                    Row(Modifier.fillMaxWidth().padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalAlignment = Alignment.CenterVertically) {
                        if (c.status == "open") Muted("Continue on the Count tab", Modifier.weight(1f)) else HswButton("Open", { vm.open(c) }, Modifier.weight(1f), primary = false)
                        if (c.status != "posted") DangerButton("Delete", { onDelete(c) })
                    }
                }
            }
        }
    }
}

/** One saved count: what was found, with Copy for NAV. */
@Composable
private fun CountDetail(count: CountRow, who: (String?) -> String, lines: Loaded<List<CountLine>>, nav: Boolean, vm: StockCountsViewModel, onMessage: (String) -> Unit) {
    val list = lines.data
    val differences = byImpact(list ?: emptyList()).filter { variance(it) != 0.0 }
    HswDialog("${count.storeName}, ${scopeLabel(count)}, ${countWhen(count.createdAt)}", { vm.open(null) }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), itemVerticalAlignment = Alignment.CenterVertically) {
            CountStatusChip(count.status)
            Muted("Started by ${who(count.createdBy)}.")
        }
        count.navPosRef?.takeIf { it.isNotEmpty() }?.let { Muted("Positive adjustment entered as $it.") }
        count.navNegRef?.takeIf { it.isNotEmpty() }?.let { Muted("Negative adjustment entered as $it.") }
        when {
            lines is Loaded.Failed -> StateBlock("The lines did not load", error = true)
            list == null -> PopupLoading()
            differences.isEmpty() -> StateBlock("Every counted item matched the system", compact = true)
            else -> differences.forEach { l -> CountLineCard(l, showValue = true, systemFirst = true) }
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Close", { vm.open(null) }, primary = false)
            if (list != null && differences.isNotEmpty()) HswButton("Copy for NAV", { vm.setNav(true) })
        }
    }
    if (list != null && nav) {
        CountNavDialog(count, list, onRecord = vm::record, onChanged = vm::changed, onClose = { vm.setNav(false) }, onMessage = onMessage)
    }
}
