package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import java.text.Collator
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

// The order logic of the web app's src/lib/order.ts, line for line. Keep the two in step.

val AU: Locale = Locale.Builder().setLanguage("en").setRegion("AU").build()
private val collator: Collator = Collator.getInstance(AU)

/** JavaScript's localeCompare, as the web app sorts. */
fun localeCompare(a: String, b: String): Int = collator.compare(a, b)

/** A number as JavaScript prints it: 6, not 6.0. */
fun jsNum(n: Double): String = if (n.isFinite() && n == Math.rint(n) && kotlin.math.abs(n) < 1e15) n.toLong().toString() else n.toString()

/** Whole units with thousands separators, as toLocaleString('en-AU') gives them. */
fun units(n: Double): String = java.text.NumberFormat.getNumberInstance(AU).apply { maximumFractionDigits = 3 }.format(n)

// ---------- Money and quantities ----------

/** Last week's sales per store: hidden until a real source syncs into store_stock.sales_qty. */
const val SHOW_SALES = false

private fun cents(n: Double): Double = Math.round(n * 100).toDouble()

/** qty × unit cost, worked in cents so totals never drift. */
fun lineCost(qty: Int, unitCost: Double): Double = cents(unitCost) * qty / 100

/** A quantity staff may save: a whole number from 0 to 99,999. Anything else is not a quantity. */
fun parseQty(text: String): Int? {
    val t = text.trim()
    if (!Regex("^\\d{1,5}$").matches(t)) return null
    return t.toInt()
}

/** MOQ is a warning, never a block: stores sometimes order loose quantities. */
fun moqNote(qty: Int, moq: Double): String? {
    if (qty <= 0 || moq <= 1) return null
    if (qty < moq) return "MOQ not met: the minimum is ${jsNum(moq)}"
    if (qty % moq != 0.0) return "MOQ not met: order in multiples of ${jsNum(moq)}"
    return null
}

// ---------- Finding an item ----------

private fun stripZeros(s: String) = s.trimStart('0')
private val DIGITS = Regex("^\\d+$")

/** A scan reads UPC-A, EAN-13 or EAN-8; the same product can arrive with or without leading zeros. */
fun sameBarcode(a: String?, b: String): Boolean = !a.isNullOrEmpty() && DIGITS.matches(a) && DIGITS.matches(b) && stripZeros(a) == stripZeros(b)

/** Exact scan: barcode, then item no. Returns null when nothing matches. */
fun findByScan(items: List<ItemRow>, scanned: String): ItemRow? {
    val v = scanned.trim()
    if (v.isEmpty()) return null
    return items.firstOrNull { sameBarcode(it.barcode, v) } ?: items.firstOrNull { it.code.lowercase() == v.lowercase() }
}

/** Typed search: every word must appear in the code, vendor item no., barcode or description. Best matches first. */
fun searchItems(items: List<ItemRow>, query: String, limit: Int = 20): List<ItemRow> {
    val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return emptyList()
    val scored = mutableListOf<Pair<Int, ItemRow>>()
    for (it in items) {
        val hay = "${it.code} ${it.vendorItemNo ?: ""} ${it.barcode ?: ""} ${it.description}".lowercase()
        if (!words.all { w -> hay.contains(w) }) continue
        val code = it.code.lowercase()
        scored.add((if (words.any { w -> code == w || it.barcode == w }) 0 else if (words.any { w -> code.startsWith(w) }) 1 else 2) to it)
    }
    return scored.sortedWith { a, b -> (a.first - b.first).takeIf { d -> d != 0 } ?: localeCompare(a.second.description, b.second.description) }
        .take(limit).map { it.second }
}

// ---------- Filtering and sorting a vendor's range ----------

enum class SortBy(val label: String) { Code("Item number"), Name("Description"), StockLow("Stock, lowest first"), StockHigh("Stock, highest first") }

/** Items holding fewer than max in stock (an item with no stock record counts as none). No limit when max is null. */
fun stockBelow(products: List<Product>, max: Int?): List<Product> = if (max == null) products else products.filter { (it.stock?.inventory ?: 0.0) < max }

