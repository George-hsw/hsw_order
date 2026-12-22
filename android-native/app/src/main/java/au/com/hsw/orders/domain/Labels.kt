package au.com.hsw.orders.domain

import kotlinx.serialization.Serializable
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.ZoneId
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// The label logic of the web app's src/lib/labels.ts (and the item finder of src/lib/items.ts), line for line. Keep them in step.

/**
 * Price labels printed on A4 sheets, in the sizes of the two Excel templates (HSWC_Master_label.xlsx and Howards_Clearance_Labels.xlsx).
 * Prices are RRP including GST. Sizes are in mm.
 */
data class LabelTemplate(
    val id: String, val name: String, val hint: String, val w: Double, val h: Double, val cols: Int, val rows: Int,
    /** Shows a discount, so each label needs a Discount %. */
    val clearance: Boolean,
)

val TEMPLATES = listOf(
    LabelTemplate("shelf", "Shelf strip", "58 × 25 mm", 58.0, 25.0, 3, 11, false),
    LabelTemplate("hook", "Hook", "45 × 30 mm", 45.0, 30.0, 4, 9, false),
    LabelTemplate("clearance", "Clearance", "52 × 74 mm", 52.0, 74.0, 3, 3, true),
    LabelTemplate("strip", "Clearance strip", "70 × 28 mm", 70.0, 28.0, 2, 9, true),
)

fun templateOf(id: String): LabelTemplate = TEMPLATES.firstOrNull { it.id == id } ?: TEMPLATES[0]
fun perSheet(t: LabelTemplate) = t.cols * t.rows

const val MAX_QTY = 99

/**
 * One line in the print queue: an item and how many labels of it. price is the RRP including GST (the "was" price on a clearance
 * label); discount is the raw input, 0-100, clearance labels only. category is where the line waits: "" is the normal list (called
 * To sort when the store separates by type), a label type it was sorted into, or [PRICE]. custom marks an item staff typed in themselves
 * for something not on the system: its number, description and price can be edited.
 */
@Serializable
data class QueueItem(
    val code: String,
    val description: String = "",
    val price: Double? = null,
    val barcode: String? = null,
    val qty: Int = 0,
    val discount: String = "",
    val category: String = "",
    val custom: Boolean = false,
)

/** Price updates: items operations sent to the store for a price change, waiting to be given a label type. */
const val PRICE = "price"

/** Printed or cleared quantities of a line. */
data class Taken(val code: String, val qty: Int, val category: String = "")

fun inCategory(queue: List<QueueItem>, c: String) = queue.filter { it.category == c }

/** A print kept in the history: what was printed and how, so it can be changed or printed again. */
data class LabelJob(
    val id: String, val storeId: String, val template: String, val startAt: Int, val barcode: Boolean, val teal: Boolean,
    val lines: List<QueueItem>, val labelCount: Int, val printedBy: String, val printedAt: String,
)

/** JavaScript's Number(text): the whole text must be a number (spaces around it are fine); an empty text is 0; otherwise NaN. */
fun jsNumber(text: String): Double {
    val t = text.trim()
    if (t.isEmpty()) return 0.0
    when (t) { "Infinity", "+Infinity" -> return Double.POSITIVE_INFINITY; "-Infinity" -> return Double.NEGATIVE_INFINITY }
    Regex("^0([xXoObB])([0-9a-fA-F]+)$").matchEntire(t)?.let { m ->
        val radix = when (m.groupValues[1].lowercase()) { "x" -> 16; "o" -> 8; else -> 2 }
        return m.groupValues[2].toBigIntegerOrNull(radix)?.toDouble() ?: Double.NaN
    }
    return if (Regex("^[+-]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][+-]?[0-9]+)?$").matches(t)) t.toDouble() else Double.NaN
}

/** JavaScript's number.toFixed(digits): the exact value of the double, rounded half away from zero. */
fun jsFixed(n: Double, digits: Int): String {
    if (n.isNaN()) return "NaN"
    if (n.isInfinite()) return if (n > 0) "Infinity" else "-Infinity"
    val s = BigDecimal(kotlin.math.abs(n)).setScale(digits, RoundingMode.HALF_UP).toPlainString()
    return if (n < 0) "-$s" else s
}

/** The discount as a number between 0 and 100, or null when it is blank or not a number. */
fun discountOf(raw: String): Double? {
    val t = raw.trim().replaceFirst("%", "")
    if (t == "") return null
    val n = jsNumber(t)
    return if (n.isFinite() && n > 0 && n <= 100) n else null
}

