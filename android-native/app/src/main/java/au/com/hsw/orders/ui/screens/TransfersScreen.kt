package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.theme.rememberListEntrance
import au.com.hsw.orders.ui.components.RefreshBox
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.ValueRow
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.foundation.layout.padding
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.Incoming
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.RequestLineRow
import au.com.hsw.orders.data.RequestRow
import au.com.hsw.orders.data.plain
import au.com.hsw.orders.domain.awaitingAnswer
import au.com.hsw.orders.domain.storeStatus
import au.com.hsw.orders.domain.transferJournalText
import au.com.hsw.orders.domain.transferNavText
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingState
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

data class TransfersState(
    val data: Loaded<Incoming> = Loaded.Loading,
    val filter: String = "", // a store id, or "" for all of them
    val openId: String? = null,
    val busy: Boolean = false,
    val declining: Boolean = false,
    val reason: String = "",
)

@HiltViewModel
class TransfersViewModel @Inject constructor(private val repo: ClosuresRepository, private val context: OrderContextRepository) : ViewModel() {
    private val _state = MutableStateFlow(TransfersState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var storeIds: List<String>? = null
    private var loadJob: Job? = null

    /** Loads the requests to these stores, and follows them: any change reloads the list (the web's subscribe). */
    fun start(ids: List<String>) {
        if (storeIds != null) return
        storeIds = ids
        load()
        viewModelScope.launch { context.watchTransfers().collect { reload() } }
    }

    /** Loads from scratch (the first time, and Try again). */
    fun load() {
        _state.update { it.copy(data = Loaded.Loading) }
        reload()
    }

    /** Reads the list again. What is on screen stays there until the answer comes; a failure only shows when there is nothing to show. */
    private fun reload() {
        val ids = storeIds ?: return
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            try {
                val r = repo.incoming(ids)
                _state.update { it.copy(data = Loaded.Ready(r)) }
            } catch (e: Exception) {
                e.unlessCancelled()
                Usage.trackError("load", e)
                _state.update { if (it.data is Loaded.Ready) it else it.copy(data = Loaded.Failed) }
            }
        }
    }

    fun setFilter(id: String) = _state.update { it.copy(filter = id) }
    fun open(id: String?) = _state.update { if (it.busy) it else it.copy(openId = id, declining = false, reason = "") }
    fun setDeclining(on: Boolean) = _state.update { it.copy(declining = on) }
    fun setReason(r: String) = _state.update { it.copy(reason = r.take(500)) }

    /**
     * Copying is how a store takes the transfer: the first copy accepts all of it, so management sees it has been taken. `copy` puts the text on
     * the clipboard and says whether the phone took it.
     */
    fun copyForNav(req: RequestRow, lines: List<RequestLineRow>, copy: (String) -> Boolean) {
        val ordering = req.fromStoreName.isEmpty() // no sending store: management asks this store to order the items
        val text = if (ordering) transferNavText(lines) else transferJournalText(lines)
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            try {
                if (req.status == "sent") repo.respond(req.id, true, "")
                if (!copy(text)) { reload(); _messages.emit("Could not copy. Select the lines and copy them by hand."); return@launch }
                runCatching { repo.markCopied(req.id) }
                val n = lines.count { (it.qtyAccepted ?: it.qtyRequested) > 0 }
                _messages.emit("Copied $n lines. ${if (ordering) "Paste them into a NAV purchase order." else "Paste them into a NAV item journal."}")
                reload()
            } catch (e: Exception) {
                e.unlessCancelled()
                _messages.emit(e.plain("Could not copy it. Try again."))
            } finally {
                _state.update { it.copy(busy = false) }
            }
        }
    }

    private fun run(done: String, fn: suspend () -> Unit) {
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            try { fn(); _messages.emit(done); _state.update { it.copy(declining = false, reason = "") }; reload() }
            catch (e: Exception) { e.unlessCancelled(); _messages.emit(e.plain("Could not save that. Try again.")) }
            finally { _state.update { it.copy(busy = false) } }
        }
    }

    /** A store that cannot take it says why. Management is told, and can offer the stock to another store. */
    fun decline(req: RequestRow) = run("Declined. Management has been told.") { repo.respond(req.id, false, _state.value.reason.trim()) }
    fun markDone(req: RequestRow) = run("Marked done.") { repo.markReceived(req.id) }
}

