package au.com.hsw.orders.domain

import au.com.hsw.orders.data.StockRow
import kotlinx.serialization.Serializable
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.sqrt

// The suggested order (the web app's src/lib/suggest.ts) and the order insights it rests on (src/lib/insights.ts). Plain rules: the same
// numbers always give the same answer, and every line carries the working that produced it. Keep both in step with the web app.

object Demand {
    const val RECENT_WEEKS = 5
    const val LONG_WEEKS = 13
    const val RECENT_WEIGHT = 0.6
    const val CAP_K = 2.5
    const val CAP_FLOOR = 3.0
    const val TREND_WEEKS = 4
    const val TREND_MIN = 0.4
    const val TREND_MAX = 1.3
}
/** Below this many units a week an item is a slow seller: it is suggested only when it is out of stock. */
const val SLOW_RATE = 0.5
/** A suggestion whose minimum order lasts longer than this many weeks of sales is left for the person to decide. */
const val MAX_MOQ_WEEKS = 26
/** Safety stock: only for an item with at least this many weeks of sales, never more than this share of rate x cover. */
const val SAFETY_MIN_WEEKS = 8
const val SAFETY_MAX_SHARE = 0.5

private fun mean(a: List<Double>) = if (a.isEmpty()) 0.0 else a.sum() / a.size
private fun clamp(x: Double, lo: Double, hi: Double) = minOf(hi, maxOf(lo, x))
private fun weeksWord(n: Int) = if (n == 1) "week" else "weeks"

data class DemandRate(val rate: Double, val recent: Double, val long: Double, val trend: Double)

/** Units a week this item is expected to sell: recent and longer view, one-week spikes capped, scaled by how the whole store is trending. */
fun demandOf(series: List<Double>, storeUnits: List<Double>): DemandRate {
    val s = series.takeLast(Demand.LONG_WEEKS)
    val store = storeUnits.takeLast(Demand.LONG_WEEKS)
    val ceiling = maxOf(Demand.CAP_K * mean(s), Demand.CAP_FLOOR)
    val c = s.map { minOf(it, ceiling) }
    val recent = mean(c.takeLast(Demand.RECENT_WEEKS))
    val long = mean(c)
    val storeMean = mean(store).let { if (it == 0.0) 1.0 else it }
    val trend = clamp(mean(store.takeLast(Demand.TREND_WEEKS)) / storeMean, Demand.TREND_MIN, Demand.TREND_MAX)
    return DemandRate((Demand.RECENT_WEIGHT * recent + (1 - Demand.RECENT_WEIGHT) * long) * trend, recent, long, trend)
}

/** Safety stock in units: z x the spread of capped weekly sales x the square root of the cover weeks, never more than half of rate x cover. */
fun safetyOf(series: List<Double>, rate: Double, weeks: Int, z: Double): Double {
    val s = series.takeLast(Demand.LONG_WEEKS)
    if (!(z > 0) || s.size < SAFETY_MIN_WEEKS || rate < SLOW_RATE || weeks <= 0) return 0.0
    val ceiling = maxOf(Demand.CAP_K * mean(s), Demand.CAP_FLOOR)
    val c = s.map { minOf(it, ceiling) }
    val m = mean(c)
    val sd = sqrt(c.sumOf { (it - m) * (it - m) } / (c.size - 1))
    return minOf(z * sd * sqrt(weeks.toDouble()), SAFETY_MAX_SHARE * rate * weeks)
}

/** What one vendor needs ordering at one store, added up by the database with the same rules. */
@Serializable
data class OrderNeed(
    @kotlinx.serialization.SerialName("store_id") val storeId: String,
    @kotlinx.serialization.SerialName("vendor_no") val vendorNo: String,
    val items: Int = 0, val units: Double = 0.0, val cost: Double = 0.0, val held: Int = 0, val customers: Int = 0,
)

data class SuggestIn(
    val series: List<Double>, // units sold in each loaded week, oldest first
    val storeUnits: List<Double>, // the whole store's units in those weeks
    val inventory: Double,
    val onOrder: Double, // on a purchase order already
    val transferIn: Double,
    val inOrder: Double, // already in this order
    val waiting: Double, // units customers are waiting on
    val moq: Double,
    val weeks: Int, // weeks of stock the store aims to hold
    val safetyZ: Double = 0.0,
)

data class Suggestion(
    val rate: Double, val recent: Double, val long: Double, val trend: Double,
    val buffer: Double,
    val qty: Double, // what to order, in multiples of the MOQ; 0 = nothing needed
    val fill: Boolean,
    val hold: Boolean, // the MOQ lasts too long: shown, never filled in
    val have: Double,
    val need: Double,
    val inventory: Double,
    val onOrder: Double,
    val sold: Double,
    val soldWeeks: Int,
    val why: String,
    val brief: String,
)

