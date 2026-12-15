package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.BlockedItem
import au.com.hsw.orders.data.ConflictException
import au.com.hsw.orders.data.HoldRow
import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.OrderRow
import au.com.hsw.orders.data.OrderStatus
import au.com.hsw.orders.data.OrderSummary
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.Persist
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.domain.COVER_WEEKS
import au.com.hsw.orders.domain.CustomerOrderNeed
import au.com.hsw.orders.domain.DEFAULT_COVER
import au.com.hsw.orders.domain.Fulfilment
import au.com.hsw.orders.domain.LineInput
import au.com.hsw.orders.domain.MIN_WEEKS
import au.com.hsw.orders.domain.MovCheck
import au.com.hsw.orders.domain.OrderNeed
import au.com.hsw.orders.domain.Rates
import au.com.hsw.orders.domain.SortBy
import au.com.hsw.orders.domain.StockInsight
import au.com.hsw.orders.domain.SuggestIn
import au.com.hsw.orders.domain.Suggestion
import au.com.hsw.orders.domain.Totals
import au.com.hsw.orders.domain.VendorOption
import au.com.hsw.orders.domain.Waiting
import au.com.hsw.orders.domain.coverFor
import au.com.hsw.orders.domain.coverStatus
import au.com.hsw.orders.domain.soldOver
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.holdQty
import au.com.hsw.orders.domain.isStale
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.loadedWeeksOf
import au.com.hsw.orders.domain.moqNote
import au.com.hsw.orders.domain.movCheck
import au.com.hsw.orders.domain.needsByItem
import au.com.hsw.orders.domain.noOrderReason
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.parseQty
import au.com.hsw.orders.domain.pushQty
import au.com.hsw.orders.domain.searchItems
import au.com.hsw.orders.domain.sortProducts
import au.com.hsw.orders.domain.stockBelow
import au.com.hsw.orders.domain.stockInsight
import au.com.hsw.orders.domain.suggestLine
import au.com.hsw.orders.domain.totals
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import javax.inject.Inject

/** Where another screen sends someone to order: a store, a vendor, an item to find, and optionally a filter. */
data class OrderJump(val storeId: String, val vendor: String, val item: String, val show: Show? = null)

enum class Show { All, Ordered, Not, Low, New, Promo }
enum class Pane { Suggested, Items, Hold }

sealed interface CatLoad {
    data object Loading : CatLoad
    data object Error : CatLoad
    data class Ready(val vendors: List<VendorOption>, val syncedAt: String?) : CatLoad
}

sealed interface OrderLoad {
    data object Loading : OrderLoad
    data object Error : OrderLoad
    data class Ready(val order: OrderRow?) : OrderLoad // null: nothing saved yet, so no order exists
}

sealed interface SalesLoad {
    data object Loading : SalesLoad
    data object Failed : SalesLoad
    data class Ready(val weeks: List<ItemWeek>) : SalesLoad
}

/** Someone else changed the line while it was open: their line, or null when they removed it. */
data class Conflict(val line: OrderLine?)

data class Sheet(val product: Product, val base: Int, val focusQty: Boolean, val conflict: Conflict? = null, val sales: SalesLoad = SalesLoad.Loading, val fromScan: Boolean = false)

data class PrefsState(val text: String = "", val reason: String = PREF_REASONS[0], val hits: List<Product> = emptyList(), val busy: String? = null)
val PREF_REASONS = listOf("Clearance", "Not sellable here", "Other")

data class OrderState(
    val storeId: String = "",
    val vendor: String = "", // "" = none chosen yet
    val cat: CatLoad = CatLoad.Loading,
    val drafts: List<OrderSummary> = emptyList(),
    val orderLoad: OrderLoad = OrderLoad.Loading,
    val lines: List<OrderLine> = emptyList(),
    val rangeList: List<Product> = emptyList(), // the chosen vendor's items at this store
    val blocked: List<BlockedItem>? = null, // items this store has chosen not to order
    val blockedFailed: Boolean = false, // the list did not load, so blocked items may still show
    val find: String = "",
    val show: Show = Show.All,
    val below: String = "", // show only items with less than this much in stock ("" = no limit)
    val sortBy: SortBy = SortBy.Code,
    val status: String = "", // show only items with this NAV status code ("" = any)
    val limit: Int = PAGE,
    val sheet: Sheet? = null,
    val copyOpen: Boolean = false,
    val pending: Int = 0,
    val rates: Rates? = null, // weekly sales per item at this store
    val savedCover: Int = DEFAULT_COVER, // weeks of stock this store aims to hold, as saved
    val vendorWeeks: Int? = null, // weeks head office set for this vendor: it wins over the store's own target
    val safetyZ: Double = 0.0,
    val needs: List<CustomerOrderNeed> = emptyList(), // customer orders still to order
    val filling: Boolean = false,
    val filled: List<Pair<String, Int>> = emptyList(), // what the last Add put in, so it can be undone
    val pane: Pane? = null, // null: choose by what there is to show
    val needList: List<OrderNeed>? = null, // what each vendor needs ordering, shown before a vendor is chosen
    val needFailed: Boolean = false,
    val holdRows: List<HoldRow> = emptyList(),
    val pushed: Map<String, Double> = emptyMap(), // item code -> units operations has asked this store to order
    val jumpItem: String? = null,
)

