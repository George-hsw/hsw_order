package au.com.hsw.orders.ui.screens

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.DraftEvent
import au.com.hsw.orders.data.StaffHeader
import au.com.hsw.orders.domain.draftOwner
import au.com.hsw.orders.data.PaymentResult
import au.com.hsw.orders.data.QuoteError
import au.com.hsw.orders.data.QuoteLocal
import au.com.hsw.orders.data.QuoteRepository
import au.com.hsw.orders.data.StoreDetails
import au.com.hsw.orders.data.documentRow
import au.com.hsw.orders.domain.AddressSuggestion
import au.com.hsw.orders.domain.Computed
import au.com.hsw.orders.domain.DEFAULT_SETTINGS
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.MAX_LINES
import au.com.hsw.orders.domain.MAX_PHOTOS
import au.com.hsw.orders.domain.Measurement
import au.com.hsw.orders.domain.PaymentRow
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.QUOTE_LOGO
import au.com.hsw.orders.domain.QuoteInput
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.domain.QuoteSettings
import au.com.hsw.orders.domain.QuoteStore
import au.com.hsw.orders.domain.StoreContact
import au.com.hsw.orders.domain.addressQuery
import au.com.hsw.orders.domain.buildQuotePdf
import au.com.hsw.orders.domain.compute
import au.com.hsw.orders.domain.emailBody
import au.com.hsw.orders.domain.emailSubject
import au.com.hsw.orders.domain.emptyQuote
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.jsNumber
import au.com.hsw.orders.domain.mergeQuotes
import au.com.hsw.orders.domain.noPhotos
import au.com.hsw.orders.domain.normalise
import au.com.hsw.orders.domain.paidOf
import au.com.hsw.orders.domain.parseDate
import au.com.hsw.orders.domain.suggestionsFrom
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.util.Base64
import javax.inject.Inject

/** A PDF ready to hand on: its file name and bytes. */
class PdfFile(val fileName: String, val bytes: ByteArray)

/** The printed details of the store a document is for. */
fun settingsFor(row: StoreDetails?): QuoteSettings = DEFAULT_SETTINGS.copy(
    legalName = row?.legalName ?: "", abn = row?.abn ?: "", bankName = row?.bankName ?: "", bsb = row?.bsb ?: "", account = row?.account ?: "",
)
fun quoteStoresOf(rows: List<StoreDetails>) = rows.map { QuoteStore(it.name, it.address, it.suburb, it.phone, it.code, it.email ?: "") }

/** The PDF of a saved document, the same one its Download PDF makes when it is opened in the form (the web's savedDocPdf). */
fun savedDocPdf(payload: QuoteInput?, paidCents: Long, stores: List<StoreDetails>, items: List<PriceItem>): PdfFile {
    val saved = normalise(payload)
    val q = if (paidCents > 0) saved.copy(paid = au.com.hsw.orders.domain.jsNum(paidCents / 100.0)) else saved
    val settings = settingsFor(stores.firstOrNull { it.name == q.storeName })
    val c = compute(q, PriceIndex(items).byCode, quoteStoresOf(stores), settings, items.size)
    return PdfFile("${c.fileName.ifEmpty { "quote" }}.pdf", buildQuotePdf(q, c, settings, QUOTE_LOGO).bytes())
}

/** What the Builder asks its screen to do with a PDF. */
sealed interface PdfOut {
    data class Download(val pdf: PdfFile) : PdfOut
    data class Preview(val pdf: PdfFile) : PdfOut
}

data class BuilderState(
    val started: Boolean = false,
    val quote: QuoteInput = emptyQuote(),
    val docId: String? = null,
    val savedType: String? = null,
    val payments: List<PaymentRow> = emptyList(),
    val stores: List<StoreDetails> = emptyList(),
    val items: List<PriceItem>? = null,
    val busy: Boolean = false,
    val scanMsg: String = "",
    val emailOpen: Boolean = false,
    val paying: Boolean = false,
    val downloadedStamp: QuoteInput? = null, // the form last downloaded, so the email dialog need not download it again
)

