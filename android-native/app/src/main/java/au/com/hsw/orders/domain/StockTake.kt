package au.com.hsw.orders.domain

import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.Product
import java.math.BigDecimal
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlin.math.abs

// Stock take logic: what a count means for stock, and the lines for NAV. The web app's src/lib/stocktake.ts, line for line. Keep the two in step.

private fun cents(n: Double): Double = Math.round(n * 100).toDouble()
private fun round2(n: Double): Double = Math.round(n * 100) / 100.0

enum class Side(val key: String) { Positive("positive"), Negative("negative") }

val SIDE_LABEL = mapOf(Side.Positive to "Positive adjustment", Side.Negative to "Negative adjustment")
val SIDE_HELP = mapOf(
    Side.Positive to "Stock the shelf holds that the system does not. NAV adds it to the stock.",
    Side.Negative to "Stock the system has that the shelf does not. NAV takes it off the stock.",
)

/** Counted minus what the system said. Above zero is a gain, below zero a loss. */
fun variance(counted: Number, systemQty: Double): Double = round2(counted.toDouble() - systemQty)
fun variance(l: CountLine): Double = variance(l.counted, l.systemQty)
fun sideOf(l: CountLine): Side? { val v = variance(l); return if (v > 0) Side.Positive else if (v < 0) Side.Negative else null }

/** A quantity without a pointless ".00": 6 stays 6, 6.5 stays 6.5. */
fun fmtQty(n: Double): String = BigDecimal.valueOf(round2(n)).stripTrailingZeros().toPlainString().let { if (it == "-0") "0" else it }
/** "+3" or "−3" (a real minus sign), "0" for no difference. */
fun fmtDiff(n: Double): String = (if (n > 0) "+" else if (n < 0) "−" else "") + fmtQty(abs(n))

/** The dollar value of a line's difference at store cost, always positive. Worked in cents so totals never drift. */
fun adjustValue(counted: Number, systemQty: Double, unitCost: Double): Double = abs(cents(variance(counted, systemQty) * unitCost)) / 100
fun adjustValue(l: CountLine): Double = adjustValue(l.counted, l.systemQty, l.unitCost)

enum class VerdictKind { Match, Over, Short }
data class Verdict(val kind: VerdictKind, val text: String)

/** What to say straight after a count is typed in, with the system's number now revealed. */
fun verdict(counted: Int, system: Double): Verdict {
    val d = variance(counted, system)
    if (d == 0.0) return Verdict(VerdictKind.Match, "Matches the system (${fmtQty(system)}).")
    return Verdict(
        if (d > 0) VerdictKind.Over else VerdictKind.Short,
        "The system says ${fmtQty(system)}. You counted ${fmtQty(counted.toDouble())}, which is ${fmtQty(abs(d))} ${if (d > 0) "more" else "fewer"}.",
    )
}

private val byCode = Comparator<CountLine> { a, b -> localeCompare(a.itemCode, b.itemCode) }

data class Split(val positive: List<CountLine>, val negative: List<CountLine>, val matched: List<CountLine>) {
    operator fun get(side: Side) = if (side == Side.Positive) positive else negative
}

/** Splits a count into the two NAV journals. Items that matched need no adjustment. Each list is sorted by item number. */
fun splitAdjustments(lines: List<CountLine>): Split {
    val pos = mutableListOf<CountLine>(); val neg = mutableListOf<CountLine>(); val matched = mutableListOf<CountLine>()
    for (l in lines) when (sideOf(l)) { Side.Positive -> pos.add(l); Side.Negative -> neg.add(l); null -> matched.add(l) }
    return Split(pos.sortedWith(byCode), neg.sortedWith(byCode), matched)
}

data class CountTotals(val counted: Int, val matched: Int, val differ: Int, val gainUnits: Double, val lossUnits: Double, val gainValue: Double, val lossValue: Double)

fun countTotals(lines: List<CountLine>): CountTotals {
    var matched = 0; var differ = 0
    var gainUnits = 0.0; var lossUnits = 0.0
    var gain = 0.0; var loss = 0.0
    for (l in lines) {
        val d = variance(l)
        if (d == 0.0) { matched++; continue }
        differ++
        if (d > 0) { gainUnits += d; gain += cents(adjustValue(l)) } else { lossUnits += -d; loss += cents(adjustValue(l)) }
    }
    return CountTotals(lines.size, matched, differ, round2(gainUnits), round2(lossUnits), gain / 100, loss / 100)
}

