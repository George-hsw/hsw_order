package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.background
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.QuoteRepository
import au.com.hsw.orders.domain.Period
import au.com.hsw.orders.domain.ReportDoc
import au.com.hsw.orders.domain.ReportRow
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.periodStart
import au.com.hsw.orders.domain.summarise
import au.com.hsw.orders.ui.components.Muted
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

data class ReportsState(val docs: List<Pair<String, ReportDoc>>? = null, val failed: String = "")

/** Who created what, and how much of it has been paid (the web Reports.tsx). Managers see their store; the admin can pick any. */
@HiltViewModel
class ReportsViewModel @Inject constructor(private val repo: QuoteRepository) : ViewModel() {
    private val _state = MutableStateFlow(ReportsState())
    val state: StateFlow<ReportsState> = _state.asStateFlow()
    private val _messages = Channel<String>(Channel.UNLIMITED)
    val messages = _messages.receiveAsFlow()

    fun load() {
        _state.update { it.copy(failed = "") }
        viewModelScope.launch {
            try { val d = repo.reportDocs(); _state.update { it.copy(docs = d) } }
            catch (e: Exception) { e.unlessCancelled(); val m = e.message ?: "Could not load the report"; _state.update { it.copy(failed = m) }; _messages.send(m) }
        }
    }
}

@Composable
fun ReportsScreen(access: Access, onMessage: (String) -> Unit, vm: ReportsViewModel) {
    LaunchedEffect(Unit) { vm.load() }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val s by vm.state.collectAsState()
    var period by remember { mutableStateOf(Period.Month) }
    var storeId by remember { mutableStateOf("") }
    val docs = s.docs
    val summary = remember(docs, storeId, period, access.names) {
        summarise((docs ?: emptyList()).filter { storeId.isEmpty() || it.first == storeId }.map { it.second }, periodStart(period), access.names)
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                Text("Reports", style = MaterialTheme.typography.displaySmall)
                Muted("Quotes and invoices by the person who created them. Invoiced is the value of invoices, received is what has been paid on them, and quote deposits are advances held on quotes not yet invoiced. Void documents are left out.")
                if (access.multi) Picker("Store", listOf("" to "All stores") + access.stores.filter { it.active }.map { it.id to it.name }, storeId, { storeId = it }, Modifier.fillMaxWidth())
                Segmented(Period.entries.map { it to it.label }, period, { period = it })
            }
        }
        when {
            s.failed.isNotEmpty() -> item(key = "failed") { StateBlock("Could not load the report", s.failed, error = true, onRetry = vm::load) }
            docs == null -> item(key = "loading") { StateBlock("Loading the report…") }
            summary.rows.isEmpty() -> item(key = "empty") { StateBlock("Nothing in this period", "Try a longer period.") }
            else -> {
                animatedItems(summary.rows, key = { it.key.ifEmpty { "unknown" } }) { r -> PersonCard(r, total = false) }
                item(key = "total") { PersonCard(summary.total, total = true) }
            }
        }
    }
}

/** One person's row of the report (or the Total row), as the web table shows on a phone: a card with each column labelled. */
@Composable
private fun PersonCard(r: ReportRow, total: Boolean) {
    Column(
        Modifier.fillMaxWidth().background(if (total) HswColor.paper3 else HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium)
            .padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
    ) {
        Text(if (total) "Total" else r.name, style = MaterialTheme.typography.titleMedium)
        LedgerRow("Quotes", r.quotes.toString(), strong = total)
        LedgerRow("Invoices", r.invoices.toString(), strong = total)
        LedgerRow("Invoiced", money(r.invoicedCents), strong = total)
        LedgerRow("Quote deposits", money(r.depositCents), strong = total)
        LedgerRow("Received", money(r.receivedCents), strong = total)
        LedgerRow("Still due", money(r.dueCents), strong = total)
    }
}