const val PAGE = 100 // rows shown at a time: a vendor can have hundreds of items
/** The status codes stores order by: the filter offers only these. */
val STATUS_CHOICES = listOf("TOS", "NEW", "ACTIVE")

enum class PrepSource { Push, Hold }
data class PrepLine(val code: String, val description: String, val qty: Double, val cost: Double, val brief: String, val hold: Boolean, val source: PrepSource?, val stock: Double, val sold: Double, val soldWeeks: Int, val onOrder: Double, val moq: Double)
data class HoldLine(val code: String, val description: String, val min: Double, val stock: Double, val onOrder: Double, val toOrder: Double)

/** Everything the screen works out from the state, the same as the web Order screen's memos. */
class OrderDerived(val s: OrderState, isAdmin: Boolean, storeNames: Map<String, String>) {
    val cat = s.cat as? CatLoad.Ready
    val ready = s.orderLoad is OrderLoad.Ready && s.vendor.isNotEmpty()
    val order: OrderRow? = if (s.vendor.isNotEmpty()) (s.orderLoad as? OrderLoad.Ready)?.order else null
    val synced = cat?.syncedAt
    val stale = isStale(synced)
    val vendors = cat?.vendors ?: emptyList()
    val draftOf = s.drafts.associateBy { it.vendorNo }
    val blockedCodes = (s.blocked ?: emptyList()).map { it.itemCode }.toSet()
    val lineOf = s.lines.associateBy { it.itemCode }

    fun noOrder(p: Product) = noOrderReason(s.vendor, p.item.status) // a status this vendor's items may not be ordered under
    // An item whose status cannot be ordered is not shown at all unless it is on this order. A blocked item is left out unless it is on
    // this order or was jumped to; the admin sees every item, blocked ones marked.
    val range: List<Product> = if (s.vendor.isEmpty()) emptyList() else s.rangeList.filter { p ->
        lineOf.containsKey(p.item.code) || (noOrder(p) == null && (p.item.code !in blockedCodes || isAdmin || s.jumpItem == p.item.code))
    }
    fun isTos(p: Product) = p.item.status.trim().uppercase() == "TOS"
    fun isNew(p: Product) = p.item.status.trim().uppercase() == "NEW"
    // Items that cannot be ordered (blocked, excluded, PO-blocked) are not flagged low: the same rule as the bell.
    fun orderable(p: Product) = !p.item.blocked && !p.item.excludeFromReplen && p.stock?.poBlocked != true && p.item.code !in blockedCodes && noOrder(p) == null

    val enough = s.rates != null && s.rates.weeks >= MIN_WEEKS
    val loadedWeeks = loadedWeeksOf(s.rates)
    val target = coverFor(s.vendorWeeks ?: s.savedCover, loadedWeeks) // the Hold choice in use
    val soldWeeks = minOf(target, loadedWeeks) // the Sold column follows the Hold choice, up to what is loaded
    val insightOf: Map<String, StockInsight> = if (!enough) emptyMap() else range.associate { p ->
        p.item.code to stockInsight(p.stock, s.rates!!.perWeek[p.item.code] ?: 0.0, target, p.stock?.moq ?: 1.0, (lineOf[p.item.code]?.qty ?: 0).toDouble())
    }
    fun isLow(p: Product) = orderable(p) && insightOf[p.item.code]?.low == true
    val waiting: Map<String, List<Waiting>> = needsByItem(s.needs, s.storeId)
    val vendorNeeds = s.needs.filter { n -> n.lines.any { l -> l.vendor == s.vendor || range.any { it.item.code == l.code } } }
    val lowCount = range.count(::isLow)
    val newCount = range.count(::isNew)
    val promoCount = range.count { !it.item.promotion.isNullOrEmpty() || it.stock?.costPromoUntil != null } // a supplier promotion, or a promotional cost

    // The suggested order: the rules in Suggest.kt over each orderable item's sales, stock, what is on order and what customers wait for.
    val suggestions: Map<String, Suggestion> = run {
        val r = s.rates
        if (!enough || r?.series == null || r.storeUnits == null) return@run emptyMap()
        val none = List(r.weeks) { 0.0 }
        range.filter(::orderable).associate { p ->
            val code = p.item.code
            code to suggestLine(SuggestIn(
                series = r.series[code] ?: none, storeUnits = r.storeUnits, inventory = p.stock?.inventory ?: 0.0, onOrder = p.stock?.qtyOnPo ?: 0.0,
                transferIn = p.stock?.transferIn ?: 0.0, inOrder = (lineOf[code]?.qty ?: 0).toDouble(), waiting = (waiting[code] ?: emptyList()).sumOf { it.qty }.toDouble(),
                moq = p.stock?.moq ?: 1.0, weeks = target, safetyZ = s.safetyZ,
            ))
        }
    }

    private val holdOf = s.holdRows.associate { it.itemCode to it.minQty }