private sealed interface TransferAsk { data class Decline(val req: RequestRow) : TransferAsk; data class Done(val req: RequestRow, val ordering: Boolean) : TransferAsk }

/** Stock sent to this person's stores by management: copy each stock adjustment into NAV, then mark it done (the web Transfers). */
@Composable
fun TransfersScreen(access: Access, onMessage: (String) -> Unit, vm: TransfersViewModel) {
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) { vm.start(access.inbox.map { it.id }) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val multi = access.inbox.size > 1
    val storeName = { id: String -> access.inbox.firstOrNull { it.id == id }?.name ?: "A store" }
    val data = s.data.data
    val all = data?.requests ?: emptyList()
    val lines = data?.lines ?: emptyList()
    fun linesOf(id: String) = lines.filter { it.requestId == id }
    RefreshBox(loading = s.data is Loaded.Loading, onRefresh = vm::load) { TransfersBody(access, s, vm) }

    val open = s.openId?.let { id -> all.firstOrNull { it.id == id } }
    if (open != null) RequestDialog(open, linesOf(open.id), storeName(open.toStoreId), multi, access, s, vm, onMessage)
}

/** A store's stock transfers for a state, waiting ones first. Drawn in screenshot tests. */
@Composable
internal fun TransfersBody(access: Access, s: TransfersState, vm: TransfersViewModel) {
    val multi = access.inbox.size > 1
    val storeName = { id: String -> access.inbox.firstOrNull { it.id == id }?.name ?: "A store" }
    val data = s.data.data
    val all = data?.requests ?: emptyList()
    val lines = data?.lines ?: emptyList()
    fun linesOf(id: String) = lines.filter { it.requestId == id }
    val shown = remember(all, s.filter) {
        all.filter { s.filter.isEmpty() || it.toStoreId == s.filter }
            .sortedWith(compareByDescending<RequestRow> { awaitingAnswer(it.status) }.thenByDescending { it.sentAt })
    }
    fun units(id: String) = linesOf(id).sumOf { it.qtyAccepted ?: it.qtyRequested }
    fun value(id: String) = linesOf(id).sumOf { (it.qtyAccepted ?: it.qtyRequested) * it.unitCost }
    val waiting = all.count { awaitingAnswer(it.status) }

    val entrance = rememberListEntrance() // the cards rise in one after another when the list first fills
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                // The bar and the tab name the area: the first line says what waits, then how it works.
                ScreenLead(
                    if (waiting > 0) "$waiting ${if (waiting == 1) "is" else "are"} waiting to be copied" else "Stock sent to your store by management",
                    detail = (if (waiting > 0) "Stock sent to your store by management. " else "") +
                        "Open each one, copy the adjustment into NAV, then mark it done. If your store cannot take it, decline it and say why.",
                )
                if (multi) Picker("Store", listOf("" to "All my stores") + access.inbox.map { it.id to it.name }, s.filter, vm::setFilter, Modifier.fillMaxWidth())
            }
        }
        when {
            s.data is Loaded.Failed -> item(key = "failed") { StateBlock("Your stock transfers did not load", "Check your connection and try again.", error = true, onRetry = vm::load) }
            data == null -> item(key = "loading") { LoadingBlock(160.dp) }
            shown.isEmpty() -> item(key = "empty") { StateBlock("No stock transfers", "When management sends stock to your store, it shows here, and in the bell, as soon as it is sent.") }
            else -> animatedItems(shown, key = { it.id }, entrance = entrance) { r ->
                val (label, chip) = storeStatus(r.status, r.copiedAt)
                val u = units(r.id)
                HswCard(selected = awaitingAnswer(r.status)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Column(Modifier.weight(1f)) {
                            Text(r.fromStoreName.ifEmpty { "Management" }, style = MaterialTheme.typography.titleMedium)
                            if (r.round > 1) Muted("Sent again")
                        }
                        ToneChip(label, chipTone(chip))
                    }
                    if (multi) ValueRow("To", storeName(r.toStoreId))
                    ValueRow("Quantity", "${unitsWord(u)}, ${money(value(r.id))} at cost")
                    ValueRow("Sent", transferWhen(r.sentAt))
                    // Waiting ones are marked by their edge; Copy is a per-card action, so it stays secondary.
                    HswButton(if (awaitingAnswer(r.status)) "Copy" else "Open", { vm.open(r.id) }, Modifier.fillMaxWidth().padding(top = HswSize.space2xs), primary = false)
                }
            }
        }
    }

}

