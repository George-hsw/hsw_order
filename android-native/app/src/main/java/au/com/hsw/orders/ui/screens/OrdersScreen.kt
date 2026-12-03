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
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.OrderStatus
import au.com.hsw.orders.data.OrderSummary
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.domain.AU
import au.com.hsw.orders.domain.groupByVendor
import au.com.hsw.orders.domain.lineCost
import au.com.hsw.orders.domain.navText
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.FilterChips
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.inject.Inject

/** All, Open, Copied, On the way (ordered, not received) and Received: the web Orders status filter. */
enum class OrdersFilter(val label: String) { All("All"), Open("Open"), Copied("Copied"), Ordered("On the way"), Received("Received") }

data class OrdersState(val orders: List<OrderSummary>? = null, val failed: Boolean = false, val filter: OrdersFilter = OrdersFilter.All, val q: String = "", val openId: String? = null)

sealed interface LinesLoad {
    data object Loading : LinesLoad
    data object Failed : LinesLoad
    data class Ready(val lines: List<OrderLine>) : LinesLoad
}

@HiltViewModel
class OrdersViewModel @Inject constructor(private val repo: OrdersRepository) : ViewModel() {
    private val _state = MutableStateFlow(OrdersState())
    val state = _state.asStateFlow()
    private val _lines = MutableStateFlow<LinesLoad>(LinesLoad.Loading)
    val lines = _lines.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var storeIds: List<String> = emptyList()

    fun start(ids: List<String>) { if (storeIds.isEmpty() && ids.isNotEmpty()) { storeIds = ids; load() } }

    fun load() {
        _state.update { it.copy(failed = false, orders = null) }
        viewModelScope.launch {
            try { val o = repo.listOrders(storeIds); _state.update { it.copy(orders = o) } }
            catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; _state.update { it.copy(failed = true) } }
        }
    }

    fun setFilter(f: OrdersFilter) = _state.update { it.copy(filter = f) }
    fun setQ(q: String) = _state.update { it.copy(q = q) }

    fun open(id: String?) {
        _state.update { it.copy(openId = id) }
        if (id == null) return
        _lines.value = LinesLoad.Loading
        viewModelScope.launch {
            _lines.value = try { LinesLoad.Ready(repo.orderLines(id)) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; LinesLoad.Failed }
        }
    }

    fun remove(o: OrderSummary) = viewModelScope.launch {
        try { repo.deleteOrder(o.id); Usage.track("order_deleted", mapOf("vendor" to o.vendorNo), o.storeId); _messages.emit("${o.vendorNo} order deleted."); load() }
        catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; Usage.trackError("orders", e); _messages.emit("Could not delete the order. Try again.") }
    }

    fun markReceived(o: OrderSummary) = viewModelScope.launch {
        try { repo.receiveOrder(o.id, ""); Usage.track("order_received", mapOf("vendor" to o.vendorNo), o.storeId); _messages.emit("${o.vendorNo} order marked received."); _state.update { it.copy(openId = null) }; load() }
        catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; Usage.trackError("orders", e); _messages.emit(e.message?.takeIf { it.isNotBlank() } ?: "Could not mark it received. Try again.") }
    }
}

private val whenFormat = DateTimeFormatter.ofPattern("d MMM yyyy", AU)
private fun whenOf(iso: String?) = iso?.let(::parseInstant)?.let { whenFormat.format(it.atZone(ZoneId.systemDefault())) } ?: ""

private sealed interface Ask {
    data class Delete(val o: OrderSummary) : Ask
    data class Receive(val o: OrderSummary) : Ask
}

/** Every order for the store, newest first. Open one to see its lines or copy it for NAV again (the web Orders tab). */
@Composable
fun OrdersScreen(access: Access, onMessage: (String) -> Unit, vm: OrdersViewModel) {
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) { vm.start(access.stores.map { it.id }) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    var ask by remember { mutableStateOf<Ask?>(null) }
    val who = { e: String? -> access.who(e).ifEmpty { "–" } }

    RefreshBox(loading = s.orders == null && !s.failed, onRefresh = vm::load) { OrdersBody(access, s, vm, onReceive = { ask = Ask.Receive(it) }, onDelete = { ask = Ask.Delete(it) }) }

    s.orders?.firstOrNull { it.id == s.openId }?.let { o -> OrderDetail(o, who, vm, onMessage, onMarkReceived = { ask = Ask.Receive(o) }) }
    when (val a = ask) {
        is Ask.Delete -> ConfirmDialog(
            "Delete the ${a.o.vendorNo} order?", "${a.o.lines} ${if (a.o.lines == 1) "line" else "lines"} for ${a.o.storeName.ifEmpty { "this store" }} will be removed. This cannot be undone.",
            "Delete order", onConfirm = { vm.remove(a.o) }, onDismiss = { ask = null }, danger = true,
        )
        is Ask.Receive -> ConfirmDialog(
            "Mark the ${a.o.vendorNo} order received?", "This records that ${a.o.storeName.ifEmpty { "the store" }} received it. It does not change anything in NAV.",
            "Mark received", onConfirm = { vm.markReceived(a.o) }, onDismiss = { ask = null },
        )
        null -> Unit
    }
}