/** One item at one store. The quantity is only ever a suggestion: nothing is ordered until the person says so. */
fun suggestLine(i: SuggestIn): Suggestion {
    val d = demandOf(i.series, i.storeUnits)
    val have = maxOf(0.0, i.inventory) + maxOf(0.0, i.onOrder) + maxOf(0.0, i.transferIn) + maxOf(0.0, i.inOrder)
    val units = i.series.sum()
    val step = maxOf(1L, Math.round(if (i.moq == 0.0 || i.moq.isNaN()) 1.0 else i.moq)).toDouble()
    val slow = d.rate < SLOW_RATE
    val buffer = if (slow) 0.0 else safetyOf(i.series, d.rate, i.weeks, i.safetyZ)
    val wanted = if (slow) (if (have - i.waiting <= 0 && units >= 2) 1.0 else 0.0) + i.waiting else d.rate * i.weeks + buffer + i.waiting
    val need = wanted - have
    val qty = if (need > 0) ceil(need / step) * step else 0.0
    val hold = qty > 0 && d.rate > 0 && qty / d.rate > MAX_MOQ_WEEKS
    val inventory = maxOf(0.0, i.inventory)
    val onOrder = maxOf(0.0, i.onOrder) + maxOf(0.0, i.transferIn) + maxOf(0.0, i.inOrder)
    val soldWeeks = minOf(i.series.size, Demand.LONG_WEEKS)
    val sold = i.series.takeLast(Demand.LONG_WEEKS).sum()
    val facts = "In stock ${jsNum(inventory)}, sold ${jsNum(sold)} in the last $soldWeeks ${weeksWord(soldWeeks)}, on order ${jsNum(onOrder)}"
    val parts = buildList {
        if (i.inOrder > 0) add("${jsNum(i.inOrder)} in this order")
        if (i.onOrder > 0) add("${jsNum(i.onOrder)} on a purchase order")
        if (i.transferIn > 0) add("${jsNum(i.transferIn)} coming in a transfer")
    }
    val working = listOf(
        "$facts.",
        if (onOrder > 0) "On order is ${parts.joinToString(" + ")}, so it is not ordered twice." else "",
        if (i.waiting > 0) "${jsNum(i.waiting)} wanted by customers." else "",
        if (slow) "A slow seller, so it is suggested only when it is out."
        else "To hold ${i.weeks} ${weeksWord(i.weeks)} of sales${if (buffer > 0) ", plus ${jsNum(ceil(buffer))} spare because its sales are uneven," else ""} it needs ${jsNum(ceil(wanted))}; it has ${jsNum(have)}.",
        if (qty > 0) "Order ${jsNum(qty)}${if (step > 1) " (MOQ ${jsNum(step)})" else ""}." else if (need > 0) "" else "Nothing needed.",
        if (hold) "One MOQ lasts about ${Math.round(qty / d.rate)} weeks of sales, so it is your call." else "",
    ).filter { it.isNotEmpty() }.joinToString(" ")
    val brief = "$facts${if (i.waiting > 0) ", ${jsNum(i.waiting)} for customers" else ""}"
    return Suggestion(d.rate, d.recent, d.long, d.trend, buffer, qty, qty > 0 && !hold, hold, have, maxOf(0.0, need), inventory, onOrder, sold, soldWeeks, working, brief)
}

/** Holds: a store must always have at least `min`. Counts stock and what is coming, rounds up to the MOQ. 0 at or above the minimum. */
fun holdQty(min: Double, have: Double, moq: Double): Double {
    val need = min - maxOf(0.0, have)
    if (need <= 0) return 0.0
    val step = maxOf(1L, Math.round(if (moq == 0.0 || moq.isNaN()) 1.0 else moq)).toDouble()
    return ceil(need / step) * step
}

/** A push asks the store to order `asked`; what is already coming counts towards it (stock on the shelf does not). */
fun pushQty(asked: Double, comingIn: Double): Double = maxOf(0.0, asked - maxOf(0.0, comingIn))

// ---------- Insights (insights.ts) ----------

/** Insights wait for this many weeks of item sales. */
const val MIN_WEEKS = 4
/** How many recent weeks the rate is worked over. */
const val RATE_WEEKS = 13
/** How many recent weeks are loaded, so the Sold column can follow the Hold choice past 13 weeks. */
const val HISTORY_WEEKS = 26
/** Weeks of stock a store aims to hold when it has not chosen its own target. */
const val DEFAULT_COVER = 12
/** The smallest Hold choice. */
const val MIN_COVER = 8

/** The Hold choices: 8 weeks, then every 4, ending on the last week of item sales loaded. */
fun coverChoices(loadedWeeks: Int): List<Int> {
    val top = if (loadedWeeks > 0) minOf(loadedWeeks, HISTORY_WEEKS) else DEFAULT_COVER
    val out = mutableListOf<Int>()
    var w = MIN_COVER
    while (w < top) { out.add(w); w += 4 }
    return out + top
}

