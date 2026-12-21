package au.com.hsw.orders.ui.screens

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.PromoGroup
import au.com.hsw.orders.domain.groupPromos
import au.com.hsw.orders.domain.noOrderReason
import au.com.hsw.orders.domain.promoDay
import au.com.hsw.orders.domain.shownStock
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.components.RefreshBox
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface PromoLoad {
    data object Loading : PromoLoad
    data object Failed : PromoLoad
    data class Ready(val products: List<Product>, val blocked: Set<String>) : PromoLoad
}

data class PromoState(val storeId: String = "", val load: PromoLoad = PromoLoad.Loading, val q: String = "")

@HiltViewModel
class PromoViewModel @Inject constructor(private val orders: OrdersRepository, private val context: OrderContextRepository) : ViewModel() {
    private val _state = MutableStateFlow(PromoState())
    val state = _state.asStateFlow()
    private var job: kotlinx.coroutines.Job? = null

    fun start(storeId: String) { if (_state.value.storeId.isEmpty() && storeId.isNotEmpty()) changeStore(storeId) }

    fun changeStore(id: String) { _state.update { it.copy(storeId = id) }; load() }

    fun load() {
        val id = _state.value.storeId
        if (id.isEmpty()) return
        _state.update { it.copy(load = PromoLoad.Loading) }
        job?.cancel()
        job = viewModelScope.launch {
            try {
                // A store's blocked items are left out (the admin sees them, as in Order). If that list fails the promotions still show.
                val blockedAsk = async { try { context.blockedItems(id).map { it.itemCode }.toSet() } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; Usage.trackError("blocked items", e); emptySet() } } // asked alongside the promotions
                val products = orders.promoItems(id)
                val blocked = blockedAsk.await()
                if (_state.value.storeId == id) _state.update { it.copy(load = PromoLoad.Ready(products, blocked)) }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("promo items", e)
                if (_state.value.storeId == id) _state.update { it.copy(load = PromoLoad.Failed) }
            }
        }
    }

    fun setQ(q: String) = _state.update { it.copy(q = q) }
}

/** What Order would list: no status this vendor's items may not be ordered under, and no item the store blocked (the admin sees those). */
internal fun promoGroups(load: PromoLoad.Ready, q: String, isAdmin: Boolean): List<PromoGroup> {
    val term = q.trim().lowercase()
    return groupPromos(load.products.filter { p ->
        noOrderReason(p.stock?.vendorNo ?: "", p.item.status) == null && (isAdmin || p.item.code !in load.blocked) &&
            (term.isEmpty() || listOf(p.stock?.vendorNo, p.item.code, p.item.description).any { it?.lowercase()?.contains(term) == true })
    })
}

/** Every item on a promotional cost at the store today, by supplier (the web Promo tab). 'Order from' opens Order on that supplier. */
@Composable
fun PromoScreen(access: Access, onOrder: (OrderJump) -> Unit, vm: PromoViewModel) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val stores = access.stores
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) {
        val saved = prefs.getString(STORE_KEY, null) // the same store Order last used
        vm.start(stores.firstOrNull { it.id == saved }?.id ?: stores.firstOrNull()?.id ?: "")
    }
    if (stores.isEmpty()) { StateBlock("No stores yet", "Add a store on the Stores tab first."); return }
    RefreshBox(loading = s.load is PromoLoad.Loading, onRefresh = vm::load) {
        PromoBody(access, s, vm, onStore = { id -> prefs.edit().putString(STORE_KEY, id).apply(); vm.changeStore(id) }, onOrder = onOrder)
    }
}

/** The Promo list for a state. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun PromoBody(access: Access, s: PromoState, vm: PromoViewModel, onStore: (String) -> Unit, onOrder: (OrderJump) -> Unit) {
    val stores = access.stores
    val ready = s.load as? PromoLoad.Ready
    val groups = remember(ready, s.q, access.isAdmin) { if (ready == null) emptyList() else promoGroups(ready, s.q, access.isAdmin) }
    val total = groups.sumOf { it.products.size }
    val storeName = stores.firstOrNull { it.id == s.storeId }?.name ?: ""
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Items on a promotional cost at ${storeName.ifEmpty { "your store" }} today, by supplier.")
                if (stores.size > 1) Picker("Store", stores.map { it.id to it.name }, s.storeId, onStore)
                HswField("Search promotions", s.q, vm::setQ, placeholder = "Supplier, item or description…")
            }
        }
        when {
            s.load is PromoLoad.Failed -> item(key = "failed") { StateBlock("Promotions did not load", "Check your connection and try again.", error = true, onRetry = vm::load) }
            ready == null -> item(key = "loading") { LoadingBlock() }
            groups.isEmpty() -> item(key = "empty") {
                val searching = s.q.isNotBlank()
                StateBlock(if (searching) "No promotions match" else "No promotions running", if (searching) "Try a different search." else "Promotional costs from LS show here while they run.")
            }
            else -> {
                item(key = "count") { Muted("${groups.size} ${if (groups.size == 1) "supplier" else "suppliers"}, $total ${if (total == 1) "item" else "items"} on promo.") }
                groups.forEach { g ->
                    item(key = "g:${g.vendor}") {
                        OrderCard {
                            Text(g.vendor, style = MaterialTheme.typography.titleMedium)
                            Muted("${g.products.size} ${if (g.products.size == 1) "item" else "items"} on promo, ${if (g.firstEnd == g.lastEnd) "until ${promoDay(g.firstEnd)}" else "ending ${promoDay(g.firstEnd)} to ${promoDay(g.lastEnd)}"}")
                            HswButton("Order from ${g.vendor}", { onOrder(OrderJump(s.storeId, g.vendor, "", Show.Promo)) }, Modifier.fillMaxWidth())
                        }
                    }
                    items(g.products, key = { "p:${g.vendor}:${it.item.code}" }) { p ->
                        val st = p.stock!!
                        OrderCard {
                            Text(p.item.description, style = MaterialTheme.typography.titleSmall)
                            Muted(p.item.code)
                            StatGrid(listOf(
                                Stat("Promo cost", money2(st.storeCost)),
                                Stat("Normal cost", st.normalCost?.takeIf { it > 0 }?.let(::money2) ?: "–"),
                                Stat("Ends", promoDay(st.costPromoUntil!!)),
                                Stat("In stock", shownStock(st.inventory)?.let { v -> if (v % 1.0 == 0.0) v.toLong().toString() else v.toString() } ?: "–"),
                            ))
                        }
                    }
                }
            }
        }
    }
}