/**
 * The new quote, invoice, customer order or measurement record (the web app's Builder.tsx), with its rules kept exactly: the number from
 * next_doc_number as soon as a store is set, the draft kept on this phone and shared live with the person's other devices, saving,
 * converting a quote to an invoice (its deposit moves across), payments, the PDF and the email.
 */
@HiltViewModel
class BuilderViewModel @Inject constructor(
    private val repo: QuoteRepository,
    private val local: QuoteLocal,
    private val itemsRepo: au.com.hsw.orders.data.ItemsRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(BuilderState())
    val state: StateFlow<BuilderState> = _state.asStateFlow()
    private val _messages = Channel<String>(Channel.UNLIMITED)
    val messages = _messages.receiveAsFlow()
    private val _pdfs = Channel<PdfOut>(Channel.UNLIMITED)
    val pdfs = _pdfs.receiveAsFlow()

    private var email = ""
    private var owner = "" // whose draft the phone keeps: the person's, or the unlocked staff member's on a store device
    private var storeDevice = false
    private var multi = false
    private var openDoc: DocRow? = null
    private var onSaved: () -> Unit = {}
    private var docIdRef: String? = null
    private var numberRef = "" // the number the system assigned
    private var convertFrom: String? = null // the quote being turned into this invoice
    private var numberStore: String? = null
    private var numberKey: Any? = null
    private var index = PriceIndex(emptyList())

    private fun say(m: String) { _messages.trySend(m) }
    private val s get() = _state.value

    fun start(access: Access, doc: DocRow?, seed: List<QuoteLine>?, saved: () -> Unit) {
        if (s.started) return
        email = access.email; multi = access.multi; openDoc = doc; onSaved = saved
        // On a store device the phone's copy is the unlocked staff member's own, and there is no live draft (see startSync).
        owner = draftOwner(access.email, StaffHeader.unlocked?.staffId); storeDevice = access.isStoreAccount
        docIdRef = doc?.id
        val kept = local.read(owner)?.first
        lastLocal = kept ?: emptyQuote()
        val q = when {
            doc != null -> normalise(doc.payload)
            !seed.isNullOrEmpty() -> normalise(QuoteInput(lines = seed))
            else -> kept ?: emptyQuote()
        }
        _state.value = BuilderState(started = true, quote = q, docId = doc?.id, savedType = doc?.docType, payments = doc?.payments ?: emptyList())
        viewModelScope.launch {
            try {
                val stores = repo.stores(access.stores.map { it.id })
                _state.update { it.copy(stores = stores) }
                storeLogin()
                number() // the store is known now
            } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "Could not load the stores.") }
        }
        viewModelScope.launch {
            try {
                // The bundled price list, with today's live LS offers added (none if they cannot be read: then the RRP prices it).
                val offers = itemsRepo.liveOffers()
                val items = withContext(Dispatchers.IO) { au.com.hsw.orders.domain.QUOTE_PRICE_LIST }.map { p -> offers[p.code]?.let { p.copy(offers = it) } ?: p }
                index = withContext(Dispatchers.Default) { PriceIndex(items) } // a few thousand items: off the main thread
                _state.update { it.copy(items = items) }
            } catch (e: Exception) { e.unlessCancelled(); say("Could not load the price list. ${e.message ?: e}") }
        }
        afterChange()
    }

    // ---------- What the screen shows ----------

    val selRow get() = s.stores.firstOrNull { it.name == s.quote.storeName }
    fun settings(row: StoreDetails? = selRow): QuoteSettings = settingsFor(row)
    private fun quoteStores() = quoteStoresOf(s.stores)

    /** The deposit or payments recorded in the database, which feed the printed Paid / Balance due lines. */
    fun paidCents(st: BuilderState = s): Long =
        if (st.savedType == st.quote.docType || (st.savedType != null && st.savedType != DocType.INVOICE && st.quote.docType == DocType.INVOICE)) paidOf(st.payments) else 0L
    /** Money is recorded on the document as it is saved. */
    fun hasPayments(st: BuilderState = s) = st.payments.isNotEmpty() && st.quote.docType == st.savedType
    /** Frozen by its money. A customer order is never frozen: after a deposit, or even paid in full, it can still change and be ticked Ordered and Arrived. */
    fun locked(st: BuilderState = s) = hasPayments(st) && st.savedType != DocType.ORDER
    private fun effective(st: BuilderState = s): QuoteInput { val p = paidCents(st); return if (p > 0) st.quote.copy(paid = au.com.hsw.orders.domain.jsNum(p / 100.0)) else st.quote }
    fun computed(st: BuilderState = s): Computed = compute(effective(st), index.byCode, quoteStores(), settings(st.stores.firstOrNull { it.name == st.quote.storeName }), st.items?.size ?: 0)

    /** The quote with its assigned number (a new one gets its number as soon as it opens). */
    private fun finalCompute(placeholder: String = ""): Pair<QuoteInput, Computed> {
        val e = effective()
        val q = if (e.number.trim().isNotEmpty()) e else e.copy(number = numberRef.ifEmpty { placeholder })
        return q to compute(q, index.byCode, quoteStores(), settings(), s.items?.size ?: 0)
    }

    /** The default valid-until or due date: the document date plus the store's days. */
    fun addIso(n: Int): String = ((parseDate(s.quote.date) ?: LocalDate.now()).plusDays(n.toLong())).toString()

    fun subject(): String { val c = computed(); return emailSubject(s.quote, c, selRow?.let { StoreContact(it.name, it.phone, it.email) }) }
    fun body(): String { val c = computed(); return emailBody(s.quote, c, selRow?.let { StoreContact(it.name, it.phone, it.email) }) }

    // ---------- Changes ----------

    fun edit(f: (QuoteInput) -> QuoteInput) { if (locked()) return; setQuote(f(s.quote)) }
    private fun setQuote(q: QuoteInput) { if (q == s.quote) return; _state.update { it.copy(quote = q) }; afterChange() }

    fun setLine(i: Int, f: (QuoteLine) -> QuoteLine) = edit { q -> q.copy(lines = q.lines.mapIndexed { n, l -> if (n == i) f(l) else l }) }
    fun clearLine(i: Int) = setLine(i) { QuoteLine() }
    fun setMeasure(i: Int, f: (Measurement) -> Measurement) = edit { q -> q.copy(measurements = q.measurements.mapIndexed { n, m -> if (n == i) f(m) else m }) }
    fun addMeasure() = edit { it.copy(measurements = it.measurements + Measurement()) }
    fun removeMeasure(i: Int) = edit { q -> q.copy(measurements = q.measurements.filterIndexed { n, _ -> n != i }) }
    fun removePhoto(i: Int) = edit { q -> q.copy(photos = q.photos.filterIndexed { n, _ -> n != i }) }

    /** Lines in use, and the first blank one. */
    fun visible(q: QuoteInput): List<Boolean> {
        val used = q.lines.map { it.code.trim().isNotEmpty() || it.ownDescription.trim().isNotEmpty() || it.qty.isNotEmpty() || it.ownPrice.isNotEmpty() }
        val firstBlank = used.indexOf(false)
        return q.lines.indices.map { used[it] || it == firstBlank }
    }

    /** Converting a saved quote or customer order to an invoice makes a NEW document (same digits, INV- prefix); its deposit moves across. */
    fun changeType(t: String) {
        _state.update { it.copy(quote = it.quote.copy(docType = t)) }
        val saved = s.savedType
        if (saved != null && t != saved) {
            convertFrom = if ((saved == DocType.QUOTE || saved == DocType.ORDER) && t == DocType.INVOICE) (docIdRef ?: s.docId) else null
            _state.update { it.copy(docId = null) }
        } else {
            convertFrom = null
            docIdRef?.let { id -> _state.update { it.copy(docId = id) } }
        }
        afterChange()
    }

    /** Adds an item by scan or search. Scanning an item already on the quote adds 1 to its qty. */
    fun addItem(it: PriceItem): String {
        val lines = s.quote.lines
        val existing = lines.indexOfFirst { l -> l.code.trim() == it.code && l.ownDescription.trim().isEmpty() && l.ownPrice.trim().isEmpty() }
        if (existing != -1) {
            val n = jsNumber(lines[existing].qty).let { v -> if (v.isFinite() && v != 0.0) v else 1.0 }
            setLine(existing) { l -> l.copy(qty = au.com.hsw.orders.domain.jsNum(n + 1)) }
            return "${it.description} – qty ${au.com.hsw.orders.domain.jsNum(n + 1)}"
        }
        val i = lines.indexOfFirst { l -> l.code.trim().isEmpty() && l.ownDescription.trim().isEmpty() }
        if (i == -1) return "All $MAX_LINES lines are in use."
        setLine(i) { l -> l.copy(code = it.code, qty = "1") }
        return "Added ${it.description}"
    }

    /** A scanned code. Returns true when it was added (so the scanner opens again for the next one). */
    fun handleScan(value: String): Boolean {
        val it = findByScan(value, index)
        if (it == null) { Beep.miss(); _state.update { st -> st.copy(scanMsg = "$value – not in the price list") }; say("$value – not in the price list"); return false }
        val msg = addItem(it)
        val ok = !msg.startsWith("All")
        if (ok) Beep.ok() else Beep.miss()
        _state.update { st -> st.copy(scanMsg = msg) }
        say(msg)
        return ok
    }

    fun addFromSearch(it: PriceItem) { val msg = addItem(it); if (msg.startsWith("All")) say(msg) }

    fun addPhotos(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val room = MAX_PHOTOS - s.quote.photos.size
        val picked = uris.take(maxOf(0, room))
        if (uris.size > room) { val left = uris.size - room; say("Only $MAX_PHOTOS photos fit on one record, so $left ${if (left == 1) "was" else "were"} left out.") }
        viewModelScope.launch {
            try {
                val made = withContext(Dispatchers.IO) { picked.map(local::shrinkPhoto) }
                edit { q -> q.copy(photos = (q.photos + made).take(MAX_PHOTOS)) }
            } catch (e: Exception) { e.unlessCancelled(); say("One of those photos could not be read. Try another.") }
        }
    }

    /** A file for the camera to take a photo into. */
    fun cameraUri(): Uri = local.cameraFile()

    /** Address suggestions for what was typed (Photon). */
    suspend fun searchAddress(text: String): List<AddressSuggestion> {
        val url = addressQuery(text) ?: return emptyList()
        return suggestionsFrom(text, repo.photon(url))
    }

    // ---------- Each change: the number, the draft on this phone, the shared draft ----------

    private var pushJob: Job? = null
    private var numberJob: Job? = null
    private var syncJob: Job? = null
    private var syncReady = false
    private var base: QuoteInput? = null // what this phone and the person's other devices last agreed on
    private var lastLocal: QuoteInput? = null // what is kept on this phone now

    private val draftEnabled get() = s.docId == null && openDoc == null

    private fun afterChange() {
        storeLogin()
        number()
        if (draftEnabled) {
            // Kept on this phone, and stamped with the time, only when it really changes. (The web also stamps it as the form opens,
            // which makes an empty form on a new device look newer than the shared draft and replace it. See PARITY.md.)
            if (s.quote != lastLocal) { local.write(owner, s.quote); lastLocal = s.quote }
            if (syncJob == null) startSync()
            pushJob?.cancel()
            pushJob = viewModelScope.launch { delay(PUSH_DELAY); push() }
        } else stopSync()
    }

    /** A store login can only ever use its own store. */
    private fun storeLogin() {
        val first = s.stores.firstOrNull() ?: return
        if (!multi && s.quote.storeName != first.name) setQuote(s.quote.copy(storeName = first.name))
    }

    /** A new document gets the store's next number as soon as its store is set, kept in the draft; another store before saving takes that store's next number. */
    private fun number() {
        val row = selRow
        // As the web's effect: it runs again only when the document, the store or the number changes, and an answer that comes back
        // after one of those has changed is ignored.
        val key = listOf(s.docId, openDoc?.id, row?.id, s.quote.number)
        if (key == numberKey) return
        numberKey = key
        numberJob?.cancel()
        if (s.docId != null || openDoc != null || row == null) return
        if (s.quote.number.trim().isNotEmpty() && (numberStore == null || numberStore == row.id)) { numberStore = row.id; return }
        numberStore = row.id
        numberJob = viewModelScope.launch {
            try {
                val n = repo.nextDocNumber(row.id)
                numberRef = n
                if (docIdRef == null) setQuote(s.quote.copy(number = n))
            } catch (e: Exception) { e.unlessCancelled(); numberStore = null; say(e.message ?: "Could not get the next number.") }
        }
    }

    private fun startSync() {
        syncJob = viewModelScope.launch {
            syncReady = false
            try {
                repo.readDraft()?.let { row ->
                    val localAt = local.read(owner)?.second ?: 0L
                    if ((row.updatedAt?.toEpochMilli() ?: 0L) >= localAt) adopt(row.payload) // the shared one is newer
                    else base = row.payload // this phone is newer: it is sent below
                }
            } catch (e: Exception) { e.unlessCancelled() }
            syncReady = true
            push() // the first send, if this phone has something the shared draft does not
            // A store device does not watch the draft live: Realtime sends no x-staff-session, so the database gives a store login no draft
            // events at all. The draft is read again after each unlock (this view model is new then) and on coming back to the app (onVisible).
            if (storeDevice) return@launch
            repo.watchDraft().collect { ev ->
                when (ev) {
                    DraftEvent.Removed -> { // finished or cleared on another device: start this one fresh too
                        base = null
                        local.clear(owner); lastLocal = null
                        _state.update { it.copy(quote = normalise(null)) }
                        afterChange()
                    }
                    is DraftEvent.Changed -> adopt(ev.payload)
                    DraftEvent.Joined -> Unit
                }
            }
        }
    }

    private fun stopSync() { syncJob?.cancel(); syncJob = null; syncReady = false; pushJob?.cancel() }

    /** A phone that was asleep catches up as soon as it is looked at again. */
    fun onVisible() {
        if (!draftEnabled || !syncReady) return
        viewModelScope.launch {
            try { repo.readDraft()?.let { row -> if (row.source != repo.source) adopt(row.payload) } } catch (e: Exception) { e.unlessCancelled() }
        }
    }

    private fun adopt(remote: QuoteInput) {
        val mine = noPhotos(s.quote)
        val b = base
        val next = if (b != null && mine != b) mergeQuotes(b, mine, remote) else remote
        base = remote
        if (next != mine) setQuote(next.copy(photos = s.quote.photos))
    }

    private suspend fun push() {
        if (!syncReady || !draftEnabled) return
        val sending = noPhotos(s.quote)
        if (base?.let { sending == it } ?: (sending == normalise(null))) return // nothing to say
        try { repo.pushDraft(sending); base = sending } catch (e: Exception) { e.unlessCancelled() }
    }

    // ---------- Saving ----------

    /** Saves the document. Returns false (after saying why) when it could not. */
    private suspend fun save(): Boolean {
        if (locked()) return true
        val row = selRow ?: run { say("Pick a store first."); return false }
        if (s.quote.customer.name.trim().isEmpty()) { say("Enter the customer name before saving."); return false }
        if (s.quote.docType == DocType.ORDER && s.quote.servedBy.trim().isEmpty()) { say("Enter who served the customer (Served by) before saving a customer order."); return false }
        if (hasPayments() && computed(s).totalCents < paidCents()) { say("The total cannot be less than the ${au.com.hsw.orders.domain.money(paidCents())} already paid."); return false }
        try {
            // A new document gets the store's next number now if it has none, so abandoned drafts never use one up.
            if (s.docId == null && s.quote.number.trim().isEmpty() && numberRef.isEmpty()) numberRef = repo.nextDocNumber(row.id)
            val (fq, fc) = finalCompute()
            val quote = s.quote
            if (fq.number != quote.number) _state.update { it.copy(quote = it.quote.copy(number = fq.number)) }
            val r = documentRow(quote, fc, fq.number, row.id, email)
            val id = repo.save(s.docId, r, quote.docType == DocType.ORDER, convertFrom, fc.docNumber)
            docIdRef = id
            convertFrom = null
            _state.update { it.copy(docId = id, savedType = quote.docType) }
            stopSync()
            local.clear(owner); lastLocal = null
            viewModelScope.launch { runCatching { repo.clearDraft() } }
            say("Saved ${fc.docNumber}.")
            onSaved()
            return true
        } catch (e: Exception) {
            e.unlessCancelled()
            say(e.message ?: "Could not save.")
            return false
        }
    }

    private fun busy(b: Boolean) = _state.update { it.copy(busy = b) }
    private fun showProblems() = say(computed().problems.joinToString("\n"))

    fun doSave() = viewModelScope.launch { busy(true); save(); busy(false) }

    /** A deposit or payment is taken against the saved document, so save any changes first. */
    fun openPay() = viewModelScope.launch { busy(true); val ok = save(); busy(false); if (ok) _state.update { it.copy(paying = true) } }
    fun closePay() = _state.update { it.copy(paying = false) }
    fun afterPayment() {
        _state.update { it.copy(paying = false) }
        viewModelScope.launch {
            docIdRef?.let { id -> runCatching { repo.payments(id) }.onSuccess { p -> _state.update { it.copy(payments = p) } } }
            onSaved()
        }
    }
    val payDocId get() = docIdRef

    suspend fun recordPayment(kind: String, cents: Long, paidOn: String, reference: String): PaymentResult =
        repo.recordPayment(docIdRef ?: throw QuoteError("Could not record the payment."), kind, cents, paidOn, reference)

    private suspend fun pdf(placeholder: String = ""): PdfFile {
        val (q, c) = finalCompute(placeholder)
        val settings = settings()
        val bytes = withContext(Dispatchers.Default) { buildQuotePdf(q, c, settings, QUOTE_LOGO).bytes() }
        return PdfFile("${c.fileName.ifEmpty { "quote" }}.pdf", bytes)
    }

    fun download() {
        if (!computed().ready) return showProblems()
        viewModelScope.launch {
            busy(true)
            val ok = save()
            busy(false)
            if (!ok) return@launch
            try {
                _pdfs.send(PdfOut.Download(pdf()))
                _state.update { it.copy(downloadedStamp = finalCompute().first, emailOpen = true) }
            } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "The PDF could not be made.") }
        }
    }

    fun preview() {
        if (!computed().ready) return showProblems()
        viewModelScope.launch {
            try { _pdfs.send(PdfOut.Preview(pdf("DRAFT"))) } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "The PDF could not be made.") }
        }
    }

    fun openEmail() { if (computed().ready) _state.update { it.copy(emailOpen = true) } else showProblems() }
    fun closeEmail() = _state.update { it.copy(emailOpen = false) }
    fun alreadyDownloaded() = s.downloadedStamp == effective()
    fun markDownloaded() = _state.update { it.copy(downloadedStamp = effective()) }

    /** Saves the document and builds the PDF for the email dialog. Null (after saying why) when it cannot. */
    suspend fun prepareEmail(): PdfFile? {
        if (!computed().ready) { showProblems(); return null }
        if (!save()) return null
        return try { pdf() } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "The PDF could not be made."); null }
    }

    /** Saves, builds the PDF and sends it through the send-document function. */
    suspend fun sendEmail(to: String, toEmail: String, message: String): Boolean {
        if (!computed().ready) { showProblems(); return false }
        if (!save()) return false
        val id = docIdRef ?: return false
        return try {
            val pdf = pdf()
            val r = repo.sendDocument(id, to, toEmail, message, Base64.getEncoder().encodeToString(pdf.bytes))
            say("Sent to ${r.sentTo}${r.bcc?.let { ", with a copy to $it" } ?: ""}.")
            true
        } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "The email could not be sent."); false }
    }

    /** Clear form: forget this phone's draft and the shared one, and start again. */
    fun clearAll() {
        local.clear(owner); lastLocal = null
        stopSync()
        viewModelScope.launch { runCatching { repo.clearDraft() } }
    }

    private companion object { const val PUSH_DELAY = 400L }
}