    // The prepared order: every item the rules say to order that is not already in the order, the ones to decide last.
    val prepLines: List<PrepLine> = range.mapNotNull { p ->
        val code = p.item.code
        if (lineOf.containsKey(code) || !orderable(p)) return@mapNotNull null
        val sg = suggestions[code]
        val inventory = maxOf(0.0, p.stock?.inventory ?: 0.0)
        val coming = maxOf(0.0, p.stock?.qtyOnPo ?: 0.0) + maxOf(0.0, p.stock?.transferIn ?: 0.0) // on a purchase order or in a transfer
        val min = holdOf[code]
        val asked = s.pushed[code]
        val holdN = if (min != null && min != 0.0) holdQty(min, inventory + coming, p.stock?.moq ?: 1.0) else 0.0
        val pushN = if (asked != null && asked != 0.0) pushQty(asked, coming) else 0.0
        val sugN = sg?.qty ?: 0.0
        val qty = maxOf(sugN, holdN, pushN)
        if (qty <= 0) return@mapNotNull null
        val ops = holdN > sugN || pushN > sugN // operations, not sales, set this quantity
        val source = if (!ops) null else if (pushN >= holdN) PrepSource.Push else PrepSource.Hold
        val series = s.rates?.series?.get(code)
        val sold = sg?.sold ?: series?.takeLast(13)?.sum() ?: 0.0
        val sw = sg?.soldWeeks ?: minOf(s.rates?.weeks ?: 0, 13)
        val facts = "In stock ${jsNum(inventory)}, sold ${jsNum(sold)} in the last $sw ${if (sw == 1) "week" else "weeks"}, on order ${jsNum(coming)}"
        val brief = if (ops) "${if (source == PrepSource.Push) "Asked by operations" else "Always in stock, minimum ${jsNum(min ?: 0.0)}"}. $facts" else sg!!.brief
        PrepLine(code, p.item.description, qty, p.stock?.storeCost ?: 0.0, brief, !ops && sg?.hold == true, source, p.stock?.inventory ?: 0.0, sold, sw, sg?.onOrder ?: coming, p.stock?.moq ?: 1.0)
    }.sortedWith { x, y ->
        (if (x.hold) 1 else 0) - (if (y.hold) 1 else 0) ifZero { (if (y.source != null) 1 else 0) - (if (x.source != null) 1 else 0) } ifZero { (y.qty * y.cost).compareTo(x.qty * x.cost) }
    }

    // Every held item for this vendor, and whether it is covered, for the Hold tab.
    val holdLines: List<HoldLine> = range.mapNotNull { p ->
        val min = holdOf[p.item.code]
        if (min == null || min == 0.0 || noOrder(p) != null) return@mapNotNull null
        val inventory = maxOf(0.0, p.stock?.inventory ?: 0.0)
        val coming = maxOf(0.0, p.stock?.qtyOnPo ?: 0.0) + maxOf(0.0, p.stock?.transferIn ?: 0.0) + (lineOf[p.item.code]?.qty ?: 0)
        HoldLine(p.item.code, p.item.description, min, p.stock?.inventory ?: 0.0, coming, holdQty(min, inventory + coming, p.stock?.moq ?: 1.0))
    }
    val hasOps = prepLines.any { it.source != null } || holdLines.isNotEmpty()
    val showTabs = (enough || hasOps) && range.isNotEmpty()
    val activePane: Pane = if (!showTabs) Pane.Items else (if (s.pane == Pane.Hold && holdLines.isEmpty()) null else s.pane)
        ?: if (s.show != Show.All || s.find.isNotBlank()) Pane.Items else if (prepLines.isNotEmpty()) Pane.Suggested else Pane.Items
    val stillFilled = s.filled.filter { (code, qty) -> lineOf[code]?.qty == qty } // quantities changed since are the person's, and are left alone

    val statuses: List<Pair<String, Int>> = run {
        val n = HashMap<String, Int>()
        for (p in range) { val k = p.item.status.trim().uppercase(); if (k.isNotEmpty()) n[k] = (n[k] ?: 0) + 1 }
        STATUS_CHOICES.filter { n.containsKey(it) }.map { it to n.getValue(it) } // only the codes stores order by; the rest are hidden
    }

    val rows: List<Product> = run {
        val hit = if (s.find.isNotBlank()) searchItems(range.map { it.item }, s.find, 100000).map { it.code }.toSet() else null
        val shown = range.filter { p ->
            if (hit != null && p.item.code !in hit) return@filter false
            if (s.status.isNotEmpty() && p.item.status.trim().uppercase() != s.status) return@filter false
            val on = lineOf.containsKey(p.item.code)
            when (s.show) {
                Show.Low -> isLow(p)
                Show.New -> isNew(p)
                Show.Promo -> !p.item.promotion.isNullOrEmpty() || p.stock?.costPromoUntil != null
                Show.All -> true
                Show.Ordered -> on
                Show.Not -> !on
            }
        }
        sortProducts(stockBelow(shown, if (s.below.isBlank()) null else parseQty(s.below)), s.sortBy)
    }
    val filtered = s.find.isNotBlank() || s.show != Show.All || s.status.isNotEmpty() || s.below.isNotBlank()
    val orderedCount = range.count { lineOf.containsKey(it.item.code) }

