package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.AllocSave
import au.com.hsw.orders.data.ClosureDetail
import au.com.hsw.orders.data.ClosureLineRow
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.NeedRow
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.plain
import au.com.hsw.orders.domain.Alloc
import au.com.hsw.orders.domain.ClosingLine
import au.com.hsw.orders.domain.ShortNeed
import au.com.hsw.orders.domain.allocate
import au.com.hsw.orders.domain.localeCompare
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A draft's working state while it is planned (the web Planner's state). */
data class PlanState(
    val lines: List<ClosureLineRow>, // the list, which can be added to, changed or trimmed by hand while this is a draft
    val picked: Set<String>,
    val alloc: Alloc,
    val suggested: Alloc,
    val need: List<NeedRow> = emptyList(),
    val view: String = "store", // "store" or "item"
    val working: Boolean = false,
    val saving: String = "idle", // idle, saving, saved
    val sending: Boolean = false,
    val openItem: String? = null,
    val listBusy: Boolean = false,
    val listChanged: Boolean = false, // items changed since the suggestions were worked out
    val savedStores: List<String>, // the stores last saved with the suggestions
) {
    /** The stores have been chosen and suggestions made at least once. */
    val planned get() = savedStores.isNotEmpty()
    val closing get() = lines.map { ClosingLine(it.itemCode, it.qty) }
    val codes get() = lines.map { it.itemCode }
    val hasAny get() = alloc.isNotEmpty() && alloc.values.any { it.isNotEmpty() }
}

/** What Offer the left over shows: the stores chosen, and the split once it is worked out (store, item, quantity). */
data class ReofferState(val picked: Set<String>, val busy: Boolean = false, val plan: List<Triple<String, String, Int>>? = null)

data class DetailState(
    val detail: Loaded<ClosureDetail> = Loaded.Loading,
    val plan: PlanState? = null, // set while the closure is a draft
    val offer: ReofferState? = null, // set while Offer the left over is open
)

private fun key(store: String, code: String) = "$store|$code"
private fun copyAlloc(a: Alloc): LinkedHashMap<String, LinkedHashMap<String, Int>> = LinkedHashMap(a.mapValues { LinkedHashMap(it.value) })

/**
 * One closure or push (the web ClosureDashboard, Planner, ClosureSent and Reoffer). While it is a draft: choose the stores, see the
 * suggestion, adjust, send. Once sent: how each store answered, what is left, and offering the left over again.
 */
