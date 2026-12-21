package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.StockRow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.math.RoundingMode
import java.text.NumberFormat
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.pow

// What the Sales area shows, and the plain rules behind it: the web app's src/lib/sales/model.ts and src/lib/forecast.ts, line for line,
// with niceMax from src/Charts.tsx. No network here, so it is all unit-tested. Keep them in step.

interface WeekRef { val fy: Int; val week: Int } // fy is the financial year's end year: 2027 is FY27
data class Wk(override val fy: Int, override val week: Int) : WeekRef

fun weekKey(w: WeekRef) = w.fy * 100 + w.week
fun sameWeek(a: WeekRef?, b: WeekRef?) = a != null && b != null && weekKey(a) == weekKey(b)
fun weekLabel(w: WeekRef) = "FY${w.fy.toString().takeLast(2)} week ${w.week}"

/** One store's results for one week, this year beside the same week last year. */
@Serializable
data class StoreWeek(
    override val fy: Int,
    override val week: Int,
    @SerialName("store_id") val storeId: String? = null, // null for the eShop and for stores that have closed: only head office sees those rows
    @SerialName("store_name") val storeName: String = "",
    @SerialName("co_fran") val coFran: String = "", // Company, Franchised, Closed
    val state: String = "",
    val region: String = "",
    @SerialName("centre_type") val centreType: String = "",
    @SerialName("retail_sqm") val retailSqm: Double = 0.0,
    @SerialName("ty_sales") val tySales: Double = 0.0,
    @SerialName("ly_sales") val lySales: Double = 0.0,
    @SerialName("ty_trans") val tyTrans: Long = 0,
    @SerialName("ly_trans") val lyTrans: Long = 0,
    @SerialName("member_sales") val memberSales: Double = 0.0,
    @SerialName("member_trans") val memberTrans: Long = 0,
    val stock: Double = 0.0,
    @SerialName("sys_sales") val sysSales: Double = 0.0, // shelving systems sales
    @SerialName("gp_ty") val gpTy: Double = 0.0, // margin as a fraction
    @SerialName("gp_ly") val gpLy: Double = 0.0,
    @SerialName("qty_sold") val qtySold: Long = 0,
    val basket: Double = 0.0, // items per sale
    @SerialName("l4l_adjust") val l4lAdjust: Double = 0.0,
) : WeekRef

/** weekday 1 = Monday ... 7 = Sunday */
@Serializable
data class StoreDay(override val fy: Int, override val week: Int, @SerialName("store_id") val storeId: String = "", val weekday: Int, val ty: Double = 0.0, val ly: Double = 0.0) : WeekRef

/** A loaded week with its Monday and Sunday (yyyy-mm-dd), or empty when the week came with no dates. */
@Serializable
data class WeekDates(override val fy: Int, override val week: Int, @SerialName("week_start") val weekStart: String = "", @SerialName("week_end") val weekEnd: String = "") : WeekRef

/** One item at one store for one week, with the chain's figures beside it and today's stock. */
@Serializable
data class ItemSale(
    @SerialName("item_code") val itemCode: String,
    val description: String = "",
    @SerialName("vendor_no") val vendorNo: String? = null,
    val division: String? = null,
    val qty: Double = 0.0,
    @SerialName("net_sales") val netSales: Double = 0.0,
    @SerialName("store_rank") val storeRank: Int = 0, // 1 is the best seller in the store; 0 means unranked
    @SerialName("group_qty") val groupQty: Double = 0.0, // the whole chain's units for the week
    @SerialName("group_net") val groupNet: Double = 0.0,
    @SerialName("stores_stocking") val storesStocking: Int = 0,
    @SerialName("business_rank") val businessRank: Int = 0, // company-wide rank
    @SerialName("potential_sales") val potentialSales: Double = 0.0, // what the chain could sell if every store stocked it at the average
    @SerialName("potential_loss") val potentialLoss: Double = 0.0, // the report's estimate of sales lost while the item was out of stock
    val inventory: Double = 0.0, // today's stock at this store, from NAV
    val moq: Double = 1.0,
)