/** The clearance price: was × (1 − discount), to the cent. */
fun nowPrice(was: Double, discountPct: Double): Double = Math.round(was * (1 - discountPct / 100) * 100).toDouble() / 100

/**
 * How this device prints. The labels waiting are the store's, shared by every device; these choices stay with the device and its printer.
 * startBy: separated by type, the first position on each type's own sheet. locked: separated by type, scans go straight to the chosen
 * type without asking.
 */
@Serializable
data class LabelSettings(
    val template: String = "shelf",
    val startAt: Int = 1,
    val barcode: Boolean = false,
    val teal: Boolean = false,
    val defaultDiscount: String = "",
    val startBy: Map<String, Int> = emptyMap(),
    val locked: Boolean = false,
)

/** Opening the Labels screen always starts at position 1 on a fresh sheet; the next position after a print is kept only while the screen stays open. */
fun freshSheet(s: LabelSettings): LabelSettings = s.copy(startAt = 1, startBy = emptyMap())

/** The queue with more labels of an item: added to its line if it is already waiting, otherwise a new line at the end. The database's queue_label does the same. */
fun addToQueue(queue: List<QueueItem>, item: QueueItem, qty: Int): List<QueueItem> =
    if (queue.any { it.code == item.code && it.category == item.category }) {
        queue.map { if (it.code == item.code && it.category == item.category) it.copy(qty = min(MAX_QTY, it.qty + qty)) else it }
    } else queue + item.copy(qty = min(MAX_QTY, qty), discount = "")

/** The queue once these quantities have been printed or cleared. Anything added since (from another device) stays. */
fun takeFromQueue(queue: List<QueueItem>, taken: List<Taken>): List<QueueItem> {
    val by = LinkedHashMap<Pair<String, String>, Int>()
    for (t in taken) by[t.code to t.category] = (by[t.code to t.category] ?: 0) + t.qty
    return queue.flatMap { i ->
        val n = by[i.code to i.category] ?: return@flatMap listOf(i)
        if (i.qty > n) listOf(i.copy(qty = i.qty - n)) else emptyList()
    }
}

/** The queue with a line moved to another category, joining a line already there. Only what fits under the limit moves. The database's move_labels does the same. */
fun moveInQueue(queue: List<QueueItem>, code: String, from: String, to: String): List<QueueItem> {
    val si = queue.indexOfFirst { it.code == code && it.category == from }
    if (si < 0 || from == to) return queue
    val src = queue[si]
    val di = queue.indexOfFirst { it.code == code && it.category == to }
    val dest = if (di >= 0) queue[di] else null
    val n = min(src.qty, MAX_QTY - (dest?.qty ?: 0))
    if (n <= 0 && src.qty > 0) return queue
    if (dest == null && n == src.qty) return queue.mapIndexed { i, x -> if (i == si) x.copy(category = to) else x }
    val joined = queue.mapIndexed { i, x -> if (i == di) x.copy(qty = x.qty + n, discount = x.discount.ifEmpty { src.discount }) else x }
    val added = if (dest != null) joined else joined + src.copy(category = to, qty = n)
    return added.flatMapIndexed { i, x -> if (i != si) listOf(x) else if (src.qty > n) listOf(src.copy(qty = src.qty - n)) else emptyList() }
}

/** What stops an item from being printed on this template (empty when it is fine). */
fun problemOf(i: QueueItem, t: LabelTemplate): String {
    if (i.price == null || i.price <= 0) return "No price"
    if (t.clearance && discountOf(i.discount) == null) return "Add a discount %"
    return ""
}

/** A typed price as dollars to the cent, or null when it is not a price above 0. */
fun priceOf(raw: String): Double? {
    val t = raw.trim().removePrefix("$")
    if (!Regex("^[0-9]+(\\.[0-9]+)?$").matches(t)) return null
    val n = Math.round(t.toDouble() * 100) / 100.0
    return if (n > 0 && n < 1e10) n else null
}

/** What is wrong with an item staff typed in themselves (empty when it is fine). The price is as typed. */
fun customProblem(code: String, description: String, price: String): String {
    if (code.trim().isEmpty()) return "Enter an item number."
    if (code.trim().length > 60) return "The item number is too long (60 characters at most)."
    if (description.trim().isEmpty()) return "Enter a description."
    if (description.trim().length > 250) return "The description is too long (250 characters at most)."
    if (priceOf(price) == null) return "Enter a price above 0, like 24.95."
    return ""
}

fun labelCount(queue: List<QueueItem>) = queue.sumOf { it.qty }

/**
 * How the queue fills the sheets. total: labels in the queue; sheets: sheets needed, counting a part-filled one; onLast: labels on the
 * last sheet (perSheet when it is full); spaceLeft: empty spaces on the last sheet.
 */