@HiltViewModel
class ClosureDetailViewModel @Inject constructor(private val repo: ClosuresRepository) : ViewModel() {
    private val _state = MutableStateFlow(DetailState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var id = ""
    private var stores: List<StoreRow> = emptyList()
    private var loadJob: Job? = null
    private var needJob: Job? = null
    private var timer: Job? = null
    private val dirty = LinkedHashSet<String>()

    fun start(closureId: String, all: List<StoreRow>) {
        if (id.isNotEmpty()) return
        id = closureId; stores = all
        load()
    }

    /** Loads the closure from scratch: a draft's planner starts again from what the database holds (the web remounts it). */
    fun load() {
        loadJob?.cancel(); needJob?.cancel(); timer?.cancel(); dirty.clear()
        _state.value = DetailState()
        loadJob = viewModelScope.launch {
            try {
                val d = repo.get(id)
                _state.value = DetailState(Loaded.Ready(d), if (d.closure.status == "draft") planFrom(d) else null)
                val plan = _state.value.plan
                if (plan != null && plan.planned) {
                    // The shortfalls shown beside each quantity, for a draft that was already planned.
                    needJob = viewModelScope.launch { runCatching { repo.need(plan.picked.toList(), plan.codes, id) }.onSuccess { n -> updatePlan { it.copy(need = n) } } }
                }
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.value = DetailState(Loaded.Failed) }
        }
    }

    /** A sent closure read again in place (Refresh, and after a request is taken back or the left over is offered). */
    fun refresh() = viewModelScope.launch {
        try { val d = repo.get(id); _state.update { it.copy(detail = Loaded.Ready(d)) } }
        catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("The transfer did not load. Try again.")) }
    }

    /** Every active store but the closing (or sending) one, by name: the stores that can take part. */
    fun candidates(closingStoreId: String?) = stores.filter { it.active && it.id != closingStoreId }.sortedWith { a, b -> localeCompare(a.name, b.name) }

    private fun planFrom(d: ClosureDetail): PlanState {
        val alloc = LinkedHashMap<String, LinkedHashMap<String, Int>>()
        val suggested = LinkedHashMap<String, LinkedHashMap<String, Int>>()
        for (r in d.alloc) {
            alloc.getOrPut(r.storeId) { LinkedHashMap() }[r.itemCode] = r.qty
            suggested.getOrPut(r.storeId) { LinkedHashMap() }[r.itemCode] = r.suggestedQty
        }
        val picked = if (d.participants.isNotEmpty()) LinkedHashSet(d.participants) else LinkedHashSet(candidates(d.closure.closingStoreId).map { it.id })
        return PlanState(d.lines, picked, alloc, suggested, savedStores = d.participants)
    }

    private inline fun updatePlan(f: (PlanState) -> PlanState) = _state.update { s -> s.plan?.let { s.copy(plan = f(it)) } ?: s }
    private fun plan() = _state.value.plan
    private fun closure() = _state.value.detail.data?.closure
    private fun isPush() = closure()?.kind == "push"

    fun pick(id: String, on: Boolean) = updatePlan { it.copy(picked = if (on) it.picked + id else it.picked - id) }
    fun pickAll() { val c = candidates(closure()?.closingStoreId).map { it.id }; updatePlan { it.copy(picked = LinkedHashSet(c)) } }
    fun pickNone() = updatePlan { it.copy(picked = emptySet()) }
    fun setView(v: String) = updatePlan { it.copy(view = v) }
    fun openItem(code: String?) = updatePlan { it.copy(openItem = code) }

    /** One store's quantity of one item, saved a moment after the last change. A closure never gives out more than the sheet holds; a push has no pool. */
    fun setQty(store: String, code: String, qty: Int) {
        val p = plan() ?: return
        val closingQty = p.lines.firstOrNull { it.itemCode == code }?.qty ?: 0
        val others = p.alloc.entries.sumOf { (s, m) -> if (s == store) 0 else m[code] ?: 0 }
        val next = if (isPush()) maxOf(0, qty) else maxOf(0, minOf(qty, closingQty - others))
        val a = copyAlloc(p.alloc)
        val m = a[store] ?: LinkedHashMap()
        if (next > 0) m[code] = next else m.remove(code)
        a[store] = m
        updatePlan { it.copy(alloc = a, saving = "idle") }
        dirty += key(store, code)
        timer?.cancel()
        timer = viewModelScope.launch { delay(600); flush() }
    }

    private fun rowsFor(keys: Collection<String>, p: PlanState) = keys.map { k ->
        val (store, code) = k.split('|', limit = 2)
        AllocSave(store, code, p.alloc[store]?.get(code) ?: 0, p.suggested[store]?.get(code) ?: 0)
    }

    /** Saves the quantities changed by hand. On a failure the planner shows what the database actually holds. */
    suspend fun flush() {
        timer?.cancel()
        val keys = dirty.toList()
        dirty.clear()
        val p = plan() ?: return
        if (keys.isEmpty()) return
        updatePlan { it.copy(saving = "saving") }
        try { repo.saveAlloc(id, rowsFor(keys, p)); updatePlan { it.copy(saving = "saved") } }
        catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not save that change.")); load() }
    }

    /** New quantities for every store: saved, with every earlier quantity that is no longer there saved as 0. */
    private suspend fun replace(stores2: List<String>, res: Alloc, need: List<NeedRow>) {
        val p = plan() ?: return
        val old = p.alloc.flatMap { (s, m) -> m.keys.map { key(s, it) } }
        updatePlan { it.copy(need = need, alloc = res, suggested = copyAlloc(res), listChanged = false) }
        val rows = LinkedHashMap<String, AllocSave>()
        for (k in old) { val (s, c) = k.split('|', limit = 2); rows[k] = AllocSave(s, c, 0, 0) }
        for ((s, m) in res) for ((c, q) in m) rows[key(s, c)] = AllocSave(s, c, q, q)
        repo.saveAlloc(id, rows.values.toList())
        updatePlan { it.copy(saving = "saved") }
    }

    /** A closure: work out who gets what from each store's need. */
    fun suggest() {
        val p = plan() ?: return
        if (p.picked.isEmpty()) { _messages.tryEmit("Choose at least one store."); return }
        updatePlan { it.copy(working = true) }
        viewModelScope.launch {
            try {
                val stores2 = p.picked.toList()
                repo.setStores(id, stores2)
                updatePlan { it.copy(savedStores = stores2) }
                val n = repo.need(stores2, p.codes, id)
                val res = allocate(p.closing, n.map { ShortNeed(it.storeId, it.itemCode, it.shortfall) }, stores2)
                replace(stores2, res.alloc, n)
                val lines = res.alloc.values.sumOf { it.size }
                _messages.emit("Suggested $lines lines for ${res.alloc.size} ${if (res.alloc.size == 1) "store" else "stores"}.")
            } catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not work out the suggestions. Try again.")) }
            finally { updatePlan { it.copy(working = false) } }
        }
    }

    /** A push: every chosen store is asked for the listed quantity of every item. Each store's quantity can then be changed. */
    fun fillSame() {
        val p = plan() ?: return
        if (p.picked.isEmpty()) { _messages.tryEmit("Choose at least one store."); return }
        if (p.lines.isEmpty()) { _messages.tryEmit("Add at least one item first."); return }
        updatePlan { it.copy(working = true) }
        viewModelScope.launch {
            try {
                val stores2 = p.picked.toList()
                repo.setStores(id, stores2)
                updatePlan { it.copy(savedStores = stores2) }
                val res = LinkedHashMap<String, Map<String, Int>>()
                for (s in stores2) res[s] = LinkedHashMap(p.lines.associate { it.itemCode to it.qty })
                val need = runCatching { repo.need(stores2, p.codes, id) }.getOrDefault(emptyList())
                replace(stores2, res, need)
                _messages.emit("${p.lines.size} ${if (p.lines.size == 1) "item" else "items"} for ${stores2.size} ${if (stores2.size == 1) "store" else "stores"}.")
            } catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not set the quantities. Try again.")) }
            finally { updatePlan { it.copy(working = false) } }
        }
    }

    /**
     * Before Send: saves what is waiting, then gives each store that gets anything with its units and value ("Parramatta: 12 units, $40.00"),
     * or null (with a message) when nothing has been given to any store.
     */
    suspend fun prepareSend(storeName: (String) -> String): List<String>? {
        flush()
        val p = plan() ?: return null
        val cost = p.lines.associate { it.itemCode to it.unitCost }
        val toStores = p.alloc.entries.filter { (_, m) -> m.values.any { it > 0 } }
        if (toStores.isEmpty()) { _messages.emit("Nothing has been given to any store yet."); return null }
        return toStores.map { (s, m) -> "${storeName(s)}: ${m.values.sum()} units, ${money(m.entries.sumOf { (c, q) -> q * (cost[c] ?: 0.0) })}" }
    }

    fun send(count: Int) {
        updatePlan { it.copy(sending = true) }
        viewModelScope.launch {
            try { repo.send(id); _messages.emit("Sent to $count ${if (count == 1) "store" else "stores"}."); load() }
            catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not send. Try again.")); updatePlan { it.copy(sending = false) } }
        }
    }

    /** Add, change or remove one item by hand. The database refuses a quantity below what is already shared out to stores. */
    suspend fun changeLine(code: String, qty: Int): Boolean {
        updatePlan { it.copy(listBusy = true) }
        return try {
            flush()
            repo.setLine(id, code, qty)
            val lines = repo.get(id).lines
            updatePlan { it.copy(lines = lines, listChanged = true) }
            true
        } catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not change the list.")); false }
        finally { updatePlan { it.copy(listBusy = false) } }
    }

    suspend fun addLine(code: String, qty: Int): Boolean {
        val have = plan()?.lines?.firstOrNull { it.itemCode == code }?.qty ?: 0
        val ok = changeLine(code, have + qty)
        if (ok) _messages.emit("Added $qty of $code.")
        return ok
    }

    fun deleteDraft(onBack: () -> Unit) = viewModelScope.launch {
        try { repo.deleteClosure(id); _messages.emit("Draft deleted."); onBack() }
        catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not delete it.")) }
    }

    // ----- once sent -----

    fun takeBack(requestId: String) = viewModelScope.launch {
        try { repo.cancelRequest(requestId); _messages.emit("Request taken back."); refresh() }
        catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not take it back.")) }
    }

    /** Opens Offer the left over: a store that has not been asked yet is offered first; one that declined is left out unless chosen. */
    fun openOffer() {
        val d = _state.value.detail.data ?: return
        val asked = d.requests.filter { it.status != "cancelled" }.map { it.toStoreId }.toSet()
        _state.update { it.copy(offer = ReofferState(LinkedHashSet(candidates(d.closure.closingStoreId).filter { s -> s.id !in asked }.map { s -> s.id }))) }
    }

    fun closeOffer() = _state.update { if (it.offer?.busy == true) it else it.copy(offer = null) }
    fun offerPick(storeId: String, on: Boolean) = _state.update { s -> s.offer?.let { o -> s.copy(offer = o.copy(plan = null, picked = if (on) o.picked + storeId else o.picked - storeId)) } ?: s }

    /** Works out a split of what is left over among the chosen stores, from what each needs. */
    fun workOffer(left: Map<String, Int>, codes: List<String>) {
        val o = _state.value.offer ?: return
        if (o.picked.isEmpty()) { _messages.tryEmit("Choose at least one store."); return }
        _state.update { it.copy(offer = o.copy(busy = true)) }
        viewModelScope.launch {
            var plan: List<Triple<String, String, Int>>? = o.plan
            try {
                val stores2 = o.picked.toList()
                val need = repo.need(stores2, codes, id)
                val res = allocate(codes.map { ClosingLine(it, left[it] ?: 0) }, need.map { ShortNeed(it.storeId, it.itemCode, it.shortfall) }, stores2)
                plan = res.alloc.flatMap { (s, m) -> m.filter { it.value > 0 }.map { (c, q) -> Triple(s, c, q) } }
                if (plan.isEmpty()) _messages.emit("None of the chosen stores falls short of what is left. Choose more stores.")
            } catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not work it out. Try again.")) }
            finally { _state.update { s -> s.offer?.let { s.copy(offer = it.copy(busy = false, plan = plan)) } ?: s } }
        }
    }

    fun sendOffer() {
        val o = _state.value.offer ?: return
        val plan = o.plan?.takeIf { it.isNotEmpty() } ?: return
        _state.update { it.copy(offer = o.copy(busy = true)) }
        viewModelScope.launch {
            try {
                repo.reoffer(id, plan)
                _messages.emit("Offered to ${plan.map { it.first }.distinct().size} stores.")
                _state.update { it.copy(offer = null) }
                refresh()
            } catch (e: Exception) {
                e.unlessCancelled()
                _messages.emit(e.plain("Could not send. Try again."))
                _state.update { s -> s.offer?.let { s.copy(offer = it.copy(busy = false)) } ?: s }
            }
        }
    }

    /** Quantities changed by hand in the last moment before leaving are still saved, as the web saves them when the planner goes away. */
    override fun onCleared() {
        val p = plan()
        if (dirty.isNotEmpty() && p != null) {
            val rows = rowsFor(dirty.toList(), p)
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch { runCatching { repo.saveAlloc(id, rows) } }
        }
        super.onCleared()
    }
}