enum class RankMetric(val key: String, val label: String) {
    Sales("sales", "Sales"), Growth("growth", "Growth on last year"), Sqm("sqm", "Sales per square metre"), AvgSale("avg_sale", "Average sale"),
    Basket("basket", "Items per sale"), MemberShare("member_share", "Member share of sales"), Gp("gp", "Margin");
    companion object { fun of(key: String) = entries.firstOrNull { it.key == key } }
}
val RANK_METRICS = RankMetric.entries.toList()

/** A store's position in a league of stores: the position and how many are in it, never anyone else's figures. */
data class RankRow(val metric: RankMetric, val rank: Int, val of: Int)

/** The chain's totals for a week. Only given when enough stores are in it that no single store can be read out of it. */
data class ChainWeek(val stores: Int, val tySales: Double, val lySales: Double, val avgStoreSales: Double, val avgGp: Double, val avgBasket: Double)

// ---------- numbers and wording ----------

/** Change from last year as a fraction: 0.05 is up 5%. Null when there is no last-year figure to compare with. */
fun change(ty: Double, ly: Double): Double? = if (ly > 0) (ty - ly) / ly else null

fun pctText(f: Double?, digits: Int = 1): String {
    if (f == null || !f.isFinite()) return "no comparison"
    val s = jsFixed(abs(f) * 100, digits)
    if (s.toDouble() == 0.0) return "$s%" // a change too small to show is no change: never "−0.0%"
    return "${if (f > 0) "+" else "−"}$s%"
}

private val MONEY2 = (NumberFormat.getNumberInstance(AU)).apply { minimumFractionDigits = 2; maximumFractionDigits = 2; roundingMode = RoundingMode.HALF_UP }
private val INT_AU = (NumberFormat.getNumberInstance(AU)).apply { maximumFractionDigits = 3; roundingMode = RoundingMode.HALF_UP }

/** Dollars and cents, never rounded to the dollar: 243.68 stays $243.68. */
fun money2(n: Double) = (if (n < 0) "−" else "") + "$" + MONEY2.format(abs(n))

/** A number as toLocaleString('en-AU') writes it: 12,900. */
fun localeNum(n: Number): String = INT_AU.format(n)

/** 12,900 as 13K and 1,250,000 as 1.3M, for chart axes. */
fun compact(n: Double): String {
    val a = abs(n)
    if (a >= 1e6) return jsFixed(n / 1e6, if (a >= 1e7) 0 else 1).removeSuffix(".0") + "M"
    if (a >= 1e4) return jsFixed(n / 1e3, 0) + "K"
    if (a >= 1e3) return jsFixed(n / 1e3, 1).removeSuffix(".0") + "K"
    return Math.round(n).toString()
}

fun ordinal(n: Int): String {
    val v = n % 100
    if (v in 11..13) return "${n}th"
    return n.toString() + (listOf("th", "st", "nd", "rd").getOrNull(n % 10) ?: "th")
}
fun rankText(r: RankRow) = "${ordinal(r.rank)} of ${r.of}"

fun memberShare(w: StoreWeek) = if (w.tySales > 0) minOf(1.0, maxOf(0.0, w.memberSales / w.tySales)) else 0.0
/** Members and everyone else as whole percentages that always add up to 100 (rounding each on its own can give 101). [0, 0] when nothing was sold. */
fun memberPct(w: StoreWeek): Pair<Int, Int> {
    if (!(w.tySales > 0)) return 0 to 0
    val m = Math.round(memberShare(w) * 100).toInt()
    return m to 100 - m
}
fun avgSale(w: StoreWeek) = if (w.tyTrans > 0) w.tySales / w.tyTrans else 0.0
fun avgSaleLy(w: StoreWeek) = if (w.lyTrans > 0) w.lySales / w.lyTrans else 0.0

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
/** "31 Aug to 6 Sep" from two yyyy-mm-dd dates. */
fun rangeText(start: String, end: String): String {
    fun f(d: String) = "${d.substring(8, 10).toInt()} ${MONTHS[d.substring(5, 7).toInt() - 1]}"
    return "${f(start)} to ${f(end)}"
}
val WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

