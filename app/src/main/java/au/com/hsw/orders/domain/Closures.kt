package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ClosureLineRow
import au.com.hsw.orders.data.RequestLineRow
import au.com.hsw.orders.data.RequestRow
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlin.math.floor
import kotlin.math.min

// Stock transfers: the web app's src/lib/closures/allocate.ts, status.ts and manual.ts, line for line. Keep them in step.

// ---------- allocate.ts ----------
// Share a closing store's stock out to the stores that are short of it. Plain rules, no guessing: the same numbers always give the same
// answer. Per item, the stores that need it (shortfall = wanted minus have, worked out in the database) are filled in proportion to their
// shortfall, in whole units, never above a store's shortfall, never more than the closing store has. Anything not taken is left over.

data class ClosingLine(val code: String, val qty: Int)
data class ShortNeed(val store: String, val code: String, val shortfall: Double)

/** store -> item code -> units, in the order they were added (as a JavaScript Map). */
typealias Alloc = Map<String, Map<String, Int>>

data class Allocation(val alloc: Alloc, val left: Map<String, Int>)

private fun whole(n: Double): Int = if (n.isFinite() && n > 0) min(floor(n), Int.MAX_VALUE.toDouble()).toInt() else 0

/** Closing quantity per item (repeated codes added together; nothing at or below zero). */
private fun closingQty(closing: List<ClosingLine>): LinkedHashMap<String, Int> {
    val out = LinkedHashMap<String, Int>()
    for (c in closing) {
        val q = whole(c.qty.toDouble())
        if (q > 0) out[c.code] = (out[c.code] ?: 0) + q
    }
    return out
}

/** Shortfall per item per store, for the stores taking part only (repeated rows added together; a zero shortfall is no row). */
private fun shortfalls(need: List<ShortNeed>, stores: Set<String>): LinkedHashMap<String, LinkedHashMap<String, Int>> {
    val out = LinkedHashMap<String, LinkedHashMap<String, Int>>()
    for (n in need) {
        val sf = whole(n.shortfall)
        if (sf <= 0 || n.store !in stores) continue
        val m = out.getOrPut(n.code) { LinkedHashMap() }
        m[n.store] = (m[n.store] ?: 0) + sf
    }
    return out
}

/** Share the closing stock out by shortfall (largest remainder; ties go to the larger shortfall, then the store id, so the answer never changes). */
fun allocate(closing: List<ClosingLine>, need: List<ShortNeed>, stores: List<String>): Allocation {
    val taking = stores.toSet()
    val alloc = LinkedHashMap<String, LinkedHashMap<String, Int>>()
    for (s in taking.sorted()) alloc[s] = LinkedHashMap()
    val left = LinkedHashMap<String, Int>()
    val sf = shortfalls(need, taking)

    for ((code, qty) in closingQty(closing).entries.sortedBy { it.key }) {
        val rows = sf[code]
        val total = rows?.values?.sumOf { it.toLong() } ?: 0L
        if (rows == null || total == 0L) { left[code] = qty; continue }

        val give = LinkedHashMap<String, Int>()
        if (qty >= total) {
            for ((s, v) in rows) give[s] = v
        } else {
            class Part(val store: String, val shortfall: Int, var base: Long, val frac: Long)
            val parts = rows.map { (store, shortfall) -> Part(store, shortfall, qty.toLong() * shortfall / total, qty.toLong() * shortfall % total) }
            var spare = qty - parts.sumOf { it.base }
            val order = parts.sortedWith { a, b -> b.frac.compareTo(a.frac).takeIf { it != 0 } ?: b.shortfall.compareTo(a.shortfall).takeIf { it != 0 } ?: a.store.compareTo(b.store) }
            for (p in order) if (spare > 0) { p.base += 1; spare -= 1 }
            for (p in parts) give[p.store] = p.base.toInt()
        }
        var used = 0
        for ((s, v) in give) if (v > 0) { alloc.getValue(s)[code] = v; used += v }
        left[code] = qty - used
    }
    return Allocation(alloc, left)
}

data class ClosureSummary(
    val items: Int, // items on the closing sheet
    val units: Int, // units on the closing sheet
    val allocated: Int,
    val left: Int,
    val valueAllocated: Double, // at cost
    val valueLeft: Double,
    val valueTotal: Double,
    val pctAllocated: Double, // of units, 0 to 100 (one decimal)
)

private fun sumAlloc(alloc: Alloc): Map<String, Int> {
    val per = LinkedHashMap<String, Int>()
    for (m in alloc.values) for ((code, q) in m) per[code] = (per[code] ?: 0) + q
    return per
}

