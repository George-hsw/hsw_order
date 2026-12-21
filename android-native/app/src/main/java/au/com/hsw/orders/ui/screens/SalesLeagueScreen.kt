package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.RankMetric
import au.com.hsw.orders.domain.StoreWeek
import au.com.hsw.orders.domain.WeekDates
import au.com.hsw.orders.domain.avgSale
import au.com.hsw.orders.domain.change
import au.com.hsw.orders.domain.combineLeague
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.localeNum
import au.com.hsw.orders.domain.memberShare
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.ordinal
import au.com.hsw.orders.domain.pctText
import au.com.hsw.orders.domain.periodText
import au.com.hsw.orders.domain.weekKey
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

// Head office only: every store side by side for the period (one week or several, added up). Stores never get this view; they see their own
// rank. The web app's src/SalesLeague.tsx.

private val METRICS = listOf(RankMetric.Sales, RankMetric.Growth, RankMetric.Sqm, RankMetric.AvgSale, RankMetric.Basket, RankMetric.MemberShare, RankMetric.Gp)

private fun nz(v: Double): Double? = if (v == 0.0 || v.isNaN()) null else v // JavaScript's `v || null`
private fun value(m: RankMetric, w: StoreWeek): Double? = when (m) {
    RankMetric.Sales -> w.tySales
    RankMetric.Growth -> change(w.tySales, w.lySales)
    RankMetric.Sqm -> if (w.retailSqm > 0) w.tySales / w.retailSqm else null
    RankMetric.AvgSale -> nz(avgSale(w))
    RankMetric.Basket -> nz(w.basket)
    RankMetric.MemberShare -> if (w.tySales > 0) memberShare(w) else null
    RankMetric.Gp -> nz(w.gpTy)
}
private fun text(m: RankMetric, v: Double) = when (m) {
    RankMetric.Sales, RankMetric.AvgSale -> money2(v)
    RankMetric.Sqm -> "${money2(v)} per m²"
    RankMetric.Growth -> pctText(v)
    RankMetric.Basket -> jsFixed(v, 2)
    else -> "${jsFixed(v * 100, 1)}%"
}
private fun trades(r: StoreWeek) = r.coFran != "Closed" && r.coFran != "eShop"

@HiltViewModel
class SalesLeagueViewModel @Inject constructor(private val repo: SalesRepository) : ViewModel() {
    private val _league = MutableStateFlow(Async<List<StoreWeek>>())
    val league = _league.asStateFlow()
    private var key = ""
    private var job: Job? = null