// ---------- item flags: where to act ----------

enum class ItemFlag(val label: String, val help: String) {
    Out("Out of stock, losing sales", "No stock here, but this item has been selling. Consider ordering now."),
    NotSelling("In stock, not selling", "Stock on hand, nothing sold this week, while the chain sells it. Think twice before reordering."),
    Below("Selling below the chain average", "Sold, but less than the average store that stocks it. Check display, price and range."),
    Above("Selling above the chain average", "Selling faster than the average store that stocks it. Check you have enough cover."),
    Ok("No flag", ""),
}
val FLAGS = listOf(ItemFlag.Out, ItemFlag.NotSelling, ItemFlag.Below, ItemFlag.Above)

/** Units the average store that stocks this item sold in the week. */
fun chainAvg(i: ItemSale) = if (i.storesStocking > 0) i.groupQty / i.storesStocking else 0.0

/**
 * One flag per item, first rule that applies. These are plain, visible rules for the store to weigh, not a verdict: the numbers
 * always sit beside them. With a single week of data "not selling" is weak, so the screen says how many weeks it rests on.
 */
fun itemFlag(i: ItemSale): ItemFlag {
    val avg = chainAvg(i)
    if (i.inventory <= 0 && (i.qty > 0 || i.potentialLoss > 0 || avg > 0)) return ItemFlag.Out
    if (i.inventory > 0 && i.qty <= 0 && i.groupQty > 0) return ItemFlag.NotSelling
    if (avg >= 1 && i.qty > 0 && i.qty < avg) return ItemFlag.Below
    if (avg > 0 && i.qty > avg) return ItemFlag.Above
    return ItemFlag.Ok
}

fun flagCounts(items: List<ItemSale>): Map<ItemFlag, Int> {
    val out = ItemFlag.entries.associateWith { 0 }.toMutableMap()
    for (i in items) out[itemFlag(i)] = out.getValue(itemFlag(i)) + 1
    return out
}

enum class ItemKey(val of: (ItemSale) -> Double) { Qty({ it.qty }), NetSales({ it.netSales }), PotentialLoss({ it.potentialLoss }) }

/** The `n` items with the biggest value of `key`, biggest first, ignoring zeros. */
fun topBy(items: List<ItemSale>, key: ItemKey, n: Int): List<ItemSale> =
    items.filter { key.of(it) > 0 }.sortedWith { a, b -> key.of(b).compareTo(key.of(a)).takeIf { it != 0 } ?: localeCompare(a.itemCode, b.itemCode) }.take(n)

/** A NAV division code as words: HOME_DECOR -> Home decor. */
fun divisionLabel(d: String): String { val t = d.replace('_', ' ').trim().lowercase(); return if (t.isNotEmpty()) t[0].uppercase() + t.substring(1) else t }

/** '' = every vendor or division. `by` is Qty or NetSales. */
data class TopFilter(val n: Int = 20, val by: ItemKey = ItemKey.NetSales, val vendor: String = "", val division: String = "")
/** The best sellers after narrowing to one vendor and/or one division. */
fun topSellers(items: List<ItemSale>, f: TopFilter): List<ItemSale> =
    topBy(items.filter { (f.vendor.isEmpty() || it.vendorNo == f.vendor) && (f.division.isEmpty() || it.division == f.division) }, f.by, f.n)
/** The distinct non-empty values of one field, sorted, for a filter list. */
fun distinctOf(items: List<ItemSale>, key: (ItemSale) -> String?): List<String> = items.mapNotNull { key(it)?.takeIf { v -> v.isNotEmpty() } }.distinct().sorted()

