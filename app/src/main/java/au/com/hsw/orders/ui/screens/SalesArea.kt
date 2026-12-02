package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import androidx.compose.foundation.layout.Row
import au.com.hsw.orders.data.Usage
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.scrollBy
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.ChainWeek
import au.com.hsw.orders.domain.DayTotal
import au.com.hsw.orders.domain.PeriodKey
import au.com.hsw.orders.domain.RANK_METRICS
import au.com.hsw.orders.domain.RankMetric
import au.com.hsw.orders.domain.RankRow
import au.com.hsw.orders.domain.StoreWeek
import au.com.hsw.orders.domain.WEEKDAYS
import au.com.hsw.orders.domain.WeekDates
import au.com.hsw.orders.domain.WeekRef
import au.com.hsw.orders.domain.Wk
import au.com.hsw.orders.domain.availablePeriods
import au.com.hsw.orders.domain.avgSale
import au.com.hsw.orders.domain.avgSaleLy
import au.com.hsw.orders.domain.change
import au.com.hsw.orders.domain.combineChain
import au.com.hsw.orders.domain.combineWeeks
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.localeNum
import au.com.hsw.orders.domain.memberPct
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.pctText
import au.com.hsw.orders.domain.periodText
import au.com.hsw.orders.domain.priorWeeks
import au.com.hsw.orders.domain.rangeText
import au.com.hsw.orders.domain.rankText
import au.com.hsw.orders.domain.resolvePeriod
import au.com.hsw.orders.domain.sameWeek
import au.com.hsw.orders.domain.sumDays
import au.com.hsw.orders.domain.weekKey
import au.com.hsw.orders.domain.weekLabel
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import kotlin.math.abs

// The Sales area: the web app's src/Sales.tsx. A store sees its own figures and where it ranks (My store), its items for a week (Items), one
// item over the weeks (Scan item); an area manager and the admin also see every store (All stores); the admin loads the reports (Upload).

/** A read in progress, done or failed (the web's useLoad). */
data class Async<T>(val data: T? = null, val loading: Boolean = true, val failed: Boolean = false)

enum class SalesSub { Store, Items, Item, All, Upload }

/** An item sent to Sales from Price check: open Scan item on it, at that store. */
data class SalesStart(val storeId: String, val code: String)

private const val LAST = 13 // weeks shown in the weekly chart

data class SalesState(
    val stores: Async<List<StoreRow>> = Async(), // the stores this person reads sales for
    val allStores: List<StoreRow> = emptyList(), // the league's names and the upload's matching: every store for the admin
    val storeId: String = "",
    val weeks: Async<List<WeekDates>> = Async(),
    val history: Async<List<StoreWeek>> = Async(),
    val week: Wk? = null,
)

/** What My store reads for a period: the days, the store's ranks each week, and the chain's averages. */
data class StoreExtras(val key: String, val days: Async<List<DayTotal>> = Async(), val ranks: Async<List<List<RankRow>>> = Async(), val chain: Async<ChainWeek?> = Async())

@HiltViewModel
class SalesViewModel @Inject constructor(private val repo: SalesRepository) : ViewModel() {
    private val _state = MutableStateFlow(SalesState())
    val state = _state.asStateFlow()
    private val _extras = MutableStateFlow(StoreExtras(""))
    val extras = _extras.asStateFlow()
    private var started = false
    private var historyJob: Job? = null
    private var extrasJob: Job? = null
    private lateinit var access: Access