/** A sorted copy. Ties keep item number order, so the list never shuffles. */
fun sortProducts(products: List<Product>, by: SortBy): List<Product> {
    fun stock(p: Product) = p.stock?.inventory ?: 0.0
    val byCode = Comparator<Product> { a, b -> localeCompare(a.item.code, b.item.code) }
    val cmp: Comparator<Product> = when (by) {
        SortBy.Code -> byCode
        SortBy.Name -> Comparator<Product> { a, b -> localeCompare(a.item.description, b.item.description) }.then(byCode)
        SortBy.StockLow -> Comparator<Product> { a, b -> stock(a).compareTo(stock(b)) }.then(byCode)
        SortBy.StockHigh -> Comparator<Product> { a, b -> stock(b).compareTo(stock(a)) }.then(byCode)
    }
    return products.sortedWith(cmp)
}

// ---------- The order's lines ----------

/** One line to save. The vendor is the order's vendor when given, else the item card's. */
data class LineInput(val item: ItemRow, val qty: Int, val unitCost: Double, val vendorNo: String? = item.vendorNo)

/** The vendor a store orders an item from: the Replen. Qty. row for that store first, then the item card. */
fun vendorOf(item: ItemRow, stock: StockRow?): String? = stock?.vendorNo?.trim()?.ifEmpty { null } ?: item.vendorNo?.trim()?.ifEmpty { null }

/** The items a store orders from one vendor: the whole range, whether or not anything is on order yet. Sorted by item no. */
fun rangeFor(items: List<ItemRow>, stock: List<StockRow>, vendor: String): List<Product> {
    val byItem = stock.associateBy { it.itemCode }
    return items.filter { vendorOf(it, byItem[it.code]) == vendor }.map { Product(it, byItem[it.code]) }.sortedWith { a, b -> localeCompare(a.item.code, b.item.code) }
}

data class VendorOption(val vendor: String, val items: Int)

/** Vendors with at least one item in this store, with their item counts, by name. */
fun vendorOptions(items: List<ItemRow>, stock: List<StockRow>): List<VendorOption> {
    val byItem = stock.associateBy { it.itemCode }
    val count = LinkedHashMap<String, Int>()
    for (it in items) vendorOf(it, byItem[it.code])?.let { v -> count[v] = (count[v] ?: 0) + 1 }
    return count.map { (v, n) -> VendorOption(v, n) }.sortedWith { a, b -> localeCompare(a.vendor, b.vendor) }
}

/** Set the line for this item to an absolute quantity. A repeat scan finds the existing line; a quantity of 0 takes the line off. */
fun applyLine(lines: List<OrderLine>, orderId: String, who: String, input: LineInput, now: Instant = Instant.now()): List<OrderLine> {
    val rest = lines.filter { it.itemCode != input.item.code }
    if (input.qty <= 0) return rest
    val prev = lines.firstOrNull { it.itemCode == input.item.code }
    val line = OrderLine(
        id = prev?.id ?: "line-$orderId-${input.item.code}", orderId = orderId, itemCode = input.item.code, qty = input.qty,
        unitCost = input.unitCost, vendorNo = input.vendorNo, division = input.item.division,
        vendorItemNo = input.item.vendorItemNo, uom = input.item.baseUom ?: input.item.salesUom, description = input.item.description,
        revision = (prev?.revision ?: 0) + 1, updatedBy = who, updatedAt = now.toString(),
    )
    return rest + line
}

data class Totals(val lines: Int, val units: Int, val cost: Double)

fun totals(lines: List<OrderLine>): Totals = Totals(
    lines = lines.size,
    units = lines.sumOf { it.qty },
    cost = lines.sumOf { cents(lineCost(it.qty, it.unitCost)) } / 100,
)

const val NO_VENDOR = "No vendor"

data class VendorGroup(val vendor: String, val lines: List<OrderLine>, val totals: Totals)