// ---------- weeks ----------

/** Distinct weeks in the rows, newest first. */
fun weeksOf(rows: List<WeekRef>): List<Wk> {
    val seen = LinkedHashMap<Int, Wk>()
    for (r in rows) seen[weekKey(r)] = Wk(r.fy, r.week)
    return seen.values.sortedByDescending { weekKey(it) }
}

// ---------- one item over the weeks ----------

data class ItemTrendWeek(
    override val fy: Int, override val week: Int, val qty: Double, val netSales: Double, val chainAvg: Double, val storeRank: Int, val businessRank: Int, val potentialLoss: Double,
) : WeekRef

data class ItemTrend(
    val weeks: List<ItemTrendWeek>, // oldest first, only weeks the report recorded the item in
    val totalQty: Double,
    val totalSales: Double,
    val totalLost: Double,
    val last: ItemTrendWeek?,
    /** Units sold in the four weeks ending with the latest recorded week (a week with no row counts as nothing sold). */
    val recent4: Double,
    /** Those four weeks against the four weeks before them, as a fraction; null when there is no earlier data to compare with. */
    val growth4: Double?,
    /** Latest recorded week against the week straight before it; null when that week has no sales to compare with. */
    val growth1: Double?,
    val best: ItemTrendWeek?,
)

/** How many weeks `w` is before `last`. Exact within a financial year; across a year end a year is taken as 52 weeks. */
fun weeksBefore(w: WeekRef, last: WeekRef) = (last.fy - w.fy) * 52 + last.week - w.week

/** Weekly figures for one item, with the average store that stocks it beside it, and how the item is trending. Pure: no network. */
fun itemTrend(history: List<ItemWeek>): ItemTrend {
    val weeks = history.sortedBy { it.fy * 100 + it.week }.map { h ->
        ItemTrendWeek(h.fy, h.week, h.qty, h.netSales, if (h.storesStocking > 0) h.groupQty / h.storesStocking else 0.0, h.storeRank ?: 0, h.businessRank ?: 0, h.potentialLoss)
    }
    fun sum(xs: List<ItemTrendWeek>, f: (ItemTrendWeek) -> Double) = xs.fold(0.0) { a, w -> a + f(w) }
    val last = weeks.lastOrNull()
    fun back(w: ItemTrendWeek) = if (last != null) weeksBefore(w, last) else 0
    val recent = weeks.filter { back(it) < 4 }
    val before = weeks.filter { back(it) in 4..7 }
    val prev = weeks.filter { back(it) == 1 }
    // The earlier four weeks are only known when the item's history reaches back that far; otherwise there is nothing honest to compare with.
    val reachesBack = weeks.isNotEmpty() && back(weeks[0]) >= 7
    return ItemTrend(
        weeks, sum(weeks) { it.qty }, sum(weeks) { it.netSales }, sum(weeks) { it.potentialLoss }, last,
        recent4 = sum(recent) { it.qty },
        growth4 = if (reachesBack && sum(before) { it.qty } > 0) change(sum(recent) { it.qty }, sum(before) { it.qty }) else null,
        growth1 = if (last != null && prev.isNotEmpty() && prev[0].qty > 0) change(last.qty, prev[0].qty) else null,
        best = weeks.fold(null as ItemTrendWeek?) { b, w -> if (b == null || w.qty > b.qty) w else b },
    )
}

// ---- Periods: look at more than one week at a time ----

enum class PeriodKey(val label: String) {
    Week("One week"), Last4("Last 4 weeks"), Last13("Last 13 weeks"), Month("This month"), LastMonth("Last month"), Fytd("Year to date"), LastFy("Last financial year"), Custom("Choose weeks"),
}
val PERIODS = PeriodKey.entries.toList()