    fun start(access: Access, saved: String?, start: SalesStart?) {
        if (started) return
        started = true
        this.access = access
        viewModelScope.launch {
            try {
                // An area manager reads every store's sales (stores_basic); everyone else, their own stores. The admin's league and upload use every store, closed ones too.
                val stores = if (access.isArea) repo.areaStores() else access.stores
                val all = if (access.isAdmin) repo.allStores() else stores
                val id = start?.storeId?.takeIf { s -> stores.any { it.id == s } } ?: saved?.takeIf { s -> stores.any { it.id == s } } ?: stores.firstOrNull()?.id ?: ""
                _state.update { it.copy(stores = Async(stores, false), allStores = all, storeId = id) }
                loadHistory()
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(stores = Async(null, false, true)) } }
        }
        loadWeeks()
    }

    private fun loadWeeks() {
        _state.update { it.copy(weeks = it.weeks.copy(loading = true, failed = false)) }
        viewModelScope.launch {
            try { val w = repo.weeks(); _state.update { it.copy(weeks = Async(w, false)) }; pickWeek() }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(weeks = Async(null, false, true)) } }
        }
    }

    private fun loadHistory() {
        historyJob?.cancel()
        val id = _state.value.storeId
        if (id.isEmpty()) { _state.update { it.copy(history = Async(null, false)) }; return }
        _state.update { it.copy(history = Async(null, true)) }
        historyJob = viewModelScope.launch {
            try { val h = repo.history(id); _state.update { it.copy(history = Async(h, false)) }; pickWeek() }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(history = Async(null, false, true)) } }
        }
    }

    /** Open on the newest week that has results for this store. */
    private fun pickWeek() = _state.update { s ->
        val weeks = s.weeks.data ?: return@update s
        if (s.history.loading || s.history.failed) return@update s
        val history = s.history.data.orEmpty()
        if (s.week != null && weeks.any { sameWeek(it, s.week) }) return@update s
        val have = weeks.firstOrNull { w -> history.any { sameWeek(it, w) } } ?: weeks.firstOrNull()
        s.copy(week = have?.let { Wk(it.fy, it.week) })
    }

    fun retry() { loadWeeks(); loadHistory() }
    fun setStore(id: String) { _state.update { it.copy(storeId = id, week = null) }; loadHistory() }
    fun setWeek(w: WeekRef) { _state.update { it.copy(week = Wk(w.fy, w.week)) } }

    /** Reads a period's days, ranks and chain figures once for each store and set of weeks. A failed read shows as nothing there, as on the web. */
    fun loadExtras(storeId: String, weeks: List<WeekDates>) {
        val key = storeId + "|" + weeks.joinToString(",") { weekKey(it).toString() }
        if (_extras.value.key == key) return
        extrasJob?.cancel()
        _extras.value = StoreExtras(key)
        extrasJob = viewModelScope.launch {
            launch {
                val r: Async<List<DayTotal>> = try { Async(sumDays(weeks.map { w -> async { repo.days(storeId, w) } }.awaitAll()), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
                _extras.update { if (it.key == key) it.copy(days = r) else it }
            }
            launch {
                val r: Async<List<List<RankRow>>> = try { Async(weeks.map { w -> async { repo.ranks(storeId, w) } }.awaitAll(), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
                _extras.update { if (it.key == key) it.copy(ranks = r) else it }
            }
            launch {
                val r: Async<ChainWeek?> = try { Async(combineChain(weeks.map { w -> async { repo.chain(w) } }.awaitAll()), false) } catch (e: Exception) { e.unlessCancelled(); Async<ChainWeek?>(null, false, true) }
                _extras.update { if (it.key == key) it.copy(chain = r) else it }
            }
        }
    }
}

/** The week picker's words: "FY27 week 10, 31 Aug to 6 Sep". */
private fun weekOption(w: WeekDates) = weekLabel(w) + if (w.weekStart.isNotEmpty()) ", ${rangeText(w.weekStart, w.weekEnd)}" else ""

/**
 * The Sales area. `start` opens Scan item on an item sent from Price check. `onOrder` (only for someone who works in a store) opens the Order
 * area at the item's vendor.
 */
@Composable
fun SalesArea(access: Access, start: SalesStart?, onOrder: ((OrderJump) -> Unit)?, onMessage: (String) -> Unit, vm: SalesViewModel = hiltViewModel()) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val isAdmin = access.isAdmin
    val seesAll = access.isAdmin || access.isArea
    LaunchedEffect(Unit) { vm.start(access, prefs.getString(STORE_KEY, null), start) }
    val s by vm.state.collectAsState()
    var sub by rememberSaveable { mutableStateOf(if (start != null) SalesSub.Item else SalesSub.Store) }
    ShareScreen(if (sub == SalesSub.All || sub == SalesSub.Upload) "" else s.storeId) // those two are not about one store
    LaunchedEffect(sub, s.storeId) { if (s.storeId.isNotEmpty()) Usage.track("sales_view", mapOf("view" to sub.name.lowercase()), s.storeId) } // the usage log, as the web names its views
    var period by rememberSaveable { mutableStateOf(PeriodKey.Week) }
    var from by rememberSaveable { mutableStateOf<Int?>(null) } // custom range, as week keys
    var to by rememberSaveable { mutableStateOf<Int?>(null) }
    var itemCode by rememberSaveable { mutableStateOf(start?.code) } // an item sent here from the Items list or Price check
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val reduced = rememberReducedMotion()
    var viewTop by remember { mutableFloatStateOf(0f) }
    // Brings a part of the page (by its position on screen) to the top of the view.
    val toTop: (Float) -> Unit = { y -> scope.launch { val by = y - viewTop; if (reduced) scroll.scrollBy(by) else scroll.animateScrollBy(by) } }

    val stores = s.stores.data
    if (s.stores.failed) { StateBlock("Could not load sales", "Check your connection and try again.", error = true, onRetry = null); return }
    if (stores == null) { LoadingState(); return }
    val store = stores.firstOrNull { it.id == s.storeId }
    val weekOptions = s.weeks.data.orEmpty()
    val history = s.history.data
    val ranged = sub == SalesSub.Store || sub == SalesSub.All
    // The store's page offers only weeks this store has results for; the stores league and the Items list offer every week loaded.
    val calendar = remember(sub, history, weekOptions) {
        val mine = if (sub == SalesSub.Store && history != null) weekOptions.filter { w -> history.any { sameWeek(it, w) } } else weekOptions
        mine.ifEmpty { weekOptions }
    }
    val periods = remember(calendar) { availablePeriods(calendar) }
    LaunchedEffect(periods, period) { if (periods.isNotEmpty() && period !in periods) period = PeriodKey.Week }
    val periodWeeks = remember(period, calendar, s.week, from, to) { resolvePeriod(period, calendar, s.week, from, to) }
    val weekPicks = calendar.map { weekKey(it).toString() to weekOption(it) }

    Column(Modifier.fillMaxSize().onGloballyPositioned { viewTop = it.positionInRoot().y }.verticalScroll(scroll).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        val tabs = buildList {
            add(SalesSub.Store to if (seesAll && !isAdmin) "Store" else "My store")
            add(SalesSub.Items to "Items"); add(SalesSub.Item to "Scan item")
            if (seesAll) add(SalesSub.All to "All stores")
            if (isAdmin) add(SalesSub.Upload to "Upload")
        }
        // The bar says Sales: the area's own tabs come first, then one line on what this is (the store), then the choices.
        Segmented(tabs, sub, { sub = it }, shelf = true)
        ScreenLead(store?.name ?: "", detail = if (store != null) "How the week went, how you rank, and where to act." else "Weekly results from head office.")
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
            if ((stores.size > 1 || seesAll) && sub != SalesSub.All && sub != SalesSub.Upload) {
                Picker("Store", stores.map { it.id to it.name }, s.storeId, { id -> vm.setStore(id); prefs.edit().putString(STORE_KEY, id).apply() }, Modifier.fillMaxWidth())
            }
            if (ranged && periods.size > 1) Picker("Period", periods.map { it.name to it.label }, period.name, { period = PeriodKey.valueOf(it) }, Modifier.fillMaxWidth())
            if (ranged && period == PeriodKey.Custom && weekOptions.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Picker("From", weekPicks, (from ?: weekKey(periodWeeks.firstOrNull() ?: weekOptions[0])).toString(), { from = it.toInt() }, Modifier.weight(1f))
                    Picker("To", weekPicks, (to ?: weekKey(periodWeeks.lastOrNull() ?: weekOptions[0])).toString(), { to = it.toInt() }, Modifier.weight(1f))
                }
            }
            if (sub != SalesSub.Upload && sub != SalesSub.Item && weekOptions.isNotEmpty() && (!ranged || period == PeriodKey.Week)) {
                Picker("Week", weekPicks, s.week?.let { weekKey(it).toString() } ?: "", { k -> weekOptions.firstOrNull { weekKey(it).toString() == k }?.let(vm::setWeek) }, Modifier.fillMaxWidth())
            }
        }

        val week = s.week
        when {
            sub == SalesSub.Upload && isAdmin -> Scoped("upload") { SalesUploadScreen(access.email, s.allStores, onLoaded = vm::retry, onMessage = onMessage, vm = hiltViewModel()) }
            s.weeks.failed || s.history.failed -> StateBlock("Could not load sales", "Check your connection and try again.", error = true, onRetry = vm::retry)
            s.weeks.loading || (sub != SalesSub.All && s.history.loading) -> LoadingBlock()
            sub == SalesSub.Item && s.storeId.isNotEmpty() -> Scoped("item") {
                SalesItemScreen(s.storeId, itemCode, onOrder = onOrder?.let { o -> { vendor, item -> o(OrderJump(s.storeId, vendor, item)) } }, onMessage = onMessage, vm = hiltViewModel())
            }
            weekOptions.isEmpty() -> StateBlock("No sales loaded yet", if (isAdmin) "Open the Upload view and add this week’s reports." else "Head office loads the weekly reports. They will appear here once they do.")
            week == null -> Unit
            sub == SalesSub.All && seesAll -> Scoped("all") { SalesLeagueScreen(periodWeeks, s.allStores, vm = hiltViewModel()) }
            sub == SalesSub.Items -> Scoped("items") {
                SalesItemsScreen(s.storeId, week, toTop, onOrder = onOrder?.let { o -> { vendor, item -> o(OrderJump(s.storeId, vendor, item)) } }, onTrend = { code -> itemCode = code; sub = SalesSub.Item }, vm = hiltViewModel())
            }
            periodWeeks.isEmpty() -> StateBlock("No weeks to show for ${period.label.lowercase()}", "Choose another period.")
            else -> MyStore(vm, s.storeId, periodWeeks, calendar, history.orEmpty()) { w -> vm.setWeek(w); period = PeriodKey.Week }
        }
    }
}

