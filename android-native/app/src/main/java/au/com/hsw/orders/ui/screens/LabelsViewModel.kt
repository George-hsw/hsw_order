package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.domain.priceOn
import au.com.hsw.orders.domain.dayOf
import au.com.hsw.orders.data.Usage
import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.LabelJobInput
import au.com.hsw.orders.data.LabelsRepository
import au.com.hsw.orders.data.lenient
import au.com.hsw.orders.domain.LabelJob
import au.com.hsw.orders.domain.LabelSettings
import au.com.hsw.orders.domain.freshSheet
import au.com.hsw.orders.domain.LabelTemplate
import au.com.hsw.orders.domain.MAX_QTY
import au.com.hsw.orders.domain.PRICE
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.PrintOptions
import au.com.hsw.orders.domain.QueueItem
import au.com.hsw.orders.domain.SheetState
import au.com.hsw.orders.domain.Taken
import au.com.hsw.orders.domain.addToQueue
import au.com.hsw.orders.domain.buildLabelsPdf
import au.com.hsw.orders.domain.expand
import au.com.hsw.orders.domain.inCategory
import au.com.hsw.orders.domain.labelCount
import au.com.hsw.orders.domain.moveInQueue
import au.com.hsw.orders.domain.perSheet
import au.com.hsw.orders.domain.printedWhen
import au.com.hsw.orders.domain.problemOf
import au.com.hsw.orders.domain.regroup
import au.com.hsw.orders.domain.sheetState
import au.com.hsw.orders.domain.splitFull
import au.com.hsw.orders.domain.takeFromQueue
import au.com.hsw.orders.domain.templateOf
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject
import kotlin.math.min

/** A past print being changed. It is worked on here, apart from the store's queue, and printing saves the changes to it. */
data class LabelDraft(val job: LabelJob, val queue: List<QueueItem>, val settings: LabelSettings)

data class LabelsState(
    val storeId: String = "",
    val settings: LabelSettings = LabelSettings(),
    val draft: LabelDraft? = null,
    val jobs: Loaded<List<LabelJob>> = Loaded.Off,
    val waitingFailed: Boolean = false, // the latest read of the queue failed
    val live: Pair<String, List<QueueItem>>? = null, // the newest queue heard of, tagged with its store so another store's never shows
    val prefsFailed: Boolean = false, // the switch could not be read: Labels works as one list
    val sep: Pair<String, Boolean>? = null, // the store's switch, tagged with its store
    val sorting: Boolean = false, // looking at the items not yet given a type
    val pricing: Boolean = false, // looking at the price updates operations sent
    val picked: PriceItem? = null, // asked about on the card
    val note: String = "",
    val items: List<PriceItem> = emptyList(), // the price list, for the item finder and each line's price and barcode
    val itemsLoaded: Boolean = false,
)

/** What the screen shows, worked out from the state exactly as the web Labels screen does on each render. */
class LabelsView(s: LabelsState) {
    val shared: List<QueueItem>? = s.live?.takeIf { it.first == s.storeId }?.second
    val view: LabelSettings = s.draft?.settings ?: s.settings
    val known = s.sep?.first == s.storeId
    val separate = known && s.sep?.second == true
    val split = separate && s.draft == null
    val locked = split && s.settings.locked
    val asking = split && !s.settings.locked // each scan asks for its type
    val toSort = labelCount(inCategory(shared ?: emptyList(), ""))
    val priceUpdates = labelCount(inCategory(shared ?: emptyList(), PRICE)) // sent by operations; the button shows only while some wait
    val separated = labelCount(shared ?: emptyList()) - toSort - priceUpdates
    val onPrice = s.draft == null && s.pricing && priceUpdates > 0
    val onToSort = split && !locked && s.sorting && toSort > 0 && !onPrice
    val plain = onToSort || onPrice // a list to give types to, not to print from
    val base: String = if (!split || onToSort) "" else view.template // where a scan or search adds
    val category: String = if (onPrice) PRICE else base // the list on screen
    val t: LabelTemplate = templateOf(if (plain) "shelf" else view.template) // these lists show as plain price lines
    // A clearance line with no discount of its own takes this device's usual discount.
    val queue: List<QueueItem> = (s.draft?.queue ?: inCategory(shared ?: emptyList(), category)).map { if (t.clearance && it.discount.isEmpty()) it.copy(discount = view.defaultDiscount) else it }
    val per = perSheet(t)
    val total = labelCount(queue)
    val startAt = if (split) min(s.settings.startBy[t.id] ?: 1, per) else view.startAt // each type has its own sheet
    val sheet: SheetState = sheetState(total, per, startAt)
    val problems = queue.filter { problemOf(it, t).isNotEmpty() }
    val full = splitFull(queue, per, startAt)
    /** Still waiting for the queue (or the switch) to load. */
    val loading = s.draft == null && (shared == null || (!known && !s.prefsFailed))
    fun countIn(id: String) = if (split) labelCount(inCategory(shared ?: emptyList(), id)) else 0
}