/**
 * Retail months, 4-4-5: each 13-week quarter of the financial year is a 4-week month, a 4-week month and a 5-week month, so months hold whole weeks
 * and compare cleanly. Week 53, when there is one, belongs to the last month. Returns 0 to 11 (July is 0) as a key with the year: fy * 100 + index.
 */
fun retailMonth(w: WeekRef): Int {
    val wk = minOf(maxOf(w.week, 1), 52) - 1
    val within = (wk % 13) + 1
    return w.fy * 100 + (wk / 13) * 3 + (if (within <= 4) 0 else if (within <= 8) 1 else 2)
}
private fun monthBefore(m: Int) = if (m % 100 == 0) (m / 100 - 1) * 100 + 11 else m - 1

/**
 * The loaded weeks that fall in a period, oldest first. "This month" is the retail month (4-4-5, see retailMonth) of the newest week loaded
 * (reports arrive after the week ends). Year to date is the newest week's financial year up to that week. `one` is the week picked for Week.
 */
fun resolvePeriod(key: PeriodKey, weeks: List<WeekDates>, one: WeekRef? = null, from: Int? = null, to: Int? = null): List<WeekDates> {
    val asc = weeks.sortedBy { weekKey(it) }
    val newest = asc.lastOrNull() ?: return emptyList()
    return when (key) {
        PeriodKey.Week -> listOf(asc.firstOrNull { sameWeek(it, one) } ?: newest)
        PeriodKey.Last4 -> asc.takeLast(4)
        PeriodKey.Last13 -> asc.takeLast(13)
        PeriodKey.Month -> asc.filter { retailMonth(it) == retailMonth(newest) }
        PeriodKey.LastMonth -> asc.filter { retailMonth(it) == monthBefore(retailMonth(newest)) }
        PeriodKey.Fytd -> asc.filter { it.fy == newest.fy }
        PeriodKey.LastFy -> asc.filter { it.fy == newest.fy - 1 }
        PeriodKey.Custom -> {
            val a = from ?: weekKey(newest); val b = to ?: weekKey(newest)
            val lo = minOf(a, b); val hi = maxOf(a, b)
            asc.filter { weekKey(it) in lo..hi }
        }
    }
}

/** The same number of loaded weeks straight before a period, or none when the calendar does not reach back that far. */
fun priorWeeks(all: List<WeekDates>, period: List<WeekDates>): List<WeekDates> {
    if (period.isEmpty()) return emptyList()
    val asc = all.sortedBy { weekKey(it) }
    val at = asc.indexOfFirst { weekKey(it) == weekKey(period[0]) }
    return if (at >= period.size) asc.subList(at - period.size, at) else emptyList()
}

/** "FY27 weeks 5 to 8, 29 Sep to 26 Oct", or the single week's label. */
fun periodText(ws: List<WeekDates>): String {
    if (ws.isEmpty()) return "no weeks"
    val a = ws[0]; val b = ws[ws.size - 1]
    val dates = if (a.weekStart.isNotEmpty() && b.weekEnd.isNotEmpty()) ", ${rangeText(a.weekStart, b.weekEnd)}" else ""
    if (ws.size == 1) return weekLabel(a) + dates
    val fy = if (a.fy == b.fy) "FY${a.fy.toString().takeLast(2)} weeks ${a.week} to ${b.week}" else "${weekLabel(a)} to ${weekLabel(b)}"
    return fy + dates
}

/** One store's weeks added into a single row. Margin and items per sale are weighted by sales and by sales made; stock and size are the latest week's. */
fun combineWeeks(rows: List<StoreWeek>): StoreWeek? {
    if (rows.isEmpty()) return null
    val last = rows.sortedBy { weekKey(it) }.last()
    fun sum(f: (StoreWeek) -> Double) = rows.fold(0.0) { a, w -> a + f(w) }
    fun sumL(f: (StoreWeek) -> Long) = rows.fold(0L) { a, w -> a + f(w) }
    val ty = sum { it.tySales }; val ly = sum { it.lySales }; val trans = sumL { it.tyTrans }
    return last.copy(
        tySales = ty, lySales = ly, tyTrans = trans, lyTrans = sumL { it.lyTrans }, memberSales = sum { it.memberSales }, memberTrans = sumL { it.memberTrans },
        sysSales = sum { it.sysSales }, qtySold = sumL { it.qtySold }, l4lAdjust = sum { it.l4lAdjust },
        gpTy = if (ty > 0) sum { it.gpTy * it.tySales } / ty else 0.0, gpLy = if (ly > 0) sum { it.gpLy * it.lySales } / ly else 0.0,
        basket = if (trans > 0) sum { it.basket * it.tyTrans } / trans else 0.0,
    )
}