data class SheetState(val total: Int, val perSheet: Int, val sheets: Int, val onLast: Int, val spaceLeft: Int, val fullSheets: Int)

/** startAt (1-based) leaves the first spaces on the first sheet empty, for a sheet already part used. */
fun sheetState(total: Int, per: Int, startAt: Int = 1): SheetState {
    val skip = min(max(startAt, 1), per) - 1
    val used = total + skip
    val sheets = if (used == 0) 0 else ceil(used.toDouble() / per).toInt()
    val onLast = if (used == 0) 0 else used - (sheets - 1) * per
    return SheetState(total, per, sheets, onLast, if (sheets == 0) 0 else per - onLast, used / per)
}

/** The queue as one label per copy, in order. */
fun expand(queue: List<QueueItem>): List<QueueItem> = queue.flatMap { i -> List(max(i.qty, 0)) { i } }

data class FullSplit(val print: List<QueueItem>, val keep: List<QueueItem>)

/** The labels that fill whole sheets only, leaving the rest in the queue. */
fun splitFull(queue: List<QueueItem>, per: Int, startAt: Int = 1): FullSplit {
    val all = expand(queue)
    val skip = min(max(startAt, 1), per) - 1
    val room = max(0, floor((all.size + skip).toDouble() / per).toInt() * per - skip)
    return FullSplit(all.take(room), all.drop(room))
}

/** Turns one-per-copy labels back into queue lines. */
fun regroup(labels: List<QueueItem>): List<QueueItem> {
    val out = mutableListOf<QueueItem>()
    for (l in labels) {
        val last = out.lastOrNull()
        if (last != null && last.code == l.code && last.discount == l.discount) out[out.lastIndex] = last.copy(qty = last.qty + 1)
        else out += l.copy(qty = 1)
    }
    return out
}

/** "$19.95", as the Labels screen shows a price (no thousands separator). */
fun dollars(n: Double) = "$" + jsFixed(n, 2)

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec")

/** "2 Dec 2026, 5:05 pm": the web's toLocaleString('en-AU') with the day, short month, year and time. */
fun printedWhen(iso: String, zone: ZoneId = ZoneId.systemDefault()): String {
    val at: Instant = parseInstant(iso) ?: return iso
    val d = at.atZone(zone)
    val h = d.hour % 12
    return "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]} ${d.year}, ${if (h == 0) 12 else h}:${d.minute.toString().padStart(2, '0')} ${if (d.hour < 12) "am" else "pm"}"
}

// ---------- Finding an item (src/lib/items.ts) ----------

/** One item of the price list: the web's Item, from the items the nightly sync keeps (public/items.json is a copy of the same rows). */
@Serializable
data class PriceItem(
    val code: String, val description: String = "", val price: Double? = null, val status: String = "", val barcode: String? = null,
    /** Its live LS Discount Offers, added after loading (never kept with the list, so an ended offer is never on the phone). */
    @kotlinx.serialization.Transient val offers: List<ItemOffer> = emptyList(),
)

class PriceIndex(items: List<PriceItem>) {
    val byCode: Map<String, PriceItem> = items.associateBy { it.code }
    val byBarcode: Map<String, PriceItem> = items.filter { !it.barcode.isNullOrEmpty() }.associateBy { it.barcode!! }
}

/**
 * A scanned or typed value to an item: exact barcode, exact item code, or the barcode with its check digit / leading zero differences
 * (UPC-A 12 vs EAN-13 13 digits).
 */
fun findByScan(value: String, ix: PriceIndex): PriceItem? {
    val v = value.trim()
    if (v.isEmpty()) return null
    return ix.byBarcode[v] ?: ix.byCode[v] ?: ix.byCode[v.uppercase()]
        ?: if (Regex("^[0-9]+$").matches(v)) ix.byBarcode[v.padStart(13, '0')] ?: ix.byBarcode[v.replace(Regex("^0+"), "")] else null
}

/** Case-insensitive search by code, barcode or description for the item picker. */
fun searchItems(items: List<PriceItem>, term: String, limit: Int = 12): List<PriceItem> {
    val t = term.trim().lowercase()
    if (t.length < 2) return emptyList()
    val words = t.split(Regex("\\s+"))
    val out = mutableListOf<PriceItem>()
    for (it in items) {
        val hay = (it.code + " " + it.description + " " + (it.barcode ?: "")).lowercase()
        if (words.all { w -> hay.contains(w) }) {
            out += it
            if (out.size >= limit) break
        }
    }
    return out
}