/** The Orders list for a state: the search, the status filter and one card per order. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun OrdersBody(access: Access, s: OrdersState, vm: OrdersViewModel, onReceive: (OrderSummary) -> Unit, onDelete: (OrderSummary) -> Unit) {
    val who = { e: String? -> access.who(e).ifEmpty { "–" } }
    val multi = access.multi

    val shown = remember(s.orders, s.filter, s.q) {
        val term = s.q.trim().lowercase()
        (s.orders ?: emptyList()).filter { o ->
            val statusOk = when (s.filter) {
                OrdersFilter.All -> true
                OrdersFilter.Received -> o.receivedAt != null
                OrdersFilter.Open -> o.status == OrderStatus.OPEN && o.receivedAt == null
                OrdersFilter.Copied -> o.status == OrderStatus.COPIED && o.receivedAt == null
                OrdersFilter.Ordered -> o.status == OrderStatus.ORDERED && o.receivedAt == null
            }
            statusOk && (term.isEmpty() || listOf(o.navRef, o.vendorNo, who(o.createdBy), o.storeName).any { it?.lowercase()?.contains(term) == true })
        }
    }

    val entrance = rememberListEntrance() // the cards rise in one after another when the list first fills
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Every order for your ${if (multi) "stores" else "store"}, newest first")
                HswField("Search orders", s.q, vm::setQ, placeholder = "Vendor, NAV number, person or store…")
                FilterChips(OrdersFilter.entries.map { it to it.label }, s.filter, vm::setFilter)
            }
        }
        when {
            s.failed -> item(key = "failed") { StateBlock("Orders did not load", "Check your connection and try again.", error = true, onRetry = vm::load) }
            s.orders == null -> item(key = "loading") { LoadingBlock() }
            shown.isEmpty() -> item(key = "empty") {
                val none = s.orders!!.isEmpty()
                StateBlock(if (none) "No orders yet" else "No orders match", if (none) "Orders appear here as soon as you save an item on the Order tab." else "Try a different search or status.")
            }
            else -> animatedItems(shown, key = { it.id }, entrance = entrance) { o ->
                OrderCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(o.vendorNo, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        StatusChip(o.status, o.receivedAt != null)
                    }
                    Muted("Started ${whenOf(o.createdAt)}${if (multi) ", ${o.storeName}" else ""}, by ${who(o.createdBy)}")
                    StatGrid(listOf(
                        Stat("Lines", o.lines.toString()), Stat("Units", o.units.toString()), Stat("Cost", money(o.cost)),
                        Stat("NAV order", o.navRef ?: "Not yet", if (o.navRef == null) HswColor.muted else HswColor.ink),
                    ))
                    FlowRow(Modifier.fillMaxWidth().padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        HswButton("Open", { vm.open(o.id) }, primary = false)
                        if (o.status == OrderStatus.ORDERED && o.receivedAt == null) HswButton("Mark received", { onReceive(o) }, primary = false)
                        if (o.status != OrderStatus.ORDERED) DangerButton("Delete", { onDelete(o) })
                    }
                }
            }
        }
    }
}

/** One order's lines, with a copy button for each vendor. Read only: an open order is changed on the Order tab. */
@Composable
private fun OrderDetail(order: OrderSummary, who: (String?) -> String, vm: OrdersViewModel, onMessage: (String) -> Unit, onMarkReceived: () -> Unit) {
    val context = LocalContext.current
    val load by vm.lines.collectAsState()
    val received = order.receivedAt != null
    HswDialog("${order.storeName}, ${order.vendorNo}, ${whenOf(order.createdAt)}", { vm.open(null) }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), itemVerticalAlignment = Alignment.CenterVertically) {
            StatusChip(order.status, received)
            Muted("Started by ${who(order.createdBy)}${order.navRef?.let { ", NAV order $it" } ?: ""}")
        }
        if (received) Muted("Received ${whenOf(order.receivedAt)} by ${who(order.receivedBy)}.")
        when (val l = load) {
            LinesLoad.Failed -> StateBlock("The lines did not load", error = true)
            LinesLoad.Loading -> LoadingBlock(96.dp)
            is LinesLoad.Ready -> if (l.lines.isEmpty()) StateBlock("No lines") else groupByVendor(l.lines).forEach { g ->
                Column(Modifier.padding(top = HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                    Text(g.vendor, style = MaterialTheme.typography.titleMedium)
                    Muted("${g.totals.lines} ${if (g.totals.lines == 1) "line" else "lines"}, ${g.totals.units} units, ${money(g.totals.cost)}")
                    g.lines.forEach { line ->
                        Rule()
                        Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                            Column(Modifier.weight(1f)) {
                                Text(line.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                                Text(line.description, style = MaterialTheme.typography.bodyMedium)
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text("× ${line.qty}", style = MaterialTheme.typography.titleMedium.tabular())
                                Text(money(lineCost(line.qty, line.unitCost)), style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                            }
                        }
                    }
                    HswButton("Copy ${g.vendor} for NAV", {
                        if (copyText(context, "NAV lines", navText(g))) onMessage("Copied ${g.lines.size} ${if (g.lines.size == 1) "line" else "lines"} for ${g.vendor}.")
                        else onMessage("Could not copy. Select the lines and copy them by hand.")
                    }, Modifier.fillMaxWidth(), primary = false)
                }
            }
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            if (order.status == OrderStatus.ORDERED && !received) HswButton("Mark received", onMarkReceived)
            HswButton("Close", { vm.open(null) }, primary = false)
        }
    }
}
