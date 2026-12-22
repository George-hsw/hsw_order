package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.theme.rememberListEntrance
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.PaymentResult
import au.com.hsw.orders.data.QuoteRepository
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.domain.QUOTE_PRICE_LIST
import au.com.hsw.orders.domain.paidOf
import au.com.hsw.orders.ui.openFile
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import au.com.hsw.orders.domain.ChipTone
import au.com.hsw.orders.domain.DOC_TYPES
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.ARCHIVED
import au.com.hsw.orders.domain.canArchive
import au.com.hsw.orders.domain.canUndoOrdered
import au.com.hsw.orders.domain.nextOf
import au.com.hsw.orders.domain.undoOrdered
import au.com.hsw.orders.domain.createdDay
import au.com.hsw.orders.domain.dateAU
import au.com.hsw.orders.domain.docFacts
import au.com.hsw.orders.domain.docWord
import au.com.hsw.orders.domain.filterDocs
import au.com.hsw.orders.domain.fulfilmentTone
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.parseDate
import au.com.hsw.orders.domain.storeNamesOf
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.FilterChips
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class DocumentsState(
    val docs: List<DocRow>? = null, val failed: String = "", val stepping: String? = null, val deleting: String? = null,
    /** Document id to its items' suppliers; loaded when Customer orders is chosen. null until then, and if they could not be read. */
    val suppliers: Map<String, List<String>>? = null,
    val making: String? = null, // the document whose PDF is being made
)

/** The saved documents (the web Documents.tsx): the latest 300, with their payments. */
@HiltViewModel
class DocumentsViewModel @Inject constructor(private val repo: QuoteRepository, private val itemsRepo: ItemsRepository) : ViewModel() {
    private val _state = MutableStateFlow(DocumentsState())
    val state: StateFlow<DocumentsState> = _state.asStateFlow()
    private val _messages = Channel<String>(Channel.UNLIMITED)
    val messages = _messages.receiveAsFlow()
    private val _pdfs = Channel<PdfFile>(Channel.UNLIMITED)
    val pdfs = _pdfs.receiveAsFlow()

    /** The saved document as a PDF, opened straight away without leaving the list. */
    fun openPdf(d: DocRow, storeIds: List<String>) {
        _state.update { it.copy(making = d.id) }
        viewModelScope.launch {
            try {
                val stores = repo.stores(storeIds)
                val offers = itemsRepo.liveOffers()
                val pdf = withContext(Dispatchers.Default) {
                    val items = QUOTE_PRICE_LIST.map { p -> offers[p.code]?.let { p.copy(offers = it) } ?: p }
                    savedDocPdf(d.payload, paidOf(d.payments), stores, items)
                }
                _pdfs.send(pdf)
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("document pdf", e); _messages.send("Could not make the PDF. Try again.") }
            finally { _state.update { it.copy(making = null) } }
        }
    }

    fun load() {
        _state.update { it.copy(failed = "") }
        viewModelScope.launch {
            try { val d = repo.documents(); _state.update { it.copy(docs = d) } }
            catch (e: Exception) { e.unlessCancelled(); val m = e.message ?: "Documents could not be loaded."; _state.update { it.copy(failed = m) }; _messages.send(m) }
        }
    }

    /** The suppliers of the customer orders in the list. Without them the list still works; the supplier search is not offered. */
    fun loadSuppliers(docs: List<DocRow>) {
        viewModelScope.launch {
            try { val m = repo.orderSuppliers(docs.filter { it.docType == DocType.ORDER }); _state.update { it.copy(suppliers = m) } }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("order suppliers", e); _state.update { it.copy(suppliers = null) } }
        }
    }

    /** A customer order moves on: ordered from the vendor, arrived in store, collected by the customer. An invoice can be marked ordered. */
    fun step(d: DocRow) {
        val next = nextOf(d) ?: return
        _state.update { it.copy(stepping = d.id) }
        viewModelScope.launch {
            try {
                repo.setFulfilment(d.id, next.first)
                Usage.track("customer_order_step", mapOf("to" to next.first.key), d.storeId)
                _messages.send("${d.docNumber}: ${next.first.label}.")
                load()
            } catch (e: Exception) { e.unlessCancelled(); _messages.send("Could not update ${d.docNumber}. Try again.") }
            _state.update { it.copy(stepping = null) }
        }
    }

    /** Marked ordered by mistake: put it back. */
    fun markNotOrdered(d: DocRow) {
        _state.update { it.copy(stepping = d.id) }
        viewModelScope.launch {
            try { repo.setFulfilment(d.id, undoOrdered(d.docType)); _messages.send("${d.docNumber}: no longer marked ordered."); load() }
            catch (e: Exception) { e.unlessCancelled(); _messages.send("Could not update ${d.docNumber}. Try again.") }
            _state.update { it.copy(stepping = null) }
        }
    }

    /** An unpaid invoice that is not wanted is archived, not deleted: it stays on record, is out of the list and reports, and can be restored. */
    fun archive(d: DocRow, on: Boolean) {
        _state.update { it.copy(stepping = d.id) }
        viewModelScope.launch {
            try {
                repo.setArchived(d.id, if (on) java.time.Instant.now().toString() else null)
                _messages.send("Invoice ${d.docNumber} ${if (on) "archived" else "restored"}.")
                load()
            } catch (e: Exception) {
                e.unlessCancelled()
                _messages.send(if (on) "Could not archive that invoice. Only an unpaid invoice can be archived." else "Could not restore that invoice.")
            }
            _state.update { it.copy(stepping = null) }
        }
    }

    /** Quotes only. A tax invoice is a tax record, so it is never deleted from here. */
    fun delete(d: DocRow) {
        _state.update { it.copy(deleting = d.id) }
        viewModelScope.launch {
            val ok = try { repo.delete(d.id) } catch (e: Exception) { e.unlessCancelled(); false }
            _state.update { it.copy(deleting = null) }
            if (!ok) { _messages.send("Could not delete that quote. You can only delete quotes you are allowed to see."); return@launch }
            _messages.send("Quote ${d.docNumber} deleted.")
            load()
        }
    }

    suspend fun record(id: String, kind: String, cents: Long, paidOn: String, reference: String): PaymentResult = repo.recordPayment(id, kind, cents, paidOn, reference)
}