/** Lines grouped by vendor no., vendors in order, lines by item no. Lines with no vendor are kept together at the end. */
fun groupByVendor(lines: List<OrderLine>): List<VendorGroup> {
    val map = LinkedHashMap<String, MutableList<OrderLine>>()
    for (l in lines) map.getOrPut(l.vendorNo?.trim()?.ifEmpty { null } ?: NO_VENDOR) { mutableListOf() }.add(l)
    return map.entries
        .sortedWith { (a), (b) -> if (a == NO_VENDOR) 1 else if (b == NO_VENDOR) -1 else localeCompare(a, b) }
        .map { (vendor, ls) -> val sorted = ls.sortedWith { x, y -> localeCompare(x.itemCode, y.itemCode) }; VendorGroup(vendor, sorted, totals(sorted)) }
}

// ---------- Copy for NAV ----------

private fun clean(s: String) = s.map { if (it.code < 32) ' ' else it }.joinToString("") // no tabs or line breaks inside a cell

/** Tab-separated purchase lines, one per item (No. and Quantity), ready to paste into the NAV lines grid. */
fun navText(group: VendorGroup, withHeader: Boolean = false): String {
    val rows = group.lines.map { clean(it.itemCode) + "\t" + it.qty }
    return ((if (withHeader) listOf("No.\tQuantity") else emptyList()) + rows).joinToString("\n")
}

// ---------- Stock freshness ----------

private const val STALE_HOURS = 36L

/** A timestamp from the database (with an offset, or Z), as an instant. Null when it cannot be read. */
fun parseInstant(iso: String?): Instant? {
    if (iso.isNullOrBlank()) return null
    return runCatching { OffsetDateTime.parse(iso).toInstant() }.getOrNull()
        ?: runCatching { Instant.parse(iso) }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(iso.replace(' ', 'T')).toInstant() }.getOrNull()
        ?: runCatching { LocalDateTime.parse(iso).toInstant(ZoneOffset.UTC) }.getOrNull()
}

fun isStale(syncedAt: String?, now: Instant = Instant.now()): Boolean {
    val at = parseInstant(syncedAt) ?: return true
    return now.toEpochMilli() - at.toEpochMilli() > STALE_HOURS * 3_600_000
}

private fun timeOf(at: Instant, zone: ZoneId): String = DateTimeFormatter.ofPattern("h:mm a", AU).format(at.atZone(zone)).lowercase().replace(Regex("\\s"), " ")

/** "Stock as at 6:00 am" for today, "Stock as at Tue 6:00 am" for earlier days. */
fun syncedLabel(syncedAt: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String {
    val at = parseInstant(syncedAt) ?: return "Stock has not synced yet"
    val today = at.atZone(zone).toLocalDate() == now.atZone(zone).toLocalDate()
    return "Stock as at ${if (today) "" else DateTimeFormatter.ofPattern("EEE", AU).format(at.atZone(zone)) + " "}${timeOf(at, zone)}"
}

// ---------- Things worth a second look ----------

enum class Level { Warn, Error }
data class Warning(val text: String, val level: Level)

/** Why a line (or an item about to be added) needs a look. They only say so; nothing stops an order. */
fun itemWarnings(item: ItemRow, stock: StockRow?, qty: Int): List<Warning> {
    val out = mutableListOf<Warning>()
    if (item.blocked) out.add(Warning("Blocked in NAV. Check before you order it", Level.Warn))
    moqNote(qty, stock?.moq ?: 1.0)?.let { out.add(Warning(it, Level.Error)) } // shown in red; it still saves
    if (vendorOf(item, stock) == null) out.add(Warning("No vendor on this item", Level.Warn))
    if (stock?.poBlocked == true) out.add(Warning("PO blocked at this store in NAV. Check before you order it", Level.Warn))
    if (stock == null) out.add(Warning("No stock record for this store", Level.Warn))
    if (item.excludeFromReplen) out.add(Warning("Excluded from replenishment", Level.Warn))
    return out
}
