package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.ItemInfo
import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.HORIZON
import au.com.hsw.orders.domain.ItemFlag
import au.com.hsw.orders.domain.ItemSale
import au.com.hsw.orders.domain.MIN_WEEKS
import au.com.hsw.orders.domain.Rates
import au.com.hsw.orders.domain.itemFlag
import au.com.hsw.orders.domain.itemTrend
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.ordinal
import au.com.hsw.orders.domain.outlook
import au.com.hsw.orders.domain.pickMethod
import au.com.hsw.orders.domain.weekLabel
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import kotlin.math.abs

// Scan or type an item and see how it has sold at this store: the web app's src/SalesItem.tsx, with src/ItemOutlook.tsx. It reads only the weeks
// the Detailed report has been loaded for, and says so.

enum class Look { Idle, Looking, Missing, Error }

data class SalesItemState(
    val text: String = "",
    val item: ItemInfo? = null,
    val look: Look = Look.Idle,
    val missed: String = "",
    val history: Async<List<ItemWeek>> = Async(null, false),
    val rates: Async<Rates> = Async(null, false),
)

@HiltViewModel
class SalesItemViewModel @Inject constructor(private val repo: SalesRepository) : ViewModel() {
    private val _state = MutableStateFlow(SalesItemState())
    val state = _state.asStateFlow()
    private var storeId = ""
    private var findJob: Job? = null
    private var readJob: Job? = null

    /** A store (and, the first time, an item sent here). Another store has other numbers: start again. */
    fun setStore(id: String, initial: String?) {
        if (id == storeId) return
        val first = storeId.isEmpty()
        storeId = id
        readJob?.cancel()
        _state.update { it.copy(item = null, history = Async(null, false), rates = Async(null, false)) }
        if (initial != null) { if (first) _state.update { it.copy(text = initial) }; find(initial) }
    }

    fun onText(t: String) = _state.update { it.copy(text = t) }

    /** Looks an item up and reads its weeks; true when it was found. */
    fun find(q: String = _state.value.text, done: (Boolean) -> Unit = {}) {
        val v = q.trim()
        if (v.isEmpty()) { done(false); return }
        findJob?.cancel()
        _state.update { it.copy(look = Look.Looking, missed = "") }
        findJob = viewModelScope.launch {
            val found = try { repo.lookupItem(storeId, v) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("item lookup", e); _state.update { it.copy(look = Look.Error) }; done(false); return@launch }
            if (found == null) { _state.update { it.copy(item = null, look = Look.Missing, missed = v) }; done(false); return@launch }
            _state.update { it.copy(item = found, look = Look.Idle, text = found.code) }
            done(true)
            read(found.code)
        }
    }

    fun retryHistory() { _state.value.item?.let { read(it.code) } }