/** Whole-closure figures. Units left over are the closing quantity minus what is allocated, so this stays right after the person edits quantities. */
fun summary(alloc: Alloc, closing: List<ClosingLine>, cost: Map<String, Double>): ClosureSummary {
    val qty = closingQty(closing)
    val per = sumAlloc(alloc)
    var units = 0; var allocated = 0; var valueAllocated = 0.0; var valueTotal = 0.0
    for ((code, q) in qty) {
        val a = min(per[code] ?: 0, q)
        val c = cost[code] ?: 0.0
        units += q
        allocated += a
        valueAllocated += a * c
        valueTotal += q * c
    }
    val pct = if (units > 0) Math.round(allocated.toDouble() / units * 1000) / 10.0 else 0.0
    return ClosureSummary(qty.size, units, allocated, units - allocated, valueAllocated, valueTotal - valueAllocated, valueTotal, pct)
}

data class StoreLine(val code: String, val qty: Int, val shortfall: Int, val suggested: Int, val over: Boolean)
data class StoreAlloc(val store: String, val lines: List<StoreLine>, val units: Int)

/** One row per store: its lines (item, quantity going, shortfall, the original suggestion). `over` flags a quantity above the store's shortfall. */
fun byStore(alloc: Alloc, need: List<ShortNeed>, suggested: Alloc = alloc): List<StoreAlloc> {
    val sf = shortfalls(need, alloc.keys + suggested.keys)
    return (alloc.keys + suggested.keys).sorted().map { store ->
        val mine = alloc[store] ?: emptyMap()
        val first = suggested[store] ?: emptyMap()
        val lines = (mine.keys + first.keys).sorted().map { code ->
            val qty = mine[code] ?: 0
            val shortfall = sf[code]?.get(store) ?: 0
            StoreLine(code, qty, shortfall, first[code] ?: 0, qty > shortfall)
        }
        StoreAlloc(store, lines, lines.sumOf { it.qty })
    }
}

data class ItemStore(val store: String, val qty: Int, val shortfall: Int, val over: Boolean)
data class ItemAlloc(val code: String, val closing: Int, val stores: List<ItemStore>, val allocated: Int, val left: Int, val overAllocated: Boolean, val anyOver: Boolean)

/** One row per closing item: the closing quantity, what each store gets against its shortfall, and what is left. `overAllocated`: more is going than the closing store has. */
fun byItem(alloc: Alloc, need: List<ShortNeed>, closing: List<ClosingLine>): List<ItemAlloc> {
    val qty = closingQty(closing)
    val stores = alloc.keys.sorted()
    val sf = shortfalls(need, stores.toSet())
    return qty.entries.sortedBy { it.key }.map { (code, closingQ) ->
        val row = stores.map { store -> ItemStore(store, alloc[store]?.get(code) ?: 0, sf[code]?.get(store) ?: 0, false) }
            .filter { it.qty > 0 || it.shortfall > 0 }
            .map { it.copy(over = it.qty > it.shortfall) }
        val allocated = row.sumOf { it.qty }
        ItemAlloc(code, closingQ, row, allocated, closingQ - allocated, allocated > closingQ, row.any { it.over })
    }
}

data class Problem(val kind: String, val code: String, val store: String? = null, val message: String)

/**
 * Checks before sending: no item allocated beyond the closing quantity, and every quantity zero or more. An empty list is fine to send.
 * (The web also refuses a fractional quantity; here quantities are whole numbers by type.)
 */
fun reconcile(alloc: Alloc, closing: List<ClosingLine>): List<Problem> {
    val problems = mutableListOf<Problem>()
    val qty = closingQty(closing)
    val per = LinkedHashMap<String, Int>()
    for (store in alloc.keys.sorted()) {
        for ((code, q) in alloc.getValue(store).entries.sortedBy { it.key }) {
            if (q < 0) {
                problems += Problem("bad-qty", code, store, "$store has $q of $code: it must be a whole number, zero or more.")
                continue
            }
            per[code] = (per[code] ?: 0) + q
        }
    }
    for ((code, total) in per.entries.sortedBy { it.key }) {
        val have = qty[code] ?: 0
        if (total > have) problems += Problem("over-allocated", code, message = "$code is allocated $total but the closing store has $have.")
    }
    return problems
}

// ---------- status.ts ----------
// What a request is up to, in words and counts, and what is left of a closing store's stock. The database enforces the same rules
// (reoffer_lines in migration 032), so these only show people what it will allow.

val REQUEST_LABEL = mapOf("sent" to "Waiting for the store", "accepted" to "Accepted", "declined" to "Declined", "received" to "Received", "cancelled" to "Taken back")

/** The chip for each status, as the web's chip classes: warn, quote, bad, paid, or plain (""). */
val REQUEST_CHIP = mapOf("sent" to "warn", "accepted" to "quote", "declined" to "bad", "received" to "paid", "cancelled" to "")

/** A store answers while it is waiting; after that only copying for NAV and marking received remain. */
fun awaitingAnswer(status: String) = status == "sent"
fun canTakeBack(status: String) = status == "sent"

data class Progress(val waiting: Int, val accepted: Int, val declined: Int, val received: Int, val cancelled: Int, val total: Int, val allAnswered: Boolean)