    fun load(weeks: List<WeekDates>, force: Boolean = false) {
        val k = weeks.joinToString(",") { weekKey(it).toString() }
        if (k == key && !force) return
        key = k
        job?.cancel()
        if (weeks.isEmpty()) { _league.value = Async(null, false); return }
        _league.value = Async()
        job = viewModelScope.launch {
            _league.value = try { Async(combineLeague(weeks.map { w -> async { repo.league(w) } }.awaitAll()), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
        }
    }
}

private data class Ranked(val r: StoreWeek, val v: Double)

@Composable
fun SalesLeagueScreen(weeks: List<WeekDates>, stores: List<StoreRow>, vm: SalesLeagueViewModel) {
    LaunchedEffect(weeks) { vm.load(weeks) }
    val league by vm.league.collectAsState()
    var metric by rememberSaveable { mutableStateOf(RankMetric.Sales) }
    var pick by rememberSaveable { mutableStateOf<String?>(null) }
    var group by rememberSaveable { mutableStateOf<String?>(null) }
    var state by rememberSaveable { mutableStateOf("") }
    val all = league.data.orEmpty()
    val states = remember(all) { all.map { it.state }.filter { it.isNotEmpty() }.distinct().sorted() }
    val rows = remember(all, state) { if (state.isNotEmpty()) all.filter { it.state == state } else all }
    val trading = remember(rows) { rows.filter { trades(it) && it.tySales > 0 } }
    val bars = remember(trading, metric) { trading.mapNotNull { r -> value(metric, r)?.let { Ranked(r, it) } }.sortedByDescending { it.v } }
    val names = remember(stores) { stores.associate { it.id to it.name } }

    if (league.loading) { LoadingBlock(); return }
    if (league.failed) { StateBlock("Could not load the stores", error = true, onRetry = { vm.load(weeks, force = true) }); return }
    if (all.isEmpty()) { StateBlock("No store results for ${periodText(weeks)}"); return }

    fun sum(f: (StoreWeek) -> Double, filter: (StoreWeek) -> Boolean = { true }) = trading.filter(filter).fold(0.0) { a, w -> a + f(w) }
    val company = sum({ it.tySales }) { it.coFran == "Company" }
    val fran = sum({ it.tySales }) { it.coFran == "Franchised" }
    val total = sum({ it.tySales })
    val totalLy = sum({ it.lySales })
    val sel = bars.firstOrNull { it.r.storeName == pick }
    val shown = if (group != null) bars.filter { it.r.coFran == group } else bars

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        VizPick {
            FlowRow(verticalArrangement = Arrangement.Center) {
                Text("${trading.size} stores traded${if (state.isNotEmpty()) " in $state" else ""} over ${periodText(weeks)}: ${money2(total)}, ", style = MaterialTheme.typography.bodyMedium.tabular())
                Delta(change(total, totalLy), "on last year")
            }
        }
        if (states.size > 1) Picker("State", listOf("" to "All states") + states.map { it to it }, state, { state = it; pick = null })

        ChartCard(
            "Stores ranked", "${metric.label}. Press a store to read it.",
            TableData(listOf("Rank", "Store", metric.label, "Sales", "Last year"), shown.mapIndexed { i, b -> listOf((i + 1).toString(), b.r.storeName, text(metric, b.v), money2(b.r.tySales), money2(b.r.lySales)) }),
            legend = if (metric == RankMetric.Sales) ({ Legend(listOf(VizTone.Ty to "This year (the line marks last year)")) }) else null,
            actions = { Picker("Measure", METRICS.map { it.key to it.label }, metric.key, { k -> RankMetric.of(k)?.let { metric = it }; pick = null }) },
        ) {
            BarList(
                shown.map { b ->
                    BarRow(b.r.storeName, b.r.storeName, maxOf(0.0, b.v), text(metric, b.v), sub = if (b.r.storeId != null && names.containsKey(b.r.storeId)) null else "no login here",
                        compare = if (metric == RankMetric.Sales) b.r.lySales else null)
                },
                pick, { k -> pick = if (pick == k) null else k },
            )
            sel?.let { b ->
                VizPick {
                    FlowRow(verticalArrangement = Arrangement.Center) {
                        Text("${b.r.storeName}: ${ordinal(bars.indexOf(b) + 1)} of ${bars.size} for ${metric.label.lowercase()}. Sales ${money2(b.r.tySales)}, ", style = MaterialTheme.typography.bodySmall)
                        Delta(change(b.r.tySales, b.r.lySales), "on last year")
                    }
                }
            }
        }

        ChartCard(
            "Company and franchise", "Share of the period’s sales. Press a part to filter the list.",
            TableData(listOf("", "Stores", "Sales"), listOf(
                listOf("Company", trading.count { it.coFran == "Company" }.toString(), money2(company)),
                listOf("Franchised", trading.count { it.coFran == "Franchised" }.toString(), money2(fran)),
            )),
        ) {
            Donut(
                listOf(DonutPart("Company", "Company", company, VizTone.Ty), DonutPart("Franchised", "Franchised", fran, VizTone.Ly)), money2(total), "all stores", ::money2,
                selected = group, onSelect = { k -> group = if (group == k) null else k },
            )
        }

        VizCard {
            SectionHead("Every store", "Including closed stores and the eShop, which stores never see.")
            VizTable(TableData(
                listOf("Store", "Type", "Sales", "Last year", "Change", "Sales made"),
                rows.map { r -> listOf(r.storeName, r.coFran, money2(r.tySales), money2(r.lySales), pctText(change(r.tySales, r.lySales)), localeNum(r.tyTrans)) },
            ))
        }
    }
}