    val totals: Totals = totals(s.lines)
    val mov: MovCheck? = if (totals.lines > 0) movCheck(s.vendor, totals.cost) else null // the minimum, once there is something on the order
    val moqShort = range.count { p -> lineOf[p.item.code]?.let { l -> moqNote(l.qty, p.stock?.moq ?: 1.0) != null } == true }
    val editedAfterCopy: Boolean = order?.copiedAt?.let { c -> s.lines.any { l -> after(l.updatedAt, c) } } == true
    val storeName = storeNames[s.storeId] ?: ""
    val holds = s.drafts.filter { it.lines > 0 && it.vendorNo != s.vendor }

    private infix fun Int.ifZero(next: () -> Int) = if (this != 0) this else next()
    private fun after(a: String, b: String): Boolean {
        val x = parseInstant(a); val y = parseInstant(b)
        return if (x != null && y != null) x.isAfter(y) else a > b
    }
}

@HiltViewModel
class OrderViewModel @Inject constructor(
    private val orders: OrdersRepository,
    private val context: OrderContextRepository,
    private val items: ItemsRepository,
    private val persist: Persist,
) : ViewModel() {
    private val _state = MutableStateFlow(OrderState())
    val state: StateFlow<OrderState> = _state.asStateFlow()
    private val _prefs = MutableStateFlow(PrefsState())
    val prefs: StateFlow<PrefsState> = _prefs.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    private var access: Access? = null
    private var onSaved: () -> Unit = {}
    private val email get() = access?.email.orEmpty()
    private val isAdmin get() = access?.isAdmin == true
    private val storeNames get() = access?.stores?.associate { it.id to it.name } ?: emptyMap()

    private var vendorsJob: Job? = null
    private var orderJob: Job? = null
    private var linesJob: Job? = null
    private var watchedOrder = ""
    private var storeJobs: List<Job> = emptyList()
    private var vendorCoverJob: Job? = null
    private var ratesJob: Job? = null
    private var needsJob: Job? = null
    private var blockedJob: Job? = null
    private var customersJob: Job? = null
    private var prefsJob: Job? = null

    fun derive(s: OrderState = _state.value) = OrderDerived(s, isAdmin, storeNames)
    private fun say(m: String) { _messages.tryEmit(m) }
    private val s get() = _state.value

    /** Called once with who is signed in and, when arriving from another screen, where to go. */
    fun start(a: Access, jump: OrderJump?, saved: () -> Unit, savedStore: String?) {
        onSaved = saved
        if (access != null) { access = a; return }
        access = a
        val stores = a.stores
        val jumped = jump != null && stores.any { it.id == jump.storeId }
        val storeId = if (jumped) jump!!.storeId else stores.firstOrNull { it.id == savedStore }?.id ?: stores.firstOrNull()?.id ?: ""
        _state.update {
            it.copy(storeId = storeId, vendor = if (jumped) jump!!.vendor else "", find = if (jumped) jump!!.item else "", show = jump?.show ?: Show.All, jumpItem = jump?.item)
        }
        viewModelScope.launch { val z = runCatching { context.safetyZ() }.getOrDefault(0.0); _state.update { it.copy(safetyZ = z) } }
        if (storeId.isNotEmpty()) storeChanged()
        vendorChanged()
    }

    // ---------- Loads (the web screen's effects) ----------

    private fun storeChanged() {
        val id = s.storeId
        _state.update { it.copy(rates = null, blocked = null, blockedFailed = false) } // another store has other sales and another list
        loadVendors()
        loadBlocked()
        loadCustomerOrders()
        storeJobs.forEach { it.cancel() }
        storeJobs = listOf(
            viewModelScope.launch {
                val w = runCatching { context.coverTarget(id) }.getOrDefault(DEFAULT_COVER)
                if (s.storeId == id) _state.update { it.copy(savedCover = w) }
            },
            // What operations asks of this store: holds, and items pushed for the store to order. Extras: if they fail, ordering still works.
            viewModelScope.launch { context.watchTransfers().collect { loadHoldsAndPushed(id) } },
            viewModelScope.launch { loadHoldsAndPushed(id) },
        )
    }

    private fun loadHoldsAndPushed(id: String) {
        viewModelScope.launch {
            val h = runCatching { context.holds(listOf(id)) }.onFailure { Usage.trackError("holds", it) }.getOrDefault(emptyList())
            if (s.storeId == id) _state.update { it.copy(holdRows = h) }
        }
        viewModelScope.launch {
            val p = runCatching { context.pushed(listOf(id)) }.onFailure { Usage.trackError("pushed items", it) }.getOrDefault(emptyMap())
            if (s.storeId == id) _state.update { it.copy(pushed = p) }
        }
    }

    private fun vendorChanged() {
        val v = s.vendor
        _state.update { it.copy(pane = null, status = "", limit = PAGE, vendorWeeks = null) }
        vendorCoverJob?.cancel()
        if (v.isNotEmpty()) vendorCoverJob = viewModelScope.launch {
            val w = runCatching { context.vendorCover(v) }.getOrNull()
            if (s.vendor == v) _state.update { it.copy(vendorWeeks = w) }
        }
        if (s.storeId.isEmpty()) return
        if (v.isNotEmpty()) { loadOrder(); loadRates() } else { stopLines(); loadNeeds() }
    }

    private fun memoKey() = "$email|${s.storeId}"

    /** The vendors (a few dozen rows, so the picker shows at once) and what is on hold. The last list shows at once, then refreshes. */
    fun loadVendors() {
        val id = s.storeId
        val key = memoKey()
        vendorsJob?.cancel()
        val memo = vendorMemo[key]
        _state.update { if (memo != null) it.copy(drafts = memo.drafts, cat = CatLoad.Ready(memo.vendors, memo.syncedAt)) else it.copy(cat = CatLoad.Loading) }
        vendorsJob = viewModelScope.launch {
            try {
                val v = async { orders.orderVendors(id) }
                val d = async { orders.drafts(id) }
                val list = v.await(); val drafts = d.await()
                vendorMemo[key] = VendorMemo(list.options, list.syncedAt, drafts)
                if (s.storeId == id) _state.update { it.copy(drafts = drafts, cat = CatLoad.Ready(list.options, list.syncedAt)) }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                if (s.storeId == id && memo == null) _state.update { it.copy(cat = CatLoad.Error) }
            }
        }
    }

    private fun refreshDrafts() {
        val id = s.storeId
        viewModelScope.launch { runCatching { orders.drafts(id) }.onSuccess { d -> if (s.storeId == id) _state.update { it.copy(drafts = d) } } } // a convenience
    }

    /** The chosen vendor's order if one was already started, and its items. Opening a vendor creates nothing. */
    fun loadOrder() {
        val id = s.storeId; val v = s.vendor
        if (id.isEmpty() || v.isEmpty()) return
        orderJob?.cancel()
        _state.update { it.copy(orderLoad = OrderLoad.Loading) }
        orderJob = viewModelScope.launch {
            try {
                val od = async { orders.findOrder(id, v) }
                val products = async { orders.range(id, v) }
                val found = od.await(); val list = products.await()
                if (s.storeId != id || s.vendor != v) return@launch
                _state.update { it.copy(lines = found?.lines ?: emptyList(), rangeList = list, orderLoad = OrderLoad.Ready(found?.order)) }
                watchLines(found?.order?.id)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                if (s.storeId == id && s.vendor == v) _state.update { it.copy(orderLoad = OrderLoad.Error) }
            }
        }
    }

    /** Live lines from every device, while an order is open. */
    private fun watchLines(orderId: String?) {
        if (orderId == watchedOrder && linesJob?.isActive == true) return
        stopLines()
        if (orderId.isNullOrEmpty()) return
        watchedOrder = orderId
        linesJob = viewModelScope.launch { orders.watchLines(orderId).collect { l -> if ((s.orderLoad as? OrderLoad.Ready)?.order?.id == orderId) _state.update { it.copy(lines = l) } } }
    }

    private fun stopLines() { linesJob?.cancel(); linesJob = null; watchedOrder = "" }

    /** The sales history is the heavy read, and only a chosen vendor's page uses it. If it fails, ordering still works. */
    private fun loadRates() {
        val id = s.storeId
        ratesJob?.cancel()
        ratesJob = viewModelScope.launch { runCatching { context.itemRates(id) }.onSuccess { r -> if (s.storeId == id) _state.update { it.copy(rates = r) } }.onFailure { Usage.trackError("item rates", it) } }
    }

    fun loadBlocked() {
        val id = s.storeId
        blockedJob?.cancel()
        blockedJob = viewModelScope.launch {
            try {
                val b = context.blockedItems(id)
                if (s.storeId == id) _state.update { it.copy(blocked = b, blockedFailed = false) }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("blocked items", e)
                if (s.storeId == id) _state.update { it.copy(blocked = it.blocked ?: emptyList(), blockedFailed = true) }
            }
        }
    }

    private fun loadCustomerOrders() {
        val id = s.storeId
        customersJob?.cancel()
        customersJob = viewModelScope.launch {
            val n = runCatching { context.customerOrders(listOf(id)) }.onFailure { Usage.trackError("customer orders", it) }.getOrDefault(emptyList())
            if (s.storeId == id) _state.update { it.copy(needs = n) }
        }
    }

    /** Which vendors need ordering at this store, for the list shown before one is chosen. The last list kept shows at once. */
    fun loadNeeds() {
        val id = s.storeId
        if (id.isEmpty() || s.vendor.isNotEmpty()) return
        val key = memoKey()
        val memo = needMemo[key]
        needsJob?.cancel()
        _state.update { it.copy(needFailed = false, needList = memo) }
        needsJob = viewModelScope.launch {
            if (memo == null) launch {
                persist.get("needs|$key", "v1", needSerializer)?.let { saved -> if (s.storeId == id) _state.update { it.copy(needList = it.needList ?: saved) } }
            }
            try {
                val n = orders.orderNeeds(listOf(id))
                needMemo[key] = n
                persist.set("needs|$key", "v1", needSerializer, n)
                if (s.storeId == id) _state.update { it.copy(needList = n) }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("order needs", e)
                if (s.storeId == id) _state.update { it.copy(needFailed = true, needList = it.needList ?: memo) }
            }
        }
    }

    fun retryVendors() { loadVendors(); if (s.vendor.isEmpty()) loadNeeds() }

    // ---------- Choosing ----------

    fun changeStore(id: String) {
        if (id == s.storeId) return
        _state.update { it.copy(storeId = id, vendor = "") }
        stopLines()
        storeChanged()
        vendorChanged()
    }

    fun chooseVendor(v: String) {
        dropIfEmpty()
        _state.update { it.copy(filled = emptyList(), vendor = v, find = "", show = Show.All, below = "", sortBy = SortBy.Code) }
        if (v.isEmpty()) refreshDrafts()
        vendorChanged()
    }

    /** An order that never got a line is not kept: leaving it removes it quietly. */
    private fun dropIfEmpty() {
        val o = derive().order ?: return
        if (o.status == OrderStatus.OPEN && s.lines.isEmpty() && s.pending == 0) viewModelScope.launch { runCatching { orders.deleteOrder(o.id) }.onSuccess { onSaved() } }
    }

    fun setFind(v: String) = _state.update { it.copy(find = v, limit = PAGE) }
    fun setShow(v: Show) = _state.update { it.copy(show = v, limit = PAGE) }
    fun setBelow(v: String) = _state.update { it.copy(below = v, limit = PAGE) }
    fun setSort(v: SortBy) = _state.update { it.copy(sortBy = v, limit = PAGE) }
    fun setStatusFilter(v: String) = _state.update { it.copy(status = v, limit = PAGE) }
    fun clearFilters() = _state.update { it.copy(find = "", show = Show.All, status = "", below = "", sortBy = SortBy.Code, limit = PAGE) }
    fun showMore() = _state.update { it.copy(limit = it.limit + PAGE) }
    fun setPane(p: Pane) = _state.update { it.copy(pane = p) }
    fun setCopyOpen(open: Boolean) = _state.update { it.copy(copyOpen = open) }

    // ---------- Saving ----------

    /** Save one line. Returns true when it saved. */
    private suspend fun save(p: Product, qty: Int, base: Int): Boolean {
        val d = derive()
        if (!d.ready) return false
        val why = if (qty > 0) d.noOrder(p) else null // taking a line off (0) is always allowed
        if (why != null) { say("${p.item.code}: $why"); return false }
        val store = s.storeId; val vendor = s.vendor
        _state.update { it.copy(pending = it.pending + 1) }
        var made: OrderRow? = null
        try {
            // The first quantity is what starts the order.
            var target = d.order
            if (target == null) {
                val od = orders.openOrder(store, vendor)
                target = od.order; made = od.order
                _state.update { it.copy(orderLoad = OrderLoad.Ready(od.order)) }
                Usage.track("order_started", mapOf("vendor" to vendor), store)
                watchLines(od.order.id)
            }
            val next = orders.saveLine(target.id, LineInput(p.item, qty, p.stock?.storeCost ?: 0.0, vendor), base)
            _state.update { it.copy(lines = next) }
            onSaved()
            return true
        } catch (e: ConflictException) {
            val sheetOpen = s.sheet
            _state.update { st -> st.copy(sheet = st.sheet?.takeIf { it.product.item.code == p.item.code }?.copy(base = e.current?.revision ?: 0, conflict = Conflict(e.current)) ?: st.sheet) }
            if (sheetOpen == null) say("${access?.who(e.current?.updatedBy)?.ifEmpty { null } ?: "Someone"} changed ${p.item.description}. The new quantity is shown.")
            (d.order ?: made)?.let { o -> viewModelScope.launch { runCatching { orders.orderLines(o.id) }.onSuccess { l -> _state.update { it.copy(lines = l) } } } }
            return false
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            say("That did not save. Check your connection and try again.")
            return false
        } finally {
            _state.update { it.copy(pending = it.pending - 1) }
        }
    }

    /** A quantity typed in a row. Empty means not ordered. */
    fun setQty(p: Product, text: String) {
        val line = derive().lineOf[p.item.code]
        val q = if (text.trim().isEmpty()) 0 else parseQty(text)
        if (q == null) { say("Enter a whole number, like 6."); return }
        if (q == (line?.qty ?: 0)) return
        viewModelScope.launch { save(p, q, line?.revision ?: 0) }
    }

    /** Puts the suggested quantities into the order as ordinary lines: only items with no quantity yet. */
    fun fillSuggested(entries: List<Pair<String, Int>>) {
        val d = derive()
        val want = entries.toMap()
        val todo = d.range.filter { want.containsKey(it.item.code) && !d.lineOf.containsKey(it.item.code) }
        if (todo.isEmpty() || !d.ready || s.filling) return
        val store = s.storeId; val vendor = s.vendor
        _state.update { it.copy(filling = true) }
        viewModelScope.launch {
            val done = mutableListOf<Pair<String, Int>>()
            var od = d.order
            try {
                if (od == null) {
                    val o = orders.openOrder(store, vendor)
                    od = o.order
                    _state.update { it.copy(orderLoad = OrderLoad.Ready(o.order)) }
                    Usage.track("order_started", mapOf("vendor" to vendor), store)
                    watchLines(o.order.id)
                }
                var latest: List<OrderLine>? = null
                for (p in todo) {
                    val qty = want.getValue(p.item.code)
                    try { latest = orders.saveLine(od.id, LineInput(p.item, qty, p.stock?.storeCost ?: 0.0, vendor), 0); done.add(p.item.code to qty) } catch (e: ConflictException) { /* someone else got there first */ }
                }
                latest?.let { l -> _state.update { it.copy(lines = l) } }
                _state.update { it.copy(filled = done.toList(), pane = Pane.Items, show = Show.Ordered, limit = PAGE) }
                onSaved()
                Usage.track("suggested_fill", mapOf("lines" to done.size), store)
                say("Added ${done.size} ${if (done.size == 1) "line" else "lines"} to the order. Change any quantity in All items.")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("suggested fill", e)
                say("Could not add all of the lines. Check your connection and try again.")
                if (done.isNotEmpty()) _state.update { it.copy(filled = done.toList()) }
                od?.let { o -> runCatching { orders.orderLines(o.id) }.onSuccess { l -> _state.update { it.copy(lines = l) } } }
            } finally { _state.update { it.copy(filling = false) } }
        }
    }

    /** Takes out what the last fill put in, but not a quantity the person has changed since. */
    fun undoFilled() {
        val d = derive()
        val order = d.order ?: return
        if (d.stillFilled.isEmpty() || s.filling) return
        val vendor = s.vendor
        _state.update { it.copy(filling = true) }
        viewModelScope.launch {
            try {
                var latest: List<OrderLine>? = null
                for ((code, _) in d.stillFilled) {
                    val l = d.lineOf[code]; val p = d.range.firstOrNull { it.item.code == code }
                    if (l != null && p != null) latest = orders.saveLine(order.id, LineInput(p.item, 0, p.stock?.storeCost ?: 0.0, vendor), l.revision)
                }
                latest?.let { l -> _state.update { it.copy(lines = l) } }
                _state.update { it.copy(filled = emptyList()) }
                onSaved()
                say("Took out the suggested quantities.")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("suggested undo", e)
                say("Could not take them all out. Check your connection and try again.")
            } finally { _state.update { it.copy(filling = false) } }
        }
    }

    // ---------- The item sheet ----------

    fun openSheet(p: Product, focusQty: Boolean = false, fromScan: Boolean = false) {
        val base = derive().lineOf[p.item.code]?.revision ?: 0
        _state.update { it.copy(sheet = Sheet(p, base, focusQty, fromScan = fromScan), find = "", limit = PAGE) }
        val id = s.storeId
        viewModelScope.launch {
            val sales = try { SalesLoad.Ready(context.itemHistory(id, p.item.code)) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; Usage.trackError("load", e); SalesLoad.Failed }
            _state.update { st -> st.copy(sheet = st.sheet?.takeIf { it.product.item.code == p.item.code }?.copy(sales = sales) ?: st.sheet) }
        }
    }

    fun closeSheet() = _state.update { it.copy(sheet = null) }

    /** Saves the sheet's quantity, then says so. done(true) when it saved. */
    fun sheetDone(qty: Int, done: (saved: Boolean) -> Unit) {
        val sh = s.sheet ?: return
        viewModelScope.launch {
            val ok = save(sh.product, qty, sh.base)
            if (ok) {
                _state.update { it.copy(sheet = null) }
                say(if (qty > 0) "Saved $qty × ${sh.product.item.description}." else "Removed ${sh.product.item.description}.")
            }
            done(ok)
        }
    }

    /** From Details: the manager blocks the item at this store, as in Store preferences. A line on the order comes off first. */
    fun sheetBlock() {
        val sh = s.sheet ?: return
        val p = sh.product
        val name = p.item.description.ifEmpty { p.item.code }
        val id = s.storeId
        val d = derive()
        viewModelScope.launch {
            if (d.lineOf.containsKey(p.item.code) && !save(p, 0, sh.base)) return@launch
            try {
                context.setBlocked(id, p.item.code, true, "Other")
                loadBlocked(); loadNeeds(); onSaved()
                _state.update { it.copy(sheet = null) }
                say("$name will no longer be ordered at ${d.storeName}.")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("blocked items", e)
                say("Could not block $name. Only the store’s manager can change this list.")
            }
        }
    }

    fun sheetRemove(done: (saved: Boolean) -> Unit) {
        val sh = s.sheet ?: return
        viewModelScope.launch {
            val ok = save(sh.product, 0, sh.base)
            if (ok) { _state.update { it.copy(sheet = null) }; if (sh.fromScan) say("Removed ${sh.product.item.description}.") } // the web scanner says so over the camera
            done(ok)
        }
    }

    // ---------- Scanning and finding ----------

    /** A scanned code: opens the item with the cursor in the quantity, or says it is not in this vendor's range. Returns true on a hit. */
    fun handleScan(value: String): Boolean {
        if (s.sheet != null || derive().cat == null) return false // one item at a time
        val range = derive().range
        val it = findByScan(range.map { r -> r.item }, value)
        val p = it?.let { i -> range.firstOrNull { r -> r.item.code == i.code } }
        if (p == null) { say("$value is not in the ${s.vendor} range"); return false }
        openSheet(p, focusQty = true, fromScan = true)
        return true
    }

    fun onFinderEnter() {
        val d = derive()
        if (d.cat == null) return
        val it = findByScan(d.range.map { r -> r.item }, s.find)
        it?.let { i -> d.range.firstOrNull { r -> r.item.code == i.code } }?.let { p -> openSheet(p) }
    }

    // ---------- Status, delete, hold ----------

    fun changeStatus(status: String, navRef: String? = null) {
        val order = derive().order ?: return
        val vendor = s.vendor
        viewModelScope.launch {
            try {
                val o = orders.setStatus(order.id, status, navRef)
                if (status == OrderStatus.ORDERED) {
                    _state.update { it.copy(copyOpen = false) }
                    say("$vendor order ${o.navRef ?: ""} marked as ordered.")
                    chooseVendor("")
                } else _state.update { it.copy(orderLoad = OrderLoad.Ready(o)) }
                Usage.track(if (status == OrderStatus.COPIED) "order_copied" else "order_ordered", mapOf("vendor" to vendor), order.storeId)
                onSaved()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("order", e)
                say("Could not update the order. Try again.")
            }
        }
    }

    fun deleteCurrent() {
        val order = derive().order ?: return
        val vendor = s.vendor
        viewModelScope.launch {
            try {
                orders.deleteOrder(order.id)
                Usage.track("order_deleted", mapOf("vendor" to vendor), order.storeId)
                _state.update { it.copy(copyOpen = false) }
                say("$vendor order deleted.")
                chooseVendor("")
                onSaved()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("order", e)
                say("Could not delete the order. Try again.")
            }
        }
    }

    fun holdAndNext() {
        if (s.lines.isNotEmpty()) say("${s.vendor} order saved and on hold. Choose the next vendor.")
        chooseVendor("")
    }

    fun changeTarget(w: Int) {
        val id = s.storeId
        val name = derive().storeName
        _state.update { it.copy(savedCover = w) }
        viewModelScope.launch {
            try {
                context.setCoverTarget(id, w, email)
                say("$name now aims to hold $w ${if (w == 1) "week" else "weeks"} of stock.")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("cover target", e)
                say("That did not save. The target applies on this screen only until it does.")
            }
        }
    }

    fun markOrdered(n: CustomerOrderNeed) {
        viewModelScope.launch {
            try {
                context.setFulfilment(n.id, Fulfilment.Ordered)
                Usage.track("customer_order_step", mapOf("to" to "ordered"), s.storeId)
                say("${n.docNumber} for ${n.customerName} marked as ordered.")
                loadCustomerOrders()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("customer order", e)
                say("Could not update the customer order. Try again.")
            }
        }
    }

    // ---------- Store preferences: items this store will not order ----------

    /** Matches come up as the manager types, the same as Price check. */
    fun prefsText(v: String) {
        _prefs.update { it.copy(text = v) }
        prefsJob?.cancel()
        val t = v.trim()
        if (t.length < 2) { _prefs.update { it.copy(hits = emptyList()) }; return }
        val id = s.storeId
        prefsJob = viewModelScope.launch {
            delay(220)
            runCatching { items.find(id, t) }.onFailure { Usage.trackError("blocked search", it) }.onSuccess { r ->
                if (_prefs.value.text.trim() == t) _prefs.update { p -> p.copy(hits = r.filter { noOrderReason(it.stock?.vendorNo ?: it.item.vendorNo, it.item.status) == null }) }
            }
        }
    }

    fun prefsReason(r: String) = _prefs.update { it.copy(reason = r) }

    fun setBlocked(code: String, name: String, on: Boolean) {
        val id = s.storeId
        val storeName = derive().storeName
        _prefs.update { it.copy(busy = code) }
        viewModelScope.launch {
            try {
                context.setBlocked(id, code, on, if (on) _prefs.value.reason else "")
                loadBlocked(); loadNeeds(); onSaved()
                say(if (on) "$name will no longer be ordered at $storeName." else "$name can be ordered again at $storeName.")
                if (on) { prefsJob?.cancel(); _prefs.update { it.copy(text = "", hits = emptyList()) } }
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                Usage.trackError("blocked items", e)
                say("Could not ${if (on) "block" else "unblock"} $name. Only the store’s manager can change this list.")
            } finally { _prefs.update { it.copy(busy = null) } }
        }
    }

    private data class VendorMemo(val vendors: List<VendorOption>, val syncedAt: String?, val drafts: List<OrderSummary>)

    private companion object {
        // The last vendor list and needs-ordering list for each person and store: opening Order again shows them at once, then refreshes them.
        val vendorMemo = java.util.concurrent.ConcurrentHashMap<String, VendorMemo>()
        val needMemo = java.util.concurrent.ConcurrentHashMap<String, List<OrderNeed>>()
        val needSerializer = ListSerializer(OrderNeed.serializer())
    }
}

/** The cover chip for a row, as the web table works it out. */
fun coverOf(d: OrderDerived, p: Product) = if (!d.enough) null else coverStatus(
    p.stock?.inventory, p.stock?.qtyOnPo, soldOver(d.s.rates?.series?.get(p.item.code), COVER_WEEKS),
)