/** The web chip colours (styles.css .chip.quote, .paid, .part_paid, .overdue). */
fun ChipTone.tone(): Tone = when (this) { ChipTone.Plain -> Tone.Plain; ChipTone.Warn -> Tone.Warn; ChipTone.Ok -> Tone.Ok; ChipTone.Bad -> Tone.Bad; ChipTone.Quote -> Tone.Promo }

@Composable
fun DocumentsScreen(access: Access, refreshKey: Int, onOpen: (DocRow) -> Unit, onMessage: (String) -> Unit, vm: DocumentsViewModel) {
    val isAdmin = access.multi
    val showBy = access.isAdmin || access.stores.isNotEmpty() // managers and the admin see who created each document
    LaunchedEffect(refreshKey) { vm.load() }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.pdfs.collect { if (!openFile(context, it.fileName, "application/pdf", it.bytes)) onMessage("The PDF could not be opened. Try again.") } }
    val s by vm.state.collectAsState()
    var filter by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("") }
    var storeFilter by remember { mutableStateOf("") }
    var paying by remember { mutableStateOf<DocRow?>(null) }
    var deleting by remember { mutableStateOf<DocRow?>(null) }
    var archiving by remember { mutableStateOf<DocRow?>(null) }
    val docs = s.docs
    var supplier by remember { mutableStateOf("") } // customer orders: only those with an item from this supplier
    val onOrders = type == DocType.ORDER
    LaunchedEffect(onOrders, docs) { if (onOrders && docs != null) vm.loadSuppliers(docs) }
    val bySupplier = if (onOrders && s.suppliers != null) supplier else ""
    val shown = remember(docs, filter, type, storeFilter, s.suppliers, bySupplier) { filterDocs(docs ?: emptyList(), filter, type, storeFilter, s.suppliers, bySupplier) }
    val storeNames = remember(docs) { storeNamesOf(docs ?: emptyList()) }

    DocumentsBody(access, s, filter, { filter = it }, type, { type = it }, storeFilter, { storeFilter = it }, shown, storeNames, onOpen, vm, onPay = { paying = it }, onDelete = { deleting = it }, onArchive = { archiving = it }, supplier = supplier, onSupplier = { supplier = it })

    deleting?.let { d ->
        val word = docWord(d.docType)
        ConfirmDialog(
            "Delete $word ${d.docNumber}?",
            "The $word for ${d.customerName}${if (d.docType == DocType.MEASURE) "" else " (${money(d.totalCents)})"} is removed for good. This cannot be undone.",
            "Delete $word", { vm.delete(d) }, { deleting = null }, danger = true,
        )
    }
    archiving?.let { d ->
        ConfirmDialog(
            "Archive invoice ${d.docNumber}?",
            "The invoice for ${d.customerName} (${money(d.totalCents)}) is hidden from the list and from reports. You can find it under Archived and restore it.",
            "Archive invoice", { vm.archive(d, true) }, { archiving = null }, danger = true,
        )
    }
    paying?.let { d ->
        PaymentDialog(
            PayDoc(d.id, d.docType, d.docNumber, d.customerName, d.totalCents, d.payments),
            { k, c, on, r -> vm.record(d.id, k, c, on, r) }, onMessage, { paying = null }, { paying = null; vm.load() },
        )
    }
}