/** One request: its lines, Copy for NAV, Decline (while it waits) and Mark done (once copied). */
@Composable
private fun RequestDialog(req: RequestRow, lines: List<RequestLineRow>, storeName: String, multi: Boolean, access: Access, s: TransfersState, vm: TransfersViewModel, onMessage: (String) -> Unit) {
    val context = LocalContext.current
    var ask by remember { mutableStateOf<TransferAsk?>(null) }
    val ordering = req.fromStoreName.isEmpty()
    val (label, chip) = storeStatus(req.status, req.copiedAt)
    val total = lines.sumOf { it.qtyAccepted ?: it.qtyRequested }
    val open = req.status == "sent" || req.status == "accepted"
    val busy = s.busy

    HswDialog(if (ordering) "Order request from management" else "Stock transfer from ${req.fromStoreName}", { if (!busy) vm.open(null) }) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
            Muted("${if (multi) "For $storeName. " else ""}Sent ${transferWhen(req.sentAt)}${if (req.sentBy.isNotEmpty()) " by ${access.who(req.sentBy)}" else ""}.")
            ToneChip(label, chipTone(chip))
        }
        lines.forEach { l ->
            Rule()
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                Column(Modifier.weight(1f)) {
                    Text(l.description, style = MaterialTheme.typography.bodyLarge)
                    Text(l.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                }
                Text((l.qtyAccepted ?: l.qtyRequested).toString(), style = MaterialTheme.typography.titleMedium.tabular())
            }
        }
        Rule()
        Muted("${unitsWord(total)} in all.")

        when (req.status) {
            "declined" -> Note("Declined${if (req.declineReason.isNotEmpty()) ": ${req.declineReason}" else ""}. ${access.who(req.respondedBy)} ${transferWhen(req.respondedAt)}")
            "cancelled" -> Note("Management took this transfer back.")
            "received" -> Note("Done ${transferWhen(req.receivedAt)}.")
        }

        if (req.status == "sent" && s.declining) {
            HswField("Why is it declined?", s.reason, vm::setReason, placeholder = "For example: no room until the new shelving is in")
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Back", { vm.setDeclining(false) }, primary = false, enabled = !busy)
                HswButton("Decline it", {
                    if (s.reason.isBlank()) onMessage("Say why it is declined.") else ask = TransferAsk.Decline(req)
                }, enabled = !busy, danger = true)
            }
        }
        if (open && !s.declining) {
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                if (req.status == "sent") HswButton("Decline", { vm.setDeclining(true) }, primary = false, enabled = !busy)
                HswButton(if (req.copiedAt != null) "Copy for NAV again" else "Copy for NAV", {
                    vm.copyForNav(req, lines) { text -> copyText(context, "Stock transfer", text) }
                }, primary = req.status == "sent", enabled = !busy)
                if (req.status == "accepted") HswButton("Mark done", { ask = TransferAsk.Done(req, ordering) }, enabled = !busy)
            }
            Muted(
                (if (ordering) "Copy for NAV gives the item numbers and quantities. In NAV, order these items for $storeName, then paste the lines."
                else "Copy for NAV gives the stock adjustment in the same columns as a stock take. In NAV, open an item journal for $storeName, paste the lines and post it.") +
                    (req.copiedAt?.let { " Copied ${transferWhen(it)}." } ?: ""),
            )
        }
    }

    when (val a = ask) {
        is TransferAsk.Decline -> ConfirmDialog("Decline this transfer?", "Management is told, and the stock is offered to other stores. You cannot change your answer afterwards.",
            "Decline it", onConfirm = { vm.decline(a.req) }, onDismiss = { ask = null }, danger = true)
        is TransferAsk.Done -> ConfirmDialog("Mark it done?", "${if (a.ordering) "Do this once the items are ordered in NAV." else "Do this once the adjustment is posted in NAV."} It ends the transfer.",
            "Mark done", onConfirm = { vm.markDone(a.req) }, onDismiss = { ask = null })
        null -> Unit
    }
}
