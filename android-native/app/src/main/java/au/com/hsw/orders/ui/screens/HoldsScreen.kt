package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.HoldRow
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.plain
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class HoldsState(
    val stores: List<StoreRow>? = null,
    val holds: List<HoldRow>? = null,
    val failed: Boolean = false,
    val chosen: Set<String>? = null, // null: every store
    val filter: String = "",
)

@HiltViewModel
class HoldsViewModel @Inject constructor(private val repo: ClosuresRepository) : ViewModel() {
    private val _state = MutableStateFlow(HoldsState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()

    init { load() }

    fun load() {
        _state.update { it.copy(stores = null, holds = null, failed = false) }
        viewModelScope.launch {
            try {
                val stores = async { repo.opsStores() }
                val holds = async { repo.holds() }
                val s = stores.await(); val h = holds.await()
                _state.update { it.copy(stores = s, holds = h) }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(failed = true) } }
        }
    }

    private fun reloadHolds() = viewModelScope.launch { runCatching { repo.holds() }.onSuccess { h -> _state.update { it.copy(holds = h) } } }

    private fun active() = _state.value.stores.orEmpty().filter { it.active }
    fun picked(): Set<String> = _state.value.chosen ?: active().map { it.id }.toSet()
    fun chooseAll() = _state.update { it.copy(chosen = null) }
    fun chooseNone() = _state.update { it.copy(chosen = emptySet()) }
    fun toggle(id: String) { val p = picked(); _state.update { it.copy(chosen = if (id in p) p - id else p + id) } }
    fun setFilter(id: String) = _state.update { it.copy(filter = id) }

    /** Holds an item at the chosen stores, or changes its minimum. Returns false to keep the item on screen. */
    suspend fun add(item: PriceItem, qty: Int): Boolean {
        val picked = picked()
        if (picked.isEmpty()) { _messages.emit("Choose at least one store."); return false }
        return try {
            repo.setHold(picked.toList(), item.code, qty)
            val where = if (picked.size == active().size) "every store" else "${picked.size} ${if (picked.size == 1) "store" else "stores"}"
            _messages.emit("${item.code} is now always in stock: at least $qty at $where.")
            reloadHolds()
            true
        } catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not save the hold. Try again.")); false }
    }

    fun remove(h: HoldRow, storeName: String) = viewModelScope.launch {
        try { repo.removeHold(h.storeId, h.itemCode); _messages.emit("${h.itemCode} is no longer held at $storeName."); reloadHolds() }
        catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not remove the hold. Try again.")) }
    }
}

/**
 * Operations: items a store must always have in stock (the web Holds). Each hold is an item, a store and a minimum. A store below its minimum
 * gets the item in its suggested order, and sees it on the Hold tab of the vendor. Setting an item again changes its minimum.
 */
@Composable
fun HoldsScreen(onMessage: (String) -> Unit, vm: HoldsViewModel) {
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val priceList = rememberPriceList()
    val names = remember(priceList) { priceList?.associate { it.code to it.description } }
    var ask by remember { mutableStateOf<HoldRow?>(null) }
    val stores = s.stores
    val holds = s.holds

    if (s.failed) return StateBlock("The holds did not load", error = true, onRetry = vm::load)
    if (stores == null || holds == null) return LoadingState()

    HoldsBody(stores, holds, names, s, vm, onMessage, onRemove = { ask = it })

    ask?.let { h ->
        val storeName = { id: String -> stores.firstOrNull { it.id == id }?.name ?: "A store" }
        ConfirmDialog("Stop holding ${h.itemCode} at ${storeName(h.storeId)}?", "The store will no longer be asked to keep a minimum of this item.", "Stop holding",
            onConfirm = { vm.remove(h, storeName(h.storeId)) }, onDismiss = { ask = null }, danger = true)
    }
}

/** Always in stock for a state: adding a hold, and the held items. Drawn in screenshot tests. */
@Composable
internal fun HoldsBody(stores: List<StoreRow>, holds: List<HoldRow>, names: Map<String, String>?, s: HoldsState, vm: HoldsViewModel, onMessage: (String) -> Unit, onRemove: (HoldRow) -> Unit) {
    val active = stores.filter { it.active }
    val storeName = { id: String -> stores.firstOrNull { it.id == id }?.name ?: "A store" }
    val picked = s.chosen ?: active.map { it.id }.toSet()
    val rows = holds.filter { s.filter.isEmpty() || it.storeId == s.filter }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Choose items a store must always have, and the least it should hold",
                    detail = "When a store falls below it, the item is added to that store’s suggested order, and it shows on the Hold tab of the vendor.")
            }
        }
        item(key = "add") {
            OrderCard {
                SectionHead("Add or change a hold")
                Text("Stores", style = MaterialTheme.typography.labelMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("All stores", vm::chooseAll, primary = false)
                    HswButton("None", vm::chooseNone, primary = false)
                }
                StoreTicks(active.map { it.id to it.name }, picked) { id, _ -> vm.toggle(id) }
                Muted("Find the item and enter the minimum quantity. Adding an item that is already held changes its minimum.")
                ItemPicker(onMessage = onMessage, onAdd = vm::add)
            }
        }
        item(key = "listhead") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                SectionTitle("Held items", count = "${rows.size} ${if (rows.size == 1) "hold" else "holds"}")
                Picker("Store", listOf("" to "All stores") + active.map { it.id to it.name }, s.filter, vm::setFilter, Modifier.fillMaxWidth())
            }
        }
        if (rows.isEmpty()) item(key = "none") { StateBlock("Nothing is held yet", "Add an item above to make sure stores always have it.") }
        else animatedItems(rows, key = { it.storeId + "|" + it.itemCode }) { h ->
            HswCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Column(Modifier.weight(1f)) {
                        Text(names?.get(h.itemCode)?.takeIf { it.isNotEmpty() } ?: h.itemCode, style = MaterialTheme.typography.titleMedium)
                        Text(h.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                    }
                    HswIconButton(ICON_CLOSE, "Remove ${h.itemCode} at ${storeName(h.storeId)}", { onRemove(h) })
                }
                StatGrid(listOf(Stat("Store", storeName(h.storeId)), Stat("Minimum", n(h.minQty))), columns = 2)
            }
        }
    }
}