private fun pct1(f: Double) = "${jsFixed(f * 100, 1)}%"

@Composable
private fun MyStore(vm: SalesViewModel, storeId: String, weeks: List<WeekDates>, allWeeks: List<WeekDates>, history: List<StoreWeek>, onWeek: (WeekRef) -> Unit) {
    LaunchedEffect(storeId, weeks) { vm.loadExtras(storeId, weeks) }
    val x by vm.extras.collectAsState()
    var metric by remember(storeId, weeks) { mutableStateOf<RankMetric?>(null) }
    var dayIdx by remember(storeId, weeks) { mutableStateOf<Int?>(null) }
    val single = weeks.size == 1
    val last = weeks.last()

    val rows = remember(history, weeks) { history.filter { h -> weeks.any { sameWeek(it, h) } } }
    val cur = remember(rows) { combineWeeks(rows) }
    val missing = weeks.size - rows.size
    // The same number of weeks straight before, compared only when the store has every week of both, so both totals cover the same weeks.
    val before = remember(single, missing, allWeeks, weeks, history) {
        if (single || missing > 0) null else {
            val prior = priorWeeks(allWeeks, weeks)
            val have = if (prior.isNotEmpty()) history.filter { h -> prior.any { sameWeek(it, h) } } else emptyList()
            if (prior.isNotEmpty() && have.size == prior.size) combineWeeks(have) else null
        }
    }
    // One week shows the latest weeks around it, so picking an earlier week never hides the later ones.
    val chartRows = if (single) history.takeLast(LAST) else rows
    if (cur == null) { StateBlock("No results for this store in ${periodText(weeks)}", "Pick another period, or wait for head office to load it."); return }

    val growth = change(cur.tySales, cur.lySales)
    val dayRows = x.days.data.orEmpty()
    val bestDay = dayRows.reduceOrNull { a, b -> if (b.ty > a.ty) b else a }
    val gpPts = (cur.gpTy - cur.gpLy) * 100
    val (memPct, elsePct) = memberPct(cur)
    val lastRanks = x.ranks.data?.lastOrNull().orEmpty() // the latest week's place in each league
    val sales = lastRanks.firstOrNull { it.metric == RankMetric.Sales }
    val picked = metric ?: RankMetric.Sales
    val subText = if (single) (if (weeks[0].weekStart.isNotEmpty()) rangeText(weeks[0].weekStart, weeks[0].weekEnd) else weekLabel(weeks[0])) else periodText(weeks)
    val chain = x.chain.data

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        Note(
            "${periodText(weeks)}: sales " + (if (growth == null) "have no last-year figure to compare with" else "are ${pctText(growth)} on the same ${if (single) "week" else "weeks"} last year") +
                (if (before != null) ", ${pctText(change(cur.tySales, before.tySales))} on the ${weeks.size} weeks before" else "") +
                (if (sales != null) ", ${rankText(sales)} stores for sales${if (single) "" else " in ${weekLabel(last)}"}" else "") +
                (if (bestDay != null) ". Best day: ${WEEKDAYS[bestDay.weekday - 1]}." else ".") +
                (if (missing > 0) " $missing of these weeks have no results for this store." else ""),
        )

        Kpis {
            val m = Modifier.weight(1f)
            StatTile("Sales", money2(cur.tySales), "Last year ${money2(cur.lySales)}", m) { Delta(growth) }
            StatTile("Sales made", localeNum(cur.tyTrans), "Last year ${localeNum(cur.lyTrans)}", m) { Delta(change(cur.tyTrans.toDouble(), cur.lyTrans.toDouble())) }
            StatTile("Average sale", money2(avgSale(cur)), "Last year ${money2(avgSaleLy(cur))}", m) { Delta(change(avgSale(cur), avgSaleLy(cur))) }
            StatTile("Items per sale", if (cur.basket != 0.0) jsFixed(cur.basket, 2) else "n/a", chain?.let { "Chain average ${jsFixed(it.avgBasket, 2)}" }, m)
            StatTile("Members", "$memPct%", "of sales", m)
            StatTile("Margin", if (cur.gpTy != 0.0) pct1(cur.gpTy) else "n/a", if (cur.gpLy != 0.0) "${if (gpPts >= 0) "+" else "−"}${jsFixed(abs(gpPts), 1)} points on last year" else null, m)
        }

        ChartCard(
            "Week by week", if (single) "This year beside the same week last year. Press a week to open it." else "This year beside the same week last year. Press a week to open just that week.",
            TableData(listOf("Week", "Sales", "Last year", "Change", "Sales made", "Average sale"), chartRows.reversed().map { h -> listOf(weekLabel(h), money2(h.tySales), money2(h.lySales), pctText(change(h.tySales, h.lySales)), localeNum(h.tyTrans), money2(avgSale(h))) }),
            legend = { Legend(listOf(VizTone.Ty to "This year", VizTone.Ly to "Same week last year")) },
        ) {
            ColumnChart(
                chartRows.map { "W${it.week}" },
                listOf(ColumnSeries("This year", VizTone.Ty, chartRows.map { it.tySales }), ColumnSeries("Last year", VizTone.Ly, chartRows.map { it.lySales })),
                ::money2, "Weekly sales, this year and last year",
                selected = if (single) chartRows.indexOfFirst { sameWeek(it, weeks[0]) } else -1,
                onSelect = { i -> onWeek(Wk(chartRows[i].fy, chartRows[i].week)) },
            )
        }

        ChartCard(
            "Day by day", subText,
            TableData(listOf("Day", "Sales", "Last year", "Change"), dayRows.map { d -> listOf(WEEKDAYS[d.weekday - 1], money2(d.ty), money2(d.ly), pctText(change(d.ty, d.ly))) }),
            legend = { Legend(listOf(VizTone.Ty to "This year", VizTone.Ly to "Same day last year")) },
        ) {
            when {
                x.days.loading -> LoadingRows()
                dayRows.isEmpty() -> Muted("No daily figures for ${if (single) "this week" else "these weeks"} yet.", Modifier.padding(vertical = HswSize.spaceLg))
                else -> {
                    ColumnChart(
                        WEEKDAYS,
                        listOf(
                            ColumnSeries("This year", VizTone.Ty, WEEKDAYS.indices.map { i -> dayRows.firstOrNull { it.weekday == i + 1 }?.ty ?: 0.0 }),
                            ColumnSeries("Last year", VizTone.Ly, WEEKDAYS.indices.map { i -> dayRows.firstOrNull { it.weekday == i + 1 }?.ly ?: 0.0 }),
                        ),
                        // Week by week is the screen's main chart; this one is a step smaller.
                        ::money2, "Daily sales, this year and last year", selected = dayIdx, onSelect = { i -> dayIdx = if (dayIdx == i) null else i }, height = 176.dp,
                    )
                    dayIdx?.let { i -> dayRows.firstOrNull { it.weekday == i + 1 }?.let { d -> VizPick { Text("${WEEKDAYS[i]}: ", style = MaterialTheme.typography.bodySmall); Delta(change(d.ty, d.ly), "on the same day last year") } } }
                }
            }
        }

        ChartCard(
            "Member sales", if (single) "Share of the week’s sales" else "Share of the period’s sales",
            TableData(listOf("", "Sales", "Share"), listOf(listOf("Members", money2(cur.memberSales), "$memPct%"), listOf("Everyone else", money2(maxOf(0.0, cur.tySales - cur.memberSales)), "$elsePct%"))),
        ) {
            Donut(
                listOf(DonutPart("m", "Members", cur.memberSales, VizTone.Ty), DonutPart("n", "Everyone else", maxOf(0.0, cur.tySales - cur.memberSales), VizTone.Ly)),
                "$memPct%", "members", ::money2,
            )
        }

        VizCard {
            SectionHead("How you rank", if (single) "Your place among the stores trading this week. Press a line to read it." else "Your place among the stores trading each week of the period. Pick a measure to see it week by week.")
            if (!single && lastRanks.isNotEmpty()) {
                Picker("Measure", RANK_METRICS.filter { m -> lastRanks.any { it.metric == m } }.map { it.key to it.label }, picked.key, { k -> metric = RankMetric.of(k) })
            }
            when {
                x.ranks.loading -> LoadingRows()
                lastRanks.isEmpty() -> Muted("Ranks appear once ${if (single) "the week’s" else "the weeks’"} results are loaded for every store.", Modifier.padding(vertical = HswSize.spaceLg))
                single -> {
                    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                        lastRanks.forEach { r -> Meter(r.rank, r.of, r.metric.label, rankText(r), metric == r.metric) { metric = if (metric == r.metric) null else r.metric } }
                    }
                    metric?.let { m -> lastRanks.firstOrNull { it.metric == m } }?.let { r ->
                        VizPick { Text("${r.metric.label}: ${rankText(r)}. " + if (r.rank == 1) "Top of the chain." else "${r.of - r.rank} stores are behind you.", style = MaterialTheme.typography.bodySmall) }
                    }
                }
                else -> VizTable(TableData(listOf("Week", picked.label), weeks.mapIndexed { i, w -> w to x.ranks.data?.getOrNull(i)?.firstOrNull { it.metric == picked } }.reversed().map { (w, r) -> listOf(weekLabel(w), r?.let(::rankText) ?: "not ranked") }))
            }
        }

        if (chain != null) ChartCard(
            "You and the average store", "Across ${chain.stores} stores${if (single) " this week" else ", added up over these weeks"}",
            TableData(listOf("", "You", "Average store"), listOf(
                listOf("Sales", money2(cur.tySales), money2(chain.avgStoreSales)),
                listOf("Margin", pct1(cur.gpTy), pct1(chain.avgGp)),
                listOf("Items per sale", jsFixed(cur.basket, 2), jsFixed(chain.avgBasket, 2)),
            )),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                VsBars("Sales", cur.tySales, chain.avgStoreSales, ::money2)
                VsBars("Margin", cur.gpTy, chain.avgGp, ::pct1)
                VsBars("Items per sale", cur.basket, chain.avgBasket) { jsFixed(it, 2) }
            }
        }
    }
}

/** You beside the average store, for one measure. */
@Composable
private fun VsBars(label: String, you: Double, avg: Double, fmt: (Double) -> String) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(label, color = HswColor.ink2, style = MaterialTheme.typography.labelMedium)
        BarList(listOf(BarRow("you", "You", you, fmt(you)), BarRow("avg", "Average store", avg, fmt(avg), tone = VizTone.Ly)), tone = VizTone.Ty)
    }
}

/** A short loading line inside a card (the web Loading rows={2}). */
@Composable
internal fun LoadingRows() = Muted("Loading…", Modifier.fillMaxWidth().padding(vertical = HswSize.spaceLg))