/** An item staff type in themselves, for anything not on the system (the web's OwnItem). */
data class OwnItem(val code: String, val description: String, val price: Double, val qty: Int)

/** A print of the label sheets, to give to the share sheet. */
class LabelSheet(val bytes: ByteArray)

/** A print queue for price labels, shared by every device in the store and kept up to date live. Print when the sheet is full, or print what you have. */
@HiltViewModel
class LabelsViewModel @Inject constructor(private val repo: LabelsRepository, private val itemsRepo: au.com.hsw.orders.data.ItemsRepository, @ApplicationContext context: Context) : ViewModel() {
    private val prefs = context.getSharedPreferences("hsw", Context.MODE_PRIVATE)
    private val _state = MutableStateFlow(LabelsState(settings = loadSettings()))
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private val _sheets = MutableSharedFlow<LabelSheet>(extraBufferCapacity = 2)
    val sheets = _sheets.asSharedFlow()
    private val s get() = _state.value
    private val v get() = LabelsView(s)
    private var storeJobs = listOf<Job>()
    private var waitingJob: Job? = null
    private var jobsJob: Job? = null
    // EX-APL items no store ranges are not in the price list: found online by scan or code, and kept here for their price.
    private val lookedUp = HashMap<String, PriceItem>()

    private fun say(m: String) { _messages.tryEmit(m) }

    // ---------- This device's settings (the web's localStorage hsw-label-settings) ----------

    private fun loadSettings(): LabelSettings = freshSheet(runCatching { prefs.getString(SETTINGS_KEY, null)?.let { lenient.decodeFromString<LabelSettings>(it) } }.getOrNull() ?: LabelSettings())
    private fun setSettings(f: (LabelSettings) -> LabelSettings) {
        _state.update { it.copy(settings = f(it.settings)) }
        runCatching { prefs.edit().putString(SETTINGS_KEY, lenient.encodeToString(LabelSettings.serializer(), s.settings)).apply() }
    }

    /** Changes the print settings in use: the past print being edited, or this device's. */
    private fun patch(f: (LabelSettings) -> LabelSettings) {
        val d = s.draft
        if (d != null) _state.update { it.copy(draft = d.copy(settings = f(d.settings))) } else setSettings(f)
    }

    // ---------- Loading ----------

    fun start(storeId: String) {
        if (s.storeId.isNotEmpty() || storeId.isEmpty()) return
        _state.update { it.copy(storeId = storeId) }
        loadStore()
        viewModelScope.launch {
            // The price list with today's live LS offers added, so a label prints the shelf price (the RRP if offers cannot be read).
            try {
                val (l, offers) = coroutineScope { val list = async { repo.priceList() }; val o = async { itemsRepo.liveOffers() }; list.await() to o.await() }
                _state.update { it.copy(items = l.map { p -> offers[p.code]?.let { o -> p.copy(offers = o) } ?: p }, itemsLoaded = true) }
            }
            catch (e: Exception) { e.unlessCancelled(); say("Could not load the item list. Check your connection and try again.") }
        }
    }

    fun changeStore(id: String) {
        if (id == s.storeId) return
        _state.update { it.copy(storeId = id, draft = null, picked = null, note = "", sorting = false, pricing = false) }
        loadStore()
    }

    private fun loadStore() {
        val id = s.storeId
        storeJobs.forEach { it.cancel() }
        _state.update { it.copy(prefsFailed = false) }
        loadWaiting()
        loadJobs()
        storeJobs = listOf(
            viewModelScope.launch { repo.watchQueue(id).collect { q -> _state.update { it.copy(live = id to q) } } },
            viewModelScope.launch { repo.watchSeparate(id).collect { on -> _state.update { it.copy(sep = id to on) } } },
            viewModelScope.launch {
                // If the switch cannot be read, Labels works as one list.
                try { val on = repo.labelSeparate(id); if (s.storeId == id) _state.update { it.copy(sep = id to on) } }
                catch (e: Exception) { e.unlessCancelled(); if (s.storeId == id) _state.update { it.copy(prefsFailed = true) } }
            },
        )
    }