/** Every store's weeks added up across the period, keyed by store name (a closed store has no id). */
fun combineLeague(weeksOfRows: List<List<StoreWeek>>): List<StoreWeek> {
    val by = LinkedHashMap<String, MutableList<StoreWeek>>()
    for (rows in weeksOfRows) for (r in rows) by.getOrPut(r.storeName + "|" + r.coFran) { mutableListOf() }.add(r)
    return by.values.map { combineWeeks(it)!! }
}

/**
 * The periods worth offering for the weeks loaded: a period with no weeks in it is left out, and so is one that would not be what its name says
 * ("Last 13 weeks" with eight weeks loaded). One week is always there, and a custom range needs at least two weeks to choose between.
 */
fun availablePeriods(weeks: List<WeekDates>): List<PeriodKey> {
    if (weeks.isEmpty()) return emptyList()
    return PERIODS.filter { k ->
        when (k) {
            PeriodKey.Week -> true
            PeriodKey.Custom -> weeks.size > 1
            else -> { val n = resolvePeriod(k, weeks).size; if (k == PeriodKey.Last4) n == 4 else if (k == PeriodKey.Last13) n == 13 else n > 0 }
        }
    }
}

data class DayTotal(val weekday: Int, val ty: Double, val ly: Double)

/** A store's days added across the weeks of a period: Monday of every week together, and so on. */
fun sumDays(weeks: List<List<StoreDay>>): List<DayTotal> {
    val by = LinkedHashMap<Int, DayTotal>()
    for (rows in weeks) for (d in rows) {
        val t = by[d.weekday] ?: DayTotal(d.weekday, 0.0, 0.0)
        by[d.weekday] = t.copy(ty = t.ty + d.ty, ly = t.ly + d.ly)
    }
    return by.values.sortedBy { it.weekday }
}

/**
 * The average store over several weeks: sales added up, margin weighted by each week's sales, items per sale as the average of the weeks.
 * Null unless the chain figures exist for every week (a week with fewer than three stores gives none), so the two sides cover the same weeks.
 */
fun combineChain(weeks: List<ChainWeek?>): ChainWeek? {
    if (weeks.isEmpty() || weeks.any { it == null }) return null
    val ws = weeks.filterNotNull()
    val sales = ws.fold(0.0) { a, w -> a + w.tySales }
    return ChainWeek(
        stores = ws.last().stores,
        tySales = sales, lySales = ws.fold(0.0) { a, w -> a + w.lySales },
        avgStoreSales = ws.fold(0.0) { a, w -> a + w.avgStoreSales },
        avgGp = if (sales > 0) ws.fold(0.0) { a, w -> a + w.avgGp * w.tySales } / sales else 0.0,
        avgBasket = ws.fold(0.0) { a, w -> a + w.avgBasket } / ws.size,
    )
}

// ---------- Charts.tsx ----------

/** A tidy top value for an axis: 1, 2, 4, 6, 8 or 10 times (so four gridlines land on round numbers) a power of ten. */
fun niceMax(v: Double): Double {
    if (v <= 0) return 1.0
    val p = 10.0.pow(floor(kotlin.math.log10(v)))
    val f = v / p
    return (if (f <= 1) 1.0 else if (f <= 2) 2.0 else if (f <= 4) 4.0 else if (f <= 6) 6.0 else if (f <= 8) 8.0 else 10.0) * p
}