/** The choice a saved target counts as: the first one at or above it, else the last. */
fun coverFor(saved: Int, loadedWeeks: Int): Int {
    val choices = coverChoices(loadedWeeks)
    return choices.firstOrNull { it >= saved } ?: choices.last()
}

/** Units sold a week at one store, per item, over the weeks loaded (oldest first). */
@Serializable
data class Rates(
    val weeks: Int,
    val perWeek: Map<String, Double>,
    val series: Map<String, List<Double>>? = null,
    val storeUnits: List<Double>? = null,
    val history: Map<String, List<Double>>? = null, // up to HISTORY_WEEKS weeks, oldest first
)

/** How many weeks of item sales are loaded, up to HISTORY_WEEKS. */
fun loadedWeeksOf(r: Rates?): Int = maxOf(r?.weeks ?: 0, r?.history?.values?.firstOrNull()?.size ?: 0)

data class RateRow(val itemCode: String, val qty: Double, val wk: Int)

/** Work out the weekly rates from item-week rows. */
fun ratesFrom(rows: List<RateRow>): Rates {
    val all = rows.map { it.wk }.distinct().sorted()
    val wks = all.takeLast(RATE_WEEKS)
    val weeks = wks.size
    val at = wks.withIndex().associate { (i, w) -> w to i }
    val histAt = all.withIndex().associate { (i, w) -> w to i }
    val series = LinkedHashMap<String, DoubleArray>()
    val storeUnits = DoubleArray(weeks)
    val history = LinkedHashMap<String, DoubleArray>()
    for (r in rows) {
        val q = maxOf(0.0, if (r.qty.isNaN()) 0.0 else r.qty)
        history.getOrPut(r.itemCode) { DoubleArray(all.size) }[histAt.getValue(r.wk)] += q
        val i = at[r.wk] ?: continue
        series.getOrPut(r.itemCode) { DoubleArray(weeks) }[i] += q
        storeUnits[i] += q
    }
    val perWeek = LinkedHashMap<String, Double>()
    if (weeks > 0) for ((code, s) in series) perWeek[code] = s.sum() / weeks
    return Rates(weeks, perWeek, series.mapValues { it.value.toList() }, storeUnits.toList(), history.mapValues { it.value.toList() })
}

data class StockInsight(val rate: Double, val have: Double, val cover: Double?, val low: Boolean, val suggest: Double)

/** One item at one store. inOrder: what is already in this store's open order for the item. */
fun stockInsight(stock: StockRow?, rate: Double, target: Int, moq: Double, inOrder: Double = 0.0): StockInsight {
    val have = maxOf(0.0, stock?.inventory ?: 0.0) + maxOf(0.0, stock?.qtyOnPo ?: 0.0) + maxOf(0.0, stock?.transferIn ?: 0.0) + maxOf(0.0, inOrder)
    val r = maxOf(0.0, rate)
    val cover = if (r > 0) have / r else null
    val step = maxOf(1L, Math.round(if (moq == 0.0 || moq.isNaN()) 1.0 else moq)).toDouble()
    val need = target * r - have
    val suggest = if (need > 0) ceil(need / step) * step else 0.0
    return StockInsight(r, have, cover, cover != null && cover < target, suggest)
}

private fun weeksOf(n: Int) = "$n ${weeksWord(n)}"

/** Whole weeks only: a store reads "2 weeks", never "1.7". */
fun coverText(weeks: Double?): String = when {
    weeks == null -> "not selling"
    weeks == 0.0 -> "no stock left"
    weeks >= 52 -> "over a year of stock"
    weeks < 1 -> "under 1 week of stock"
    else -> "${weeksOf(floor(weeks).toInt())} of stock"
}

/** Why an item is flagged Low, in the same words as the suggested order. */
fun lowWhy(inventory: Double, onOrder: Double, sold: Double, weeks: Int, cover: Double?, target: Int): String {
    val lasts = when {
        cover == null -> "It is not selling"
        cover == 0.0 -> "Nothing is left"
        cover < 1 -> "That lasts under 1 week"
        else -> "That lasts ${weeksOf(floor(cover).toInt())}"
    }
    return "In stock ${jsNum(maxOf(0.0, inventory))}, sold ${jsNum(sold)} in the last ${weeksOf(weeks)}, on order ${jsNum(onOrder)}. $lasts, and this store aims to hold ${weeksOf(target)}."
}

/** The short label on a Low item: how long its stock lasts, in whole weeks. */
fun lowLabel(cover: Double?): String = when {
    cover == null -> "Low"
    cover == 0.0 -> "Low, out of stock"
    cover < 1 -> "Low, under 1 week left"
    else -> "Low, ${weeksOf(floor(cover).toInt())} left"
}