/** How the requests of a closure stand. A taken-back request is counted but never holds the closure open. */
fun closureProgress(statuses: List<String>): Progress {
    var waiting = 0; var accepted = 0; var declined = 0; var received = 0; var cancelled = 0
    for (s in statuses) when (s) {
        "sent" -> waiting++
        "accepted" -> accepted++
        "declined" -> declined++
        "received" -> received++
        else -> cancelled++
    }
    return Progress(waiting, accepted, declined, received, cancelled, statuses.size, statuses.isNotEmpty() && waiting == 0)
}

/** Units a request holds: what was asked while it waits, what was accepted once answered (a decline holds nothing). */
fun heldBy(status: String, l: RequestLineRow): Int = when (status) {
    "sent" -> l.qtyRequested
    "accepted", "received" -> l.qtyAccepted ?: l.qtyRequested
    else -> 0
}

/** What is left of each item on the sheet after the requests that still hold stock. This is what can be offered again. */
fun leftOverAfter(lines: List<ClosureLineRow>, requests: List<RequestRow>, requestLines: List<RequestLineRow>): Map<String, Int> {
    val status = requests.associate { it.id to it.status }
    val held = HashMap<String, Int>()
    for (l in requestLines) {
        val s = status[l.requestId] ?: continue
        held[l.itemCode] = (held[l.itemCode] ?: 0) + heldBy(s, l)
    }
    val out = LinkedHashMap<String, Int>()
    for (l in lines) out[l.itemCode] = maxOf(0, l.qty - (held[l.itemCode] ?: 0))
    return out
}

private val navDate = DateTimeFormatter.ofPattern("dd/MM/yyyy", AU)
private fun cell(s: String) = s.map { if (it.code < 32) ' ' else it }.joinToString("") // no tabs or line breaks inside a cell
private fun qtyOf(l: RequestLineRow) = l.qtyAccepted ?: l.qtyRequested

/** Tab-separated lines for pasting into a NAV transfer order: the item number and the accepted quantity. The header (from, to) is entered by hand. */
fun transferNavText(lines: List<RequestLineRow>): String =
    lines.map { it.itemCode.replace(Regex("[\t\r\n]"), " ").trim() to qtyOf(it) }
        .filter { it.second > 0 }
        .sortedWith { a, b -> a.first.compareTo(b.first) }
        .joinToString("\n") { "${it.first}\t${it.second}" }

/**
 * The stock adjustment a store pastes into NAV for stock it receives: tab-separated item journal lines in the same columns as a stock take
 * adjustment (date, barcode left for NAV, item number, description, EA, quantity, reason code). The quantity is positive, since the stock is
 * added. The reason code is left blank, for the store to fill in.
 */
fun transferJournalText(lines: List<RequestLineRow>, date: LocalDate = LocalDate.now(), withHeader: Boolean = false): String {
    val day = navDate.format(date)
    val rows = lines.map { it to qtyOf(it) }
        .filter { it.second > 0 }
        .sortedWith { a, b -> a.first.itemCode.compareTo(b.first.itemCode) }
        .map { (l, qty) -> listOf(day, "", l.itemCode, cell(l.description), NAV_UOM, fmtQty(qty.toDouble()), "").joinToString("\t") }
    return ((if (withHeader) listOf(JOURNAL_HEADER.joinToString("\t")) else emptyList()) + rows).joinToString("\n")
}

/** What a store sees for a request (label, chip): it copies the adjustment into NAV, then marks it done. */
fun storeStatus(status: String, copiedAt: String?): Pair<String, String> = when (status) {
    "sent" -> "To copy into NAV" to "warn"
    "accepted" -> if (copiedAt != null) "Copied, to mark done" to "quote" else "To copy into NAV" to "warn"
    "received" -> "Done" to "paid"
    "declined" -> "Declined" to "bad"
    else -> "Taken back" to ""
}

// ---------- manual.ts ----------
// Items chosen by hand, read with the same rules as a sheet: the list becomes rows with a header, and parseClosure and checkClosure do the rest.

/** The first chosen item is row 1, so the header is row 0 (pass FIRST_ROW to parseClosure so the checks name the item's place in the list). */
const val FIRST_ROW = 0

data class HandLine(val code: String, val description: String, val qty: Int)

fun rowsFromLines(lines: List<HandLine>): List<List<Any?>> =
    listOf(listOf<Any?>("Item No", "Qty", "Description")) + lines.map { listOf(it.code, it.qty.toDouble(), it.description.ifEmpty { null }) }

/** Adds a chosen item to the list. Choosing an item that is already there adds to its quantity. */
fun addHandLine(lines: List<HandLine>, add: HandLine): List<HandLine> {
    val have = lines.firstOrNull { it.code == add.code }
    return if (have != null) lines.map { if (it === have) it.copy(qty = it.qty + add.qty) else it } else lines + add
}