/** The Documents list for a state: the search and filters, and a card per document. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun DocumentsBody(
    access: Access, s: DocumentsState, filter: String, onFilter: (String) -> Unit, type: String, onType: (String) -> Unit, storeFilter: String, onStore: (String) -> Unit,
    shown: List<DocRow>, storeNames: List<String>, onOpen: (DocRow) -> Unit, vm: DocumentsViewModel, onPay: (DocRow) -> Unit, onDelete: (DocRow) -> Unit,
    supplier: String = "", onSupplier: (String) -> Unit = {}, onArchive: (DocRow) -> Unit = {},
) {
    val onOrders = type == DocType.ORDER
    val suppliers = s.suppliers
    val isAdmin = access.multi
    val showBy = access.isAdmin || access.stores.isNotEmpty() // managers and the admin see who created each document
    val docs = s.docs
    val entrance = rememberListEntrance() // the cards rise in one after another when the list first fills
    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                docs?.let { all -> val live = all.count { it.archivedAt == null }; ScreenLead("$live saved ${if (live == 1) "document" else "documents"}") }
                HswField("Search documents", filter, onFilter, Modifier.fillMaxWidth(), placeholder = "Search documents…")
                if (onOrders && suppliers != null) HswField("Find customer orders by supplier", supplier, onSupplier, Modifier.fillMaxWidth(), placeholder = "Supplier…")
                if (isAdmin) Picker("Store", listOf("" to "All stores") + storeNames.map { it to it }, storeFilter, onStore, Modifier.fillMaxWidth())
                FilterChips(DOC_TYPES, type, onType)
            }
        }
        when {
            s.failed.isNotEmpty() -> item(key = "failed") { StateBlock("Documents could not be loaded", s.failed, error = true, onRetry = vm::load) }
            docs == null -> item(key = "loading") { LoadingBlock() }
            shown.isEmpty() -> item(key = "empty") {
                if (type == ARCHIVED) StateBlock("No archived invoices", "An unpaid invoice you archive is kept here, and can be restored.")
                else if (docs.isEmpty()) StateBlock("No documents yet", "Quotes and invoices you save appear here. Start one from the New tab.")
                else StateBlock("Nothing matches that search", if (onOrders && suppliers != null && supplier.trim().isNotEmpty()) "No customer order has an item from that supplier. Try another supplier number." else "Try a different number, customer or type.")
            }
            else -> animatedItems(shown, key = { it.id }, entrance = entrance) { d ->
                val f = docFacts(d)
                HswCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(d.docNumber, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium.tabular())
                        Text(createdDay(d.createdAt)?.let(::dateAU) ?: "", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                        ToneChip(f.chip, f.tone.tone())
                        if ((d.docType == DocType.ORDER || f.invoice) && d.fulfilment != null) ToneChip(d.fulfilment.label, fulfilmentTone(d.fulfilment).tone())
                    }
                    if (isAdmin) LedgerRow("Store", d.storeName ?: "")
                    LedgerRow("Customer", d.customerName)
                    if (onOrders) suppliers?.get(d.id)?.takeIf { it.isNotEmpty() }?.let { LedgerRow("Supplier", it.joinToString(", ")) }
                    if (showBy) LedgerRow("By", access.names[(d.createdBy ?: "").lowercase()] ?: d.createdBy ?: "–")
                    LedgerRow("Due", if (f.invoice && !d.dueDate.isNullOrEmpty()) parseDate(d.dueDate)?.let(::dateAU) ?: "–" else "–")
                    Rule()
                    StatGrid(listOf(
                        Stat("Total", money(d.totalCents)),
                        Stat(if (f.invoice) "Paid" else "Deposit", if (f.hasMoney) money(f.paid) else "–"),
                        Stat("Balance", if (f.hasMoney) money(f.balance) else "–"),
                    ), columns = 3)
                    FlowRow(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        HswButton(if (f.paid > 0 && d.docType != DocType.ORDER) "View" else "Edit", { onOpen(d) }, primary = false)
                        HswButton(if (s.making == d.id) "Opening…" else "Open PDF", { vm.openPdf(d, access.stores.map { it.id }) }, primary = false, enabled = s.making != d.id)
                        val next = nextOf(d)
                        if (next != null && d.archivedAt == null) HswButton(next.second, { vm.step(d) }, primary = false, enabled = s.stepping != d.id)
                        if (canUndoOrdered(d) && d.archivedAt == null) HswButton("Undo ordered", { vm.markNotOrdered(d) }, primary = false, enabled = s.stepping != d.id)
                        if (f.balance > 0 && d.status != "void" && (access.isAdmin || access.stores.any { it.id == d.storeId }))
                            HswButton(if (f.invoice) "Record payment" else "Record deposit", { onPay(d) }, primary = false)
                        if (canArchive(d)) DangerButton("Archive", { onArchive(d) }, enabled = s.stepping != d.id)
                        if (d.archivedAt != null) HswButton("Restore", { vm.archive(d, false) }, primary = false, enabled = s.stepping != d.id)
                        if (!f.invoice && f.paid == 0L) DangerButton(if (s.deleting == d.id) "Deleting…" else "Delete", { onDelete(d) }, enabled = s.deleting != d.id)
                    }
                }
            }
        }
    }

}