    /** Reads the store's queue again (the web's waiting.retry()). */
    fun loadWaiting() {
        val id = s.storeId
        waitingJob?.cancel()
        _state.update { it.copy(waitingFailed = false) }
        waitingJob = viewModelScope.launch {
            try { val q = repo.labelQueue(id); if (s.storeId == id) _state.update { it.copy(live = id to q) } }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); if (s.storeId == id) _state.update { it.copy(waitingFailed = true) } }
        }
    }

    fun loadJobs() {
        val id = s.storeId
        jobsJob?.cancel()
        _state.update { it.copy(jobs = Loaded.Loading) }
        jobsJob = viewModelScope.launch {
            val r = try { Loaded.Ready(repo.listLabelJobs(id)) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            if (s.storeId == id) _state.update { it.copy(jobs = r) }
        }
    }

    // ---------- The switch, types and settings ----------

    fun toggleSeparate(on: Boolean) {
        val id = s.storeId
        _state.update { it.copy(sep = id to on, sorting = false, note = "") }
        viewModelScope.launch {
            try { repo.setLabelSeparate(id, on) }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label switch", e); say("The switch was not saved. Check your connection and try again."); _state.update { it.copy(sep = id to !on) } }
        }
    }

    fun changeTemplate(id: String) {
        val split = v.split
        _state.update { it.copy(sorting = false, pricing = false) }
        patch { if (split) it.copy(template = id) else it.copy(template = id, startAt = 1) }
    }

    fun showToSort() { _state.update { it.copy(sorting = true, pricing = false) }; setLocked(false) }
    fun showPrice() = _state.update { it.copy(pricing = true, sorting = false) }
    fun setLocked(on: Boolean) { _state.update { it.copy(note = "") }; setSettings { it.copy(locked = on) } }
    fun setDefaultDiscount(d: String) = patch { it.copy(defaultDiscount = d) }
    fun setBarcode(on: Boolean) = patch { it.copy(barcode = on) }
    fun setTeal(on: Boolean) = patch { it.copy(teal = on) }

    /** The first position on the sheet: each label type's own when the store separates by type. */
    fun setStartAt(n: Int) {
        val vw = v
        if (vw.split) setSettings { it.copy(startBy = it.startBy + (vw.t.id to n)) } else patch { it.copy(startAt = n) }
    }

    /** What is typed in the first-position box, kept between 1 and the labels on a sheet. */
    fun typeStartAt(text: String) {
        val n = text.filter { it in '0'..'9' }.toDoubleOrNull()?.toLong()?.takeIf { it != 0L } ?: 1L
        setStartAt(n.coerceIn(1, v.per.toLong()).toInt())
    }

    fun stopEditing() = _state.update { it.copy(draft = null) }

    // ---------- Changing the queue ----------

    /** A change shows here at once, then is saved to the store's queue; if saving fails, what is really there is loaded again. */
    private fun change(next: (List<QueueItem>) -> List<QueueItem>, save: suspend () -> Unit) {
        val d = s.draft
        if (d != null) { _state.update { it.copy(draft = d.copy(queue = next(d.queue))) }; return }
        _state.update { st -> st.copy(live = st.live?.let { it.first to next(it.second) }) }
        viewModelScope.launch {
            try { save() } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); say("That change was not saved. Check your connection and try again."); loadWaiting() }
        }
    }

    fun setQty(code: String, typed: String) {
        val n = typed.filter { it in '0'..'9' }.toDoubleOrNull()?.let { min(MAX_QTY.toDouble(), it).toInt() } ?: 0
        setItem(code, qty = n, discount = null)
    }

    fun setDiscount(code: String, typed: String) = setItem(code, qty = null, discount = typed.trim().take(8))

    private fun setItem(code: String, qty: Int?, discount: String?) {
        val id = s.storeId; val category = v.category
        change({ q -> q.map { if (it.code == code && it.category == category) it.copy(qty = qty ?: it.qty, discount = discount ?: it.discount) else it } }) { repo.setQueuedLabel(id, code, qty, discount, category) }
    }

    private fun take(taken: List<Taken>) { val id = s.storeId; change({ takeFromQueue(it, taken) }) { repo.takeLabels(id, taken) } }

    fun remove(code: String) = take(listOf(Taken(code, MAX_QTY, v.category)))

    fun move(code: String, to: String) {
        val id = s.storeId; val from = v.category
        change({ moveInQueue(it, code, from, to) }) { repo.moveLabels(id, code, from, to) }
    }

    /** Price updates, in a store with one list: everything joins that list, where the type is chosen as usual. */
    fun addAllToList() {
        val id = s.storeId; val queue = v.queue
        change({ q -> queue.fold(q) { all, i -> moveInQueue(all, i.code, PRICE, "") } }) { for (i in queue) repo.moveLabels(id, i.code, PRICE, "") }
    }

    /**
     * Looks a scanned or typed value up online when it is not in the price list (an EX-APL item no store ranges). The item found is kept for
     * its price. Null when there is none; throws when it cannot be looked up.
     */
    suspend fun lookup(value: String): PriceItem? {
        val v = value.trim(); val digits = v.trimStart('0')
        val found = itemsRepo.find(s.storeId, v, everyItem = true).map { p -> PriceItem(p.item.code, p.item.description, p.item.price, p.item.status, p.item.barcode?.takeIf { b -> b.isNotEmpty() }, p.item.offers) }
        val it = found.firstOrNull { i -> i.code.uppercase() == v.uppercase() || (digits.isNotEmpty() && i.barcode?.trimStart('0') == digits) } ?: found.singleOrNull()
        if (it != null) lookedUp[it.code] = it
        return it
    }

    /**
     * Saves an item staff typed in themselves: a new one, or (with [line]) a change to one already waiting. Its number cannot be one the
     * system has: that item is found by search. Returns what went wrong, or null when it is saved.
     */
    suspend fun saveOwn(line: QueueItem?, o: OwnItem): String? {
        val vw = v; val id = s.storeId
        if (line?.code != o.code) {
            try {
                val known = PriceIndex(s.items).byCode.containsKey(o.code) || itemsRepo.find(id, o.code, everyItem = true).any { it.item.code.uppercase() == o.code }
                if (known) return "${o.code} is on the system. Find it in the search instead."
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); return "Could not check that item number. Check your connection and try again." }
            if (line != null && vw.queue.any { it.code == o.code }) return "${o.code} is already waiting in this list."
        }
        if (line != null) {
            val category = vw.category
            change({ q -> q.map { if (it.code == line.code && it.category == category) it.copy(code = o.code, description = o.description, price = o.price) else it } }) {
                repo.setQueuedLabel(id, line.code, null, null, category, newCode = o.code, description = o.description, price = o.price)
            }
        } else {
            val added = QueueItem(o.code, o.description, o.price, category = vw.base, custom = true)
            val d = s.draft
            if (d != null) _state.update { st -> st.copy(draft = d.copy(queue = addToQueue(d.queue, added, o.qty))) }
            else {
                try { repo.queueLabel(id, added.copy(qty = o.qty)); loadWaiting() }
                catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); return "Could not add it. Check your connection and try again." }
            }
        }
        return null
    }

    /** From the item finder: adds the labels to the list a scan or search adds to. Returns false to keep the item and quantity on screen. */
    suspend fun add(code: String, description: String, qty: Int): Boolean {
        val it = PriceIndex(s.items).byCode[code] ?: lookedUp[code]
        val line = QueueItem(code, description, it?.let { i -> priceOn(i.price, i.offers, dayOf()) }, it?.barcode, category = v.base)
        val d = s.draft
        if (d != null) { _state.update { st -> st.copy(draft = d.copy(queue = addToQueue(d.queue, line, qty))) }; return true }
        return try {
            repo.queueLabel(s.storeId, line.copy(qty = min(MAX_QTY, qty)))
            loadWaiting()
            true
        } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); say("Could not add it. Check your connection and try again."); false }
    }

    fun pick(it: PriceItem) = _state.update { st -> st.copy(picked = it, note = "") }
    fun skip() = _state.update { it.copy(picked = null) }
    fun clearPicked() { if (s.picked != null) _state.update { it.copy(picked = null) } }

    /** The card's answer. Locking keeps that type for the scans that follow. */
    suspend fun addPicked(qty: Int, to: String, lock: Boolean): Boolean {
        val picked = s.picked ?: return false
        val p = PriceIndex(s.items).byCode[picked.code] ?: picked // the list's copy carries the offers
        try { repo.queueLabel(s.storeId, QueueItem(p.code, p.description, priceOn(p.price, p.offers, dayOf()), p.barcode, qty, category = to)) }
        catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); return false }
        if (lock && to != "") { _state.update { it.copy(sorting = false) }; setSettings { it.copy(template = to, locked = true) } }
        _state.update { it.copy(note = "Added $qty to ${if (to == "") "Sort later" else templateOf(to).name}: ${p.description}", picked = null) }
        loadWaiting()
        return true
    }

    fun clearAll() {
        val vw = v
        take(vw.queue.map { Taken(it.code, it.qty, it.category) })
        if (!vw.plain) setStartAt(1)
    }

    // ---------- Printing and past prints ----------

    private fun sheet(labels: List<QueueItem>, t: LabelTemplate, o: PrintOptions) = viewModelScope.launch {
        _sheets.emit(LabelSheet(withContext(Dispatchers.Default) { buildLabelsPdf(labels, t, o).bytes() }))
    }

    /** Every print is kept so it can be seen, changed, printed again or deleted. Printing never waits on this: if it fails, the labels are already out. */
    private fun keepPrint(labels: List<QueueItem>, draft: LabelDraft?, view: LabelSettings, startAt: Int) {
        val id = s.storeId
        if (id.isEmpty()) return
        viewModelScope.launch {
            try {
                repo.saveLabelJob(LabelJobInput(draft?.job?.id, id, view.template, startAt, view.barcode, view.teal, regroup(labels), labels.size))
                loadJobs()
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label job", e); say("The labels are printing, but this print could not be saved to Past prints.") }
        }
    }

    fun editJob(j: LabelJob) = _state.update {
        it.copy(draft = LabelDraft(j, j.lines.map { l -> l.copy() }, LabelSettings(template = j.template, startAt = j.startAt, barcode = j.barcode, teal = j.teal, defaultDiscount = "")))
    }

    fun reprintJob(j: LabelJob) { sheet(expand(j.lines), templateOf(j.template), PrintOptions(j.startAt, j.barcode, j.teal)) }

    fun deleteJob(j: LabelJob) = viewModelScope.launch {
        try {
            repo.deleteLabelJob(j.id)
            if (s.draft?.job?.id == j.id) _state.update { it.copy(draft = null) }
            loadJobs()
            say("Past print deleted.")
        } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label job delete", e); say("Could not delete it. Try again.") }
    }

    private fun printNow(labels: List<QueueItem>, taken: List<Taken>) {
        val vw = v
        if (vw.problems.isNotEmpty()) return say("Fix ${if (vw.problems.size == 1) "the item" else "the items"} marked in the list first.")
        if (labels.isEmpty()) return
        val draft = s.draft
        sheet(labels, vw.t, PrintOptions(vw.startAt, vw.view.barcode, vw.view.teal))
        keepPrint(labels, draft, vw.view, vw.startAt)
        val end = (vw.startAt - 1 + labels.size) % vw.per
        val next = if (end == 0) 1 else end + 1
        if (draft != null) {
            // Anything of the past print not printed this time joins the store's queue.
            val left = takeFromQueue(vw.queue, taken).filter { it.qty > 0 }
            val id = s.storeId; val to = if (vw.separate) vw.t.id else ""
            _state.update { it.copy(draft = null) }
            setSettings { if (vw.separate) it.copy(startBy = it.startBy + (vw.t.id to next)) else it.copy(startAt = next) }
            viewModelScope.launch {
                try { coroutineScope { left.map { i -> async { repo.queueLabel(id, i.copy(discount = "", category = to)) } }.awaitAll() }; loadWaiting() }
                catch (e: Exception) { e.unlessCancelled(); Usage.trackError("label queue", e); say("The labels not printed could not be added to the queue.") }
            }
        } else {
            take(taken)
            setStartAt(next)
        }
        say(if (end == 0) "Sent to print. The sheet was full." else "Sent to print. Put the part-used sheet back in the printer: the next label goes in position ${end + 1}.")
    }

    /** Print everything in the list in view (after asking, in the screen, when the last sheet has spaces left). */
    fun printAll() { val vw = v; printNow(expand(vw.queue), vw.queue.map { Taken(it.code, it.qty, it.category) }) }

    fun printFull() { val p = v.full.print; printNow(p, regroup(p).map { Taken(it.code, it.qty, it.category) }) }

    fun whenPrinted(iso: String) = printedWhen(iso)

    private companion object { const val SETTINGS_KEY = "hsw-label-settings" }
}