data class SideTotals(val lines: Int, val units: Double, val value: Double)

fun sideTotals(lines: List<CountLine>): SideTotals {
    var units = 0.0; var value = 0.0
    for (l in lines) { units += abs(variance(l)); value += cents(adjustValue(l)) }
    return SideTotals(lines.size, round2(units), value / 100)
}

/** Review order: the differences that cost or gain the most dollars first, matches last. */
fun byImpact(lines: List<CountLine>): List<CountLine> = lines.sortedWith { a, b ->
    adjustValue(b).compareTo(adjustValue(a)).takeIf { it != 0 }
        ?: abs(variance(b)).compareTo(abs(variance(a))).takeIf { it != 0 }
        ?: localeCompare(a.itemCode, b.itemCode)
}

val JOURNAL_HEADER = listOf("Posting Date", "Barcode", "Item No.", "Description", "Unit of Measure", "Quantity", "Reason Code")
const val NAV_UOM = "EA"
private const val NAV_REASON = "40" // the reason code for a stock take adjustment
private fun cleanCell(s: String) = s.map { if (it.code < 32) ' ' else it }.joinToString("") // no tabs or line breaks inside a cell
private val ausDate = DateTimeFormatter.ofPattern("dd/MM/yyyy", AU)

/**
 * Tab-separated item journal lines for one side, in the journal's column order: today's date, (barcode left for NAV), item number, description,
 * EA, quantity and reason code 40. The quantity is always the positive size of the difference: the positive and negative sides are
 * pasted into their own journals. Item numbers stay text so leading zeros survive.
 */
fun navAdjustText(lines: List<CountLine>, side: Side, date: LocalDate = LocalDate.now(), withHeader: Boolean = false): String {
    val day = ausDate.format(date)
    val rows = lines.filter { sideOf(it) == side }.sortedWith(byCode)
        .map { listOf(day, "", it.itemCode, cleanCell(it.description), NAV_UOM, fmtQty(abs(variance(it))), NAV_REASON).joinToString("\t") }
    return ((if (withHeader) listOf(JOURNAL_HEADER.joinToString("\t")) else emptyList()) + rows).joinToString("\n")
}

/** Counting the same item twice adds the second count to the first (a shelf plus the back room). */
fun addCounts(earlier: Int?, now: Int): Int = (earlier ?: 0) + now

/** What a count is about, in a few words. */
fun scopeLabel(kind: String, scopeType: String, scopeValue: String?): String = when {
    kind == "full" -> "Full stock take"
    scopeType == "vendor" -> "Vendor $scopeValue"
    scopeType == "category" -> "Category $scopeValue"
    else -> "Scanned items"
}
fun scopeLabel(c: CountRow) = scopeLabel(c.kind, c.scopeType, c.scopeValue)

/** When this vendor or category was last counted (the newest finished count with that scope), or null. */
fun lastCounted(counts: List<CountRow>, type: String, value: String): String? =
    counts.filter { it.kind == "rolling" && it.scopeType == type && it.scopeValue == value && it.status != "open" && !it.savedAt.isNullOrEmpty() }
        .fold(null as String?) { best, c -> if (best == null || c.savedAt!! > best) c.savedAt else best }

/** Items the system says the store holds: stock on hand that is not 0. A negative balance counts, since it still needs a look. */
fun onHand(range: List<Product>): List<Product> = range.filter { (it.stock?.inventory ?: 0.0) != 0.0 }

/** Items in the scope with no counted line yet, items holding stock first. */
fun stillToCount(range: List<Product>, lines: List<CountLine>): List<Product> {
    val done = lines.map { it.itemCode }.toSet()
    return range.filter { it.item.code !in done }.sortedWith { a, b ->
        (b.stock?.inventory ?: 0.0).compareTo(a.stock?.inventory ?: 0.0).takeIf { it != 0 } ?: localeCompare(a.item.code, b.item.code)
    }
}

/** The side of a count that still needs a NAV journal entered. */
fun sidesToPost(navPosRef: String?, navNegRef: String?, split: Split): List<Side> = buildList {
    if (split.positive.isNotEmpty() && navPosRef.isNullOrEmpty()) add(Side.Positive)
    if (split.negative.isNotEmpty() && navNegRef.isNullOrEmpty()) add(Side.Negative)
}