    private fun read(code: String) {
        readJob?.cancel()
        _state.update { it.copy(history = Async(), rates = Async()) }
        readJob = viewModelScope.launch {
            launch {
                val h: Async<List<ItemWeek>> = try { Async(repo.itemHistory(storeId, code), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
                _state.update { it.copy(history = h) }
            }
            launch { // the weeks of sales for every item here: the outlook is worked from them
                val r: Async<Rates> = try { Async(repo.itemRates(storeId), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async<Rates>(null, false, true) }
                _state.update { it.copy(rates = r) }
            }
        }
    }
}

private fun units(n: Double) = if (n == Math.rint(n)) jsNum(n) else jsFixed(n, 1)

@Composable
fun SalesItemScreen(storeId: String, initialCode: String?, onOrder: ((String, String) -> Unit)?, onMessage: (String) -> Unit, vm: SalesItemViewModel) {
    val context = LocalContext.current
    LaunchedEffect(storeId) { vm.setStore(storeId, initialCode) }
    val s by vm.state.collectAsState()
    val item = s.item
    val history = s.history.data
    val trend = remember(history) { itemTrend(history.orEmpty()) }
    val newest = history?.firstOrNull() // the API lists newest first
    val flag = remember(item, newest) {
        if (item == null || newest == null) null else itemFlag(ItemSale(
            itemCode = item.code, description = item.description, vendorNo = item.vendorNo, division = item.division, qty = newest.qty, netSales = newest.netSales, storeRank = newest.storeRank ?: 0,
            groupQty = newest.groupQty, groupNet = 0.0, storesStocking = newest.storesStocking, businessRank = newest.businessRank ?: 0, potentialSales = 0.0, potentialLoss = newest.potentialLoss,
            inventory = item.inventory, moq = item.moq,
        ))
    }

    // Google's scanner reads one code at a time. A hit beeps and shows the item; a miss beeps low and says the code was not found.
    fun scan() {
        GmsBarcodeScanning.getClient(context, GmsBarcodeScannerOptions.Builder().enableAutoZoom().build()).startScan()
            .addOnSuccessListener { b: Barcode ->
                val v = b.rawValue ?: return@addOnSuccessListener
                vm.find(v) { ok -> if (ok) Beep.ok() else { Beep.miss(); onMessage("$v is not an item we know") } }
            }
            .addOnFailureListener { onMessage("The scanner could not start. Type the item number instead.") }
    }

    val weeks = trend.weeks
    val cats = weeks.map { "W${it.week}" }

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        VizCard {
            SectionHead("Scan an item", "Scan a barcode or type an item number to see how it has sold at this store.")
            HswField("Item number or barcode", s.text, vm::onText, imeAction = ImeAction.Search, onDone = { vm.find() })
            Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Find", { vm.find() }, Modifier.weight(1f), primary = false, enabled = s.look != Look.Looking)
                HswButton("Scan", ::scan, Modifier.weight(1f), primary = item == null, icon = ICON_SCAN)
            }
            when (s.look) {
                Look.Looking -> VizPick { Muted("Looking…") }
                Look.Missing -> Note("No item found for ${s.missed}. Check the number, or scan the barcode again.", bad = true)
                Look.Error -> Note("Could not look that up. Check your connection and try again.", bad = true)
                Look.Idle -> Unit
            }
        }

        if (item != null) {
            VizCard {
                SectionHead(item.description, item.code + (item.vendorNo?.let { ", vendor $it" } ?: "") + (item.division?.let { ", ${it.replace('_', ' ').lowercase()}" } ?: ""))
                val v = item.vendorNo
                if (!v.isNullOrEmpty() && onOrder != null) HswButton("Order this item", { onOrder(v, item.code) }, Modifier.fillMaxWidth())
                if (flag != null && flag != ItemFlag.Ok) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    ToneChip(flag.label, flagTone(flag))
                }
                if (flag != null && flag != ItemFlag.Ok) Note(flag.help, bad = flag == ItemFlag.Out)
            }

            when {
                s.history.loading -> LoadingBlock()
                s.history.failed -> StateBlock("Could not load this item’s sales", error = true, onRetry = vm::retryHistory)
                weeks.isEmpty() -> StateBlock("No sales recorded for this item", "The Detailed report lists an item only when it sold, was ranked or lost sales. Stock now: ${jsNum(item.inventory)}.")
                else -> {
                    Kpis {
                        val m = Modifier.weight(1f)
                        val last = trend.last
                        StatTile(if (last != null) "Sold in ${weekLabel(last)}" else "Sold", "${jsNum(last?.qty ?: 0.0)} units", modifier = m) { Delta(trend.growth1, "on the week before") }
                        StatTile("Last four weeks", "${units(trend.recent4)} units", modifier = m) { Delta(trend.growth4, "on the four weeks before") }
                        StatTile("All weeks loaded", "${jsNum(trend.totalQty)} units", "${money2(trend.totalSales)} in ${weeks.size} ${if (weeks.size == 1) "week" else "weeks"}", m)
                        StatTile("Stock now", jsNum(item.inventory), if (item.moq > 1) "Order in multiples of ${jsNum(item.moq)}" else null, m)
                        StatTile(
                            "Rank", if (last != null && last.storeRank != 0) "${ordinal(last.storeRank)} in store" else "not ranked",
                            if (last != null && last.businessRank != 0) "${ordinal(last.businessRank)} in the business, ${weekLabel(last)}" else last?.let { weekLabel(it) }, m,
                        )
                        StatTile("Sales lost to no stock", money2(trend.totalLost), "The report’s estimate", m)
                    }

                    s.rates.data?.let { ItemOutlook(item.code, item.inventory, item.moq, it) }

                    if (weeks.size < 2) Note("Only ${weeks.size} week of item results is loaded, so there is no trend yet. It builds as each week’s Detailed report is loaded.")

                    val table = TableData(
                        listOf("Week", "Units", "Average store", "Sales", "Rank in store", "Rank in business", "Lost sales"),
                        weeks.reversed().map { w -> listOf(weekLabel(w), jsNum(w.qty), units(w.chainAvg), money2(w.netSales), if (w.storeRank != 0) ordinal(w.storeRank) else "–", if (w.businessRank != 0) ordinal(w.businessRank) else "–", if (w.potentialLoss != 0.0) money2(w.potentialLoss) else "–") },
                    )
                    ChartCard(
                        "Units sold each week", "This store beside the average store that stocks the item", table,
                        legend = { Legend(listOf(VizTone.Ty to "This store", VizTone.Ly to "Average store that stocks it")) },
                    ) {
                        ColumnChart(cats, listOf(ColumnSeries("This store", VizTone.Ty, weeks.map { it.qty }), ColumnSeries("Average store", VizTone.Ly, weeks.map { it.chainAvg })), ::units, "Units sold each week, this store and the average store")
                    }
                    ChartCard("Sales each week", "Before GST", TableData(listOf("Week", "Sales"), weeks.reversed().map { listOf(weekLabel(it), money2(it.netSales)) })) {
                        ColumnChart(cats, listOf(ColumnSeries("Sales", VizTone.Ty, weeks.map { it.netSales })), ::money2, "Sales each week", height = 176.dp)
                    }
                    ChartCard("Sales lost to no stock", "The report’s estimate each week", TableData(listOf("Week", "Lost sales"), weeks.reversed().map { listOf(weekLabel(it), money2(it.potentialLoss)) })) {
                        ColumnChart(cats, listOf(ColumnSeries("Lost sales", VizTone.Ly, weeks.map { it.potentialLoss })), ::money2, "Sales lost to no stock each week", height = 176.dp)
                    }
                    VizCard {
                        SectionHead("Week by week", "Only weeks where the item sold, was ranked or lost sales are listed. Item sales are before GST and leave out Elfa.")
                        VizTable(table)
                    }
                }
            }
        }
    }
}