// ---------- forecast.ts ----------
// Demand outlook: how many units an item is likely to sell over the next 13 weeks at a store, from the weeks of sales already loaded.
// Plain arithmetic, so every figure can be checked by hand. The outlook is flat (no seasonal lift) and says so. A backtest on the store's
// own history reports how far off it would have been.

const val HORIZON = 13

/** Rate13: the average of the last 13 weeks (what the Order screen uses). Blend: leans on the last 4 weeks, which follows a change sooner. */
enum class Method(val text: String) { Rate13("the average of the last 13 weeks"), Blend("the last 4 weeks, weighted with the last 13") }
val METHODS = Method.entries.toList()

private fun mean(xs: List<Double>) = if (xs.isNotEmpty()) xs.sum() / xs.size else 0.0

/** Units a week to expect, from a history of weekly units (oldest first). Null when there are too few weeks to say anything. */
fun projectRate(history: List<Double>, method: Method): Double? {
    if (history.size < MIN_WEEKS) return null
    val clean = history.map { q -> maxOf(0.0, if (q.isNaN()) 0.0 else q) }
    val r13 = mean(clean.takeLast(RATE_WEEKS))
    return if (method == Method.Rate13) r13 else 0.6 * mean(clean.takeLast(4)) + 0.4 * r13
}

data class Backtest(val method: Method, val wape: Double?, val bias: Double?, val checks: Int)

/**
 * How each method would have done on the weeks already known: at every point with at least 8 weeks behind it, predict the next 4 weeks and compare
 * with what sold. wape = total error as a share of units sold (lower is better); bias = over (+) or under (−) forecast as a share of units sold.
 */
fun backtest(histories: Collection<List<Double>>, method: Method, ahead: Int = 4): Backtest {
    var err = 0.0; var over = 0.0; var sold = 0.0; var checks = 0
    for (h in histories) {
        var o = 8
        while (o + ahead <= h.size) {
            val rate = projectRate(h.subList(0, o), method)
            if (rate != null) {
                val actual = h.subList(o, o + ahead).fold(0.0) { a, b -> a + maxOf(0.0, b) }
                err += abs(rate * ahead - actual); over += rate * ahead - actual; sold += actual; checks++
            }
            o++
        }
    }
    return Backtest(method, if (sold > 0) err / sold else null, if (sold > 0) over / sold else null, checks)
}

/** The method that would have been closest on this store's own history; the 13-week average when there is not enough history to tell (or it is a tie). */
fun pickMethod(histories: Collection<List<Double>>): Backtest {
    val results = METHODS.map { backtest(histories, it) }
    val usable = results.filter { it.wape != null }
    if (usable.size < METHODS.size) return results[0]
    return usable.reduce { best, r -> if (r.wape!! < best.wape!! - 1e-9) r else best }
}

data class Outlook(
    val insight: StockInsight,
    val method: Method,
    val next13: Long, // units expected over the next 13 weeks
    /** Weeks of stock at the expected rate, as a whole number of weeks (never rounds up), or null when it does not sell. */
    val runsOutIn: Int?,
) {
    val rate get() = insight.rate
    val suggest get() = insight.suggest
}

/** One item at one store: the expected rate, 13-week units, how long stock lasts, and what to order to reach the cover target. Never fills in a quantity. */
fun outlook(history: List<Double>, method: Method, inventory: Double?, qtyOnPo: Double, target: Int, moq: Double, inOrder: Double = 0.0): Outlook? {
    val rate = projectRate(history, method) ?: return null
    val stock = inventory?.let { StockRow(itemCode = "", inventory = it, qtyOnPo = qtyOnPo) }
    val s = stockInsight(stock, rate, target, moq, inOrder)
    return Outlook(s, method, Math.round(rate * HORIZON), s.cover?.let { floor(it).toInt() })
}