/**
 * What to expect from this item over the next 13 weeks at this store, from the weeks of sales already loaded (the web ItemOutlook). Plain
 * arithmetic, with how far off it would have been on this store's own history. "Ask George" is not here: George is not in the phone app.
 */
@Composable
private fun ItemOutlook(code: String, inventory: Double, moq: Double, rates: Rates) {
    val history = rates.history?.get(code).orEmpty()
    // How the method would have done on every item this store sells: one figure for the whole store, worked out once per store.
    val picked = remember(rates) { pickMethod(rates.history?.values?.toList().orEmpty()) }
    val o = outlook(history, picked.method, inventory, 0.0, 4, moq)
    fun weeksText(n: Int) = "$n ${if (n == 1) "week" else "weeks"}"
    VizCard {
        if (o == null) { SectionHead("Next 13 weeks", "An outlook needs at least $MIN_WEEKS weeks of item sales loaded for this store (${history.size} so far)."); return@VizCard }
        val lasts = when (o.runsOutIn) { null -> "not selling"; 0 -> "under 1 week"; else -> weeksText(o.runsOutIn) }
        val error = picked.wape?.let { Math.round(it * 100) }
        val bias = picked.bias.let { b -> if (b == null || abs(b) < 0.05) null else if (b > 0) "too high" else "too low" }
        SectionHead("Next 13 weeks", "What to expect at this store if sales carry on at the recent rate, from ${weeksText(minOf(history.size, 13))} of sales.")
        // Only offered while George is available to this person.
        if (GeorgeBridge.available.collectAsState().value) HswButton("Ask George about this item", { GeorgeBridge.ask("What is the outlook for item $code?") }, primary = false)
        Kpis {
            val m = Modifier.weight(1f)
            StatTile("Expected a week", "${if (o.rate == Math.rint(o.rate)) jsNum(o.rate) else jsFixed(o.rate, 1)} units", "Using ${o.method.text}", m)
            StatTile("Over $HORIZON weeks", "${o.next13} units", modifier = m)
            StatTile("Stock now lasts", lasts, "${jsNum(inventory)} in stock; on order is not counted here", m)
        }
        Muted(
            "This carries the recent rate forward with no seasonal lift, because only ${weeksText(history.size)} of sales are loaded." +
                (if (error != null) " Looking back over this store's own items, it would have been out by about $error% over a 4-week stretch${bias?.let { ", usually $it" } ?: ""}." else ""),
            Modifier.padding(top = HswSize.space2xs),
        )
    }
}
