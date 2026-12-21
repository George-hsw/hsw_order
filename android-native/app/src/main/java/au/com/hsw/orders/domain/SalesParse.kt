package au.com.hsw.orders.domain

import au.com.hsw.orders.data.StoreRow
import java.time.LocalDate
import kotlin.math.abs

// Reading the three weekly Power BI exports, matching them to stores, and the checks before anything is saved: the web app's
// src/lib/xlsx.ts (findRow, colOf, excelDate), src/lib/sales/parse.ts, import.ts, validate.ts, reference.ts, folder.ts and bulk.ts, line for
// line. Nothing is stored here: the caller previews the result and, only when an admin confirms, sends the rows to the database. Keep in step.

// ---------- xlsx.ts: reading values out of rows ----------

/** Index of the first row whose cell in column `col` equals `value` (within the first `within` rows), or -1. */
fun findRow(rows: List<SheetRow?>, col: Int, value: String, within: Int = 30): Int {
    for (i in 0 until minOf(rows.size, within)) { val r = rows[i]; if (r != null && cellText(r.getOrNull(col)).lowercase() == value.lowercase()) return i }
    return -1
}

/** Column index by exact header text, taking the `nth` match (0 = first) for headers that repeat across blocks. */
fun colOf(header: SheetRow, name: String, nth: Int = 0): Int {
    var seen = -1
    for (i in header.indices) if (cellText(header[i]).replace(Regex("\\s+"), " ") == name && ++seen == nth) return i
    return -1
}

/** An Excel date serial (days since 1899-12-30) as yyyy-mm-dd. */
fun excelDate(serial: Double): String = LocalDate.of(1899, 12, 30).plusDays(Math.round(serial)).toString()

private fun SheetRow?.at(i: Int): Any? = if (this == null || i < 0) null else getOrNull(i)
private fun WorkSheet?.row(i: Int): SheetRow? = this?.rows?.getOrNull(i)
private fun List<WorkSheet>.sheet(name: String) = firstOrNull { it.name == name }
/** JavaScript's `Number(text) || 0`. */
private fun numOr0(t: String) = jsNumber(t).let { if (it.isNaN()) 0.0 else it }

// ---------- parse.ts ----------

/** A format check: the file must look the way finance's export always looks. A failure blocks the import. */
private fun fmt(label: String, ok: Boolean, detail: String) = Check(label, ok, detail, true)
private fun absent(header: SheetRow, names: List<String>) = names.filter { colOf(header, it) < 0 }

enum class ReportKind(val key: String, val label: String) { Detailed("detailed", "Detailed Sales Report"), Weekly("weekly", "Australian Weekly Sales"), Daily("daily", "Daily Sales") }

/** Detailed Sales sheet tab to the store's name. A tab that is not here (GLEN, APL ITEMS) is reported, never guessed. */
val TAB_STORE: Map<String, String> = linkedMapOf(
    "ARTA" to "Artarmon", "ASPL" to "Aspley", "BROO" to "Brookvale", "BUND" to "Bundall", "CAMB" to "Cambridge", "CHEL" to "Cheltenham", "FORT" to "Fortitude Valley",
    "FYSH" to "Fyshwick", "KOTA" to "Kotara", "MACQ" to "Macquarie Park", "MARO" to "Maroochydore", "MILE" to "Mile End", "MOOR" to "Moore Park", "MORN" to "Mornington",
    "MTGR" to "Mt. Gravatt", "NORT" to "Northbridge", "NUNA" to "Nunawading", "PORT" to "Port Macquarie", "RHOD" to "Rhodes", "RICH" to "Richmond", "ROBI" to "Robina",
    "SOUT" to "South Wharf", "SUBI" to "Subiaco",
)

/** A store name reduced so "Mt Gravatt", "Mt. Gravatt" and "Mount Gravatt" are the same key ("Artarmon (Company)", as older reports write it, is "Artarmon"). */
fun storeKey(name: String) = name.lowercase().replace(Regex("\\((company|franchise|fran|co)\\)"), "").replace(Regex("\\bmount\\b"), "mt").replace(Regex("[^a-z0-9]"), "")

/** Which report a file is, from its name. */
fun kindOf(fileName: String): ReportKind? {
    val n = fileName.lowercase()
    return when { "detailed sales" in n -> ReportKind.Detailed; "australian weekly" in n -> ReportKind.Weekly; "daily sales" in n -> ReportKind.Daily; else -> null }
}

/** 2027 from "…FY2027-Week 10…" or "…FY27…". */
fun fyOf(fileName: String): Int? {
    val m = Regex("FY\\s*(\\d{4}|\\d{2})(?!\\d)", RegexOption.IGNORE_CASE).find(fileName) ?: return null
    val v = m.groupValues[1]
    return if (v.length == 2) 2000 + v.toInt() else v.toInt()
}
fun weekOfName(fileName: String): Int? = Regex("Week\\s*(\\d{1,2})(?!\\d)", RegexOption.IGNORE_CASE).find(fileName)?.groupValues?.get(1)?.toInt()

/** dd/mm/yyyy text to yyyy-mm-dd, or '' */
private fun dmy(s: String): String {
    val m = Regex("^(\\d{1,2})/(\\d{1,2})/(\\d{4}|\\d{2})$").find(s) ?: return ""
    val y = if (m.groupValues[3].length == 2) 2000 + m.groupValues[3].toInt() else m.groupValues[3].toInt()
    return "$y-${m.groupValues[2].padStart(2, '0')}-${m.groupValues[1].padStart(2, '0')}"
}

private fun addDays(iso: String, d: Long) = LocalDate.parse(iso).plusDays(d).toString()

// ---------- Detailed Sales Report: one sheet per store, one row per item ----------

/** One item row as the sheet gives it (an ItemSale without today's stock). */
data class ParsedItem(
    val itemCode: String, val description: String = "", val vendorNo: String? = null, val division: String? = null, val qty: Double = 0.0, val netSales: Double = 0.0,
    val storeRank: Int = 0, val groupQty: Double = 0.0, val groupNet: Double = 0.0, val storesStocking: Int = 0, val businessRank: Int = 0,
    val potentialSales: Double = 0.0, val potentialLoss: Double = 0.0, val moq: Double = 1.0,
)
/** BulkTotals the sheet states in its own header row, beside what the rows underneath add up to. They must agree. */
data class SheetTotals(
    val headerStock: Double = 0.0, val headerNet: Double = 0.0, val headerQty: Double = 0.0, val sumNet: Double = 0.0, val sumQty: Double = 0.0,
    val keptNet: Double = 0.0, val keptQty: Double = 0.0, val rows: Int = 0, val sheetWeek: Int = 0,
)
data class DetailedSheet(val tab: String, val storeName: String?, val a1: String, val items: List<ParsedItem>, val totals: SheetTotals)
data class DetailedResult(val week: Wk, val sheets: List<DetailedSheet>, val warnings: List<String>, val format: List<Check>)

/** Thrown when a report cannot be read; the message is for the person. */
class ReportError(message: String) : Exception(message)

private val DETAILED_HEADERS = listOf("No.", "Item Description", "MOQ", "Item Vendor No.", "Business Rank", "Item Division Code", "Inventory", "Net Sales", "QTY Sold", "Ranking", "No Stores Stocking", "Potential Sales", "Potential Sales Growth", "Potential Ranking", "Potential Loss")

private fun sameStore(a: String, b: String) = storeKey(a) == storeKey(b) || storeKey(a).startsWith(storeKey(b)) || storeKey(b).startsWith(storeKey(a))

fun parseDetailed(data: ByteArray, fileName: String): DetailedResult {
    val warnings = mutableListOf<String>()
    val wb = try { readWorkbook(data) { it in TAB_STORE } } catch (e: IllegalArgumentException) { throw ReportError(e.message ?: "That is not an Excel (.xlsx) file.") }
    val fy = fyOf(fileName) ?: throw ReportError("The file name has no financial year (like FY2027), so I cannot tell which year this is.")
    var week = weekOfName(fileName) ?: 0
    val sheets = mutableListOf<DetailedSheet>()
    val format = mutableListOf<Check>()
    for (s in wb) {
        if (s.hidden) continue
        if (s.name !in TAB_STORE) { warnings += "Sheet ${s.name} is not one of the stores, so it was skipped."; continue }
        val rows = s.rows
        val a1 = cellText(rows.getOrNull(0).at(0))
        val w = numOr0(cellText(rows.getOrNull(0).at(1)).replace(Regex("\\D"), "")).toInt()
        if (w != 0) { if (week != 0 && week != w) warnings += "Sheet ${s.name} says week $w but the first sheet said week $week."; if (week == 0) week = w }
        val hr = findRow(rows, 0, "No.", 12)
        if (hr < 0) { format += fmt("${s.name}: item table found", false, "No header row starting with \"No.\" in the first rows."); continue }
        val h = rows[hr]!!
        val lost = absent(h, DETAILED_HEADERS)
        val labels = (rows.getOrNull(hr - 1) ?: emptyList()).map(::cellText)
        val sw = labels.indexOf("STORE WEEKLY"); val gw = labels.indexOf("GROUP WEEKLY")
        val nets = h.map(::cellText).count { it == "Net Sales" }; val qtys = h.map(::cellText).count { it == "QTY Sold" }
        format += fmt("${s.name}: expected columns", lost.isEmpty() && nets >= 3 && qtys >= 3,
            if (lost.isNotEmpty()) "Missing: ${lost.joinToString(", ")}." else "Net Sales appears $nets times and QTY Sold $qtys (3 each expected: store week, store year to date, group week).")
        val cn = colOf(h, "Net Sales", 0); val cy = colOf(h, "Net Sales", 1); val cg = colOf(h, "Net Sales", 2); val yt = labels.indexOf("STORE YTD")
        format += fmt("${s.name}: store and group blocks in place", sw >= 0 && yt >= 0 && gw >= 0 && sw <= cn && cn < yt && yt <= cy && cy < gw && gw <= cg,
            "The STORE WEEKLY and GROUP WEEKLY labels are not above the columns they should be. The columns may have moved.")
        val cDesc = colOf(h, "Item Description"); val cMoq = colOf(h, "MOQ"); val cVendor = colOf(h, "Item Vendor No."); val cBrank = colOf(h, "Business Rank")
        val cDiv = colOf(h, "Item Division Code"); val cNet = colOf(h, "Net Sales", 0); val cQty = colOf(h, "QTY Sold", 0); val cRank = colOf(h, "Ranking")
        val cGnet = colOf(h, "Net Sales", 2); val cGqty = colOf(h, "QTY Sold", 2); val cStocking = colOf(h, "No Stores Stocking"); val cPsales = colOf(h, "Potential Sales")
        val cPloss = colOf(h, "Potential Loss")
        if (listOf(cDesc, cMoq, cVendor, cBrank, cDiv, cNet, cQty, cRank, cGnet, cGqty, cStocking, cPsales, cPloss).any { it < 0 }) continue // reported by the column check above
        val name = TAB_STORE.getValue(s.name)
        if (a1.isNotEmpty() && !sameStore(a1, name)) warnings += "Sheet ${s.name} says \"$a1\" in A1 but is filed under $name. I used the tab name."
        val items = mutableListOf<ParsedItem>()
        var sumNet = 0.0; var sumQty = 0.0; var nRows = 0
        for (r in hr + 1 until rows.size) {
            val row = rows[r]
            val code = cellText(row.at(0))
            if (row == null || code.isEmpty()) continue
            val qty = cellNum(row.at(cQty)); val rank = cellNum(row.at(cRank)); val loss = cellNum(row.at(cPloss))
            sumNet += cellNum(row.at(cNet)); sumQty += qty; nRows++
            if (qty == 0.0 && rank <= 0 && loss <= 0 && cellNum(row.at(cNet)) == 0.0) continue // only items with a sale, a refund, a rank or lost sales: the rest is the whole range
            items += ParsedItem(
                itemCode = code, description = cellText(row.at(cDesc)), vendorNo = cellText(row.at(cVendor)).ifEmpty { null }, division = cellText(row.at(cDiv)).ifEmpty { null },
                qty = qty, netSales = cellNum(row.at(cNet)), storeRank = maxOf(0, Math.round(rank).toInt()), groupQty = cellNum(row.at(cGqty)), groupNet = cellNum(row.at(cGnet)),
                storesStocking = Math.round(cellNum(row.at(cStocking))).toInt(), businessRank = Math.round(cellNum(row.at(cBrank))).toInt(), potentialSales = cellNum(row.at(cPsales)),
                potentialLoss = loss, moq = maxOf(1.0, cellNum(row.at(cMoq), 1.0)),
            )
        }
        val top = rows.getOrNull(0)
        val totals = SheetTotals(
            headerStock = cellNum(top.at(colOf(h, "Inventory Cost"))), headerNet = cellNum(top.at(cNet)), headerQty = cellNum(top.at(cQty)), sumNet = sumNet, sumQty = sumQty, rows = nRows, sheetWeek = w,
            keptNet = items.fold(0.0) { a, i -> a + i.netSales }, keptQty = items.fold(0.0) { a, i -> a + i.qty },
        )
        sheets += DetailedSheet(s.name, name, a1, items, totals)
    }
    val have = sheets.map { it.tab }.toSet()
    val gone = TAB_STORE.keys.filter { it !in have }
    // Not blocking by itself: a store that was not trading that week has no sheet. The weekly report decides (see crossDetailed): a store with sales but no sheet blocks.
    format += Check("All store sheets present", gone.isEmpty(), "No sheet for: ${gone.joinToString(", ")}. That is fine for a store that was not trading that week.", false)
    if (week == 0) throw ReportError("I cannot tell which week this is. Put it in the file name, like \"Week10\".")
    return DetailedResult(Wk(fy, week), sheets, warnings, format)
}

// ---------- Australian Weekly Sales: the Database sheet has every week, every store ----------

data class WeeklySummary(val ty: Double, val ly: Double, val week: Int)
data class WeeklyResult(val weeks: List<WeekDates>, val rows: List<StoreWeek>, val current: Wk, val warnings: List<String>, val format: List<Check>, val summary: WeeklySummary?)

private val WEEKLY_HEADERS = listOf("Store", "RM", "Co/Fran", "State", "Retail SQM", "Centre Type", "Week No", "L4L Adjust", "TY Sales", "LY Sales", "No. of transactions", "No. of transactions LY", "Member Sales", "Member Trans", "Stock", "SYS", "GP Wk", "GP Wk LY", "Qty Sold", "Basket Size")

fun parseWeekly(data: ByteArray, fileName: String): WeeklyResult {
    val warnings = mutableListOf<String>()
    val wb = try { readWorkbook(data) { it == "Database" || it == "Summary-Wk" } } catch (e: IllegalArgumentException) { throw ReportError(e.message ?: "That is not an Excel (.xlsx) file.") }
    val db = wb.sheet("Database")
    val sum = wb.sheet("Summary-Wk")
    if (db == null || db.rows.isEmpty()) throw ReportError("That file has no Database sheet.")
    val fy = fyOf(fileName) ?: throw ReportError("The file name has no financial year (like FY2027), so I cannot tell which year this is.")
    val hr = findRow(db.rows, 0, "Store", 8)
    if (hr < 0) throw ReportError("The Database sheet has no header row.")
    val h = db.rows[hr]!!
    fun c(n: String) = colOf(h, n)
    for (n in listOf("Store", "Co/Fran", "State", "Week No", "TY Sales", "LY Sales")) if (c(n) < 0) throw ReportError("The Database sheet has no \"$n\" column.")
    val wLost = absent(h, WEEKLY_HEADERS)
    val format = listOf(
        fmt("Database sheet: expected columns", wLost.isEmpty(), "Missing: ${wLost.joinToString(", ")}."),
        fmt("Summary-Wk sheet: expected layout", cellText(sum.row(0).at(0)) == "Current Week Report" && cellText(sum.row(0).at(6)) == "Week No." && cellText(sum.row(3).at(0)) == "Group Turnover",
            "The Summary-Wk sheet no longer has Current Week Report, Week No. and Group Turnover where they were."),
    )

    // The week the report was run for, and the Monday it starts on, from the Summary sheet (its "week beg" is the Sunday before).
    val cur = numOr0(cellText(sum.row(0).at(7))).toInt().takeIf { it != 0 } ?: weekOfName(fileName) ?: 0
    val begSerial = cellNum(sum.row(0).at(3))
    if (cur == 0) throw ReportError("I cannot tell which week this report is for.")
    var currentStart = ""
    if (begSerial > 40000) currentStart = addDays(excelDate(begSerial), 1)
    else warnings += "The Summary sheet has no week start date, so weeks are shown without dates until the Daily Sales file is imported."

    val rows = mutableListOf<StoreWeek>()
    val seen = LinkedHashSet<Int>()
    for (r in hr + 1 until db.rows.size) {
        val row = db.rows[r]
        val store = cellText(row.at(c("Store")))
        val wk = Math.round(cellNum(row.at(c("Week No")))).toInt()
        if (row == null || store.isEmpty() || wk == 0) continue
        seen += wk
        rows += StoreWeek(
            fy = fy, week = wk, storeId = null, storeName = store, coFran = cellText(row.at(c("Co/Fran"))), state = cellText(row.at(c("State"))), region = cellText(row.at(c("RM"))),
            centreType = cellText(row.at(c("Centre Type"))), retailSqm = cellNum(row.at(c("Retail SQM"))),
            tySales = cellNum(row.at(c("TY Sales"))), lySales = cellNum(row.at(c("LY Sales"))),
            tyTrans = Math.round(cellNum(row.at(c("No. of transactions")))), lyTrans = Math.round(cellNum(row.at(c("No. of transactions LY")))),
            memberSales = cellNum(row.at(c("Member Sales"))), memberTrans = Math.round(cellNum(row.at(c("Member Trans")))),
            stock = cellNum(row.at(c("Stock"))), sysSales = cellNum(row.at(c("SYS"))), gpTy = cellNum(row.at(c("GP Wk"))), gpLy = cellNum(row.at(c("GP Wk LY"))),
            qtySold = Math.round(cellNum(row.at(c("Qty Sold")))), basket = cellNum(row.at(c("Basket Size"))), l4lAdjust = cellNum(row.at(c("L4L Adjust"))),
        )
    }
    if (rows.isEmpty()) throw ReportError("The Database sheet has no rows.")
    val weeks = seen.sorted().map { w ->
        val start = if (currentStart.isNotEmpty()) addDays(currentStart, (w - cur) * 7L) else ""
        WeekDates(fy, w, start, if (start.isNotEmpty()) addDays(start, 6) else "")
    }
    // The report's own Group Turnover line for the current week: the Database rows for that week must add up to it.
    val g = sum.row(3)
    val summary = if (g != null && cellText(g.at(0)).lowercase() == "group turnover") WeeklySummary(cellNum(g.at(3)), cellNum(g.at(2)), cur) else null
    return WeeklyResult(weeks, rows, Wk(fy, cur), warnings, format, summary)
}

// ---------- Daily Sales: sales for each weekday, this year and last year ----------

data class DailyRow(val location: String, val storeName: String, val weekday: Int, val ty: Double, val ly: Double)
data class DailyTotal(val location: String, val storeName: String, val tyTotal: Double, val lyTotal: Double)
data class DailyResult(val week: Wk, val dates: WeekDates, val days: List<DailyRow>, val warnings: List<String>, val totals: List<DailyTotal>, val format: List<Check>)

private class DayBlock(val name: String, val d: List<Double>, val total: Double)

fun parseDaily(data: ByteArray, fileName: String): DailyResult {
    val warnings = mutableListOf<String>()
    val wb = try { readWorkbook(data) { it == "Daily Sales Report_Value" || Regex("^FY\\d\\d$").matches(it) } } catch (e: IllegalArgumentException) { throw ReportError(e.message ?: "That is not an Excel (.xlsx) file.") }
    val value = wb.sheet("Daily Sales Report_Value")
    val fy = fyOf(fileName)
    if (value == null || value.rows.isEmpty()) throw ReportError("That file has no \"Daily Sales Report_Value\" sheet.")
    if (fy == null) throw ReportError("The file name has no financial year (like FY2027), so I cannot tell which year this is.")
    val head: SheetRow = value.rows.getOrNull(2) ?: emptyList()
    val label = head.map(::cellText).firstOrNull { Regex("^\\d{4}-\\d{2} Week \\d+$").matches(it) } ?: ""
    val week = (Regex("Week (\\d+)").find(label)?.groupValues?.get(1)?.toInt() ?: 0).takeIf { it != 0 } ?: weekOfName(fileName) ?: 0
    if (week == 0) throw ReportError("I cannot tell which week this is.")
    // This year's block: seven numeric Tue to Sun serials after the Monday text date.
    val monIdx = head.indices.lastOrNull { val c = head[it]; c is String && dmy(c) != "" } ?: -1 // the later of the two Monday dates is this year's
    var start = if (monIdx >= 0) dmy(head[monIdx].toString()) else ""
    val sunSerial = if (monIdx >= 0) cellNum(head.at(monIdx + 6)) else 0.0
    if (start.isEmpty() && sunSerial > 40000) start = addDays(excelDate(sunSerial), -6)
    if (start.isEmpty()) throw ReportError("I cannot find this year's dates in the Daily Sales Report_Value sheet.")

    val days7 = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    val format = mutableListOf<Check>()
    val dayLabels = (value.rows.getOrNull(3) ?: emptyList()).map(::cellText)
    val tyDays = listOf(11, 12, 13, 14, 15, 16).map { cellNum(head.at(it)) }
    format += fmt("Daily Sales Report_Value: Mon to Sun twice, then Full Week",
        listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").all { d -> dayLabels.count { it == d } == 2 } && dayLabels.any { it.startsWith("Full Week") },
        "The weekday header row is not Mon to Sun for each year with a Full Week column.")
    format += fmt("This year's dates run Tuesday to Sunday in order", tyDays.withIndex().all { (i, d) -> if (i == 0) d > 40000 else d == tyDays[i - 1] + 1 }, "The date serials after the Monday date are not six days in a row.")
    fun grab(sheet: String): LinkedHashMap<String, DayBlock> {
        val s = wb.sheet(sheet)
        val out = LinkedHashMap<String, DayBlock>()
        if (s == null || s.rows.isEmpty()) return out
        val hr = findRow(s.rows, 1, "Location", 8)
        if (hr < 0) { format += fmt("$sheet: header row", false, "No row with Location in column B."); return out }
        val hh = (s.rows[hr] ?: emptyList()).map(::cellText)
        fun hhAt(i: Int) = hh.getOrNull(i) ?: ""
        format += fmt("$sheet: columns are Location, Store Name, Monday to Sunday, Total",
            hhAt(1) == "Location" && hhAt(2) == "Store Name" && days7.withIndex().all { (i, d) -> hhAt(3 + i) == d } && hhAt(10) == "Total",
            "Found: ${hh.subList(minOf(1, hh.size), minOf(11, hh.size)).joinToString(", ")}.")
        for (r in hr + 1 until s.rows.size) {
            val row = s.rows[r]
            val loc = cellText(row.at(1))
            if (row == null || loc.isEmpty()) continue
            out[loc.uppercase()] = DayBlock(cellText(row.at(2)), (3..9).map { cellNum(row.at(it)) }, cellNum(row.at(10)))
        }
        return out
    }
    val ty = grab("FY${fy.toString().takeLast(2)}")
    val ly = grab("FY${(fy - 1).toString().takeLast(2)}")
    if (ty.isEmpty()) throw ReportError("That file has no FY${fy.toString().takeLast(2)} sheet with store rows.")
    val days = mutableListOf<DailyRow>()
    for ((loc, t) in ty) {
        val l = ly[loc]
        if (l == null) warnings += "${t.name.ifEmpty { loc }} has no last-year days."
        t.d.forEachIndexed { i, v -> days += DailyRow(loc, t.name, i + 1, v, l?.d?.getOrNull(i) ?: 0.0) }
    }
    val totals = ty.map { (location, t) -> DailyTotal(location, t.name, t.total, ly[location]?.total ?: 0.0) }
    return DailyResult(Wk(fy, week), WeekDates(fy, week, start, addDays(start, 6)), days, warnings, totals, format)
}

data class StoreDayRows(val rows: List<StoreDay>, val unmatched: List<String>)

/** What an import of the daily report writes, once locations are matched to stores. */
fun toStoreDays(week: WeekRef, days: List<DailyRow>, idOf: (location: String, storeName: String) -> String?): StoreDayRows {
    val rows = mutableListOf<StoreDay>()
    val unmatched = LinkedHashSet<String>()
    for (d in days) {
        val id = idOf(d.location, d.storeName)
        if (id == null) { unmatched += d.storeName.ifEmpty { d.location }; continue }
        rows += StoreDay(week.fy, week.week, id, d.weekday, d.ty, d.ly)
    }
    return StoreDayRows(rows, unmatched.toList())
}

// ---------- import.ts: turns parsed reports into database rows, matching report names and codes to this app's stores ----------

class StoreIndex(val byName: Map<String, StoreRow>, val byCode: Map<String, StoreRow>)
fun indexStores(stores: List<StoreRow>) = StoreIndex(stores.associateBy { storeKey(it.name) }, stores.associateBy { it.code.uppercase() })

/** The code with a trailing C or F dropped is how NAV writes some locations (12113C, 3006C): try the name, then the exact code. */
fun findStore(ix: StoreIndex, name: String, code: String? = null): StoreRow? =
    (if (name.isNotEmpty()) ix.byName[storeKey(name)] else null) ?: (if (!code.isNullOrEmpty()) ix.byCode[code.uppercase()] else null)

data class Preview(val label: String, val matched: Int, val total: Int, val unmatched: List<String>, val note: String? = null)

private fun closedOrShop(coFran: String) = coFran == "Closed" || coFran == "eShop"

data class WeeklyRows(val rows: List<StoreWeek>, val preview: Preview)
fun weeklyRows(r: WeeklyResult, ix: StoreIndex): WeeklyRows {
    val unmatched = LinkedHashSet<String>()
    val rows = r.rows.map { w ->
        val s = if (closedOrShop(w.coFran)) null else findStore(ix, w.storeName)
        if (s == null && !closedOrShop(w.coFran)) unmatched += w.storeName
        w.copy(storeId = s?.id)
    }
    val trading = rows.filter { !closedOrShop(it.coFran) }
    return WeeklyRows(rows, Preview("Weekly sales", trading.count { it.storeId != null }, trading.size, unmatched.toList()))
}

data class DetailedRow(val item: ParsedItem, val storeId: String, val fy: Int, val week: Int)

/** One row for each store and item, whatever the sheet repeats. The same rule the import saves with, so the check can add up exactly what is saved. */
fun dedupeItems(rows: List<DetailedRow>): List<DetailedRow> {
    val m = LinkedHashMap<String, DetailedRow>()
    for (x in rows) m[x.storeId + "|" + x.item.itemCode] = x
    return m.values.toList()
}

data class DetailedRows(val rows: List<DetailedRow>, val preview: Preview)
fun detailedRows(r: DetailedResult, ix: StoreIndex): DetailedRows {
    val unmatched = mutableListOf<String>()
    val rows = mutableListOf<DetailedRow>()
    var matched = 0
    for (s in r.sheets) {
        val st = s.storeName?.let { findStore(ix, it) }
        if (st == null) { unmatched += s.storeName ?: s.tab; continue }
        matched++
        for (i in s.items) rows += DetailedRow(i, st.id, r.week.fy, r.week.week)
    }
    return DetailedRows(rows, Preview("Detailed sales", matched, r.sheets.size, unmatched, "${localeNum(rows.size)} item rows"))
}

data class DailyRows(val rows: List<StoreDay>, val preview: Preview)
fun dailyRows(r: DailyResult, ix: StoreIndex): DailyRows {
    val out = toStoreDays(r.week, r.days) { loc, name -> findStore(ix, name, loc)?.id }
    val stores = r.days.map { it.location }.toSet().size
    return DailyRows(out.rows, Preview("Daily sales", stores - out.unmatched.size, stores, out.unmatched))
}

// ---------- validate.ts ----------
// The gate before anything is saved. Every figure that goes in must agree with a total the report states for itself, or with another report of
// the same week. A failed check blocks the import: a wrong number in front of a store is worse than a late one.

private const val TOL = 0.5 // a few cents of rounding in the sheet, never a real difference
private fun near(a: Double, b: Double, tol: Double = TOL) = abs(a - b) <= tol
private fun n2(n: Double) = money2(n).removePrefix("−").removePrefix("$").let { if (n < 0) "-$it" else it }

/** Marks each check that starts with a store's name ("Robina: ...") as being about that store. */
fun tagStores(checks: List<Check>, names: List<String>): List<Check> = checks.map { c ->
    var store = c.store
    for (n in names) if (c.label.startsWith("$n:")) store = storeKey(n)
    if (store == c.store) c else c.copy(store = store)
}

data class Skip(val name: String, val why: String)
data class Loadable(val load: List<String>, val skip: List<Skip>)

/**
 * A Detailed report blocked only by some stores' sheets can still load the stores that pass. Null when something that is not about one store
 * blocks it (the file as a whole is wrong), or when there is nothing to load or nothing to skip.
 */
fun loadableStores(checks: List<Check>, names: List<String>): Loadable? {
    val stops = checks.filter { it.blocking && !it.ok }
    if (stops.isEmpty() || stops.any { it.store == null }) return null
    val why = LinkedHashMap<String, Check>()
    for (c in stops.reversed()) why[c.store!!] = c // the first failure for each store wins, as the web's reversed Map does
    val skip = names.filter { why.containsKey(storeKey(it)) }.map { Skip(it, why.getValue(storeKey(it)).detail) }
    val load = names.filter { !why.containsKey(storeKey(it)) }
    return if (skip.isNotEmpty() && load.isNotEmpty()) Loadable(load, skip) else null
}
fun failures(checks: List<Check>) = checks.filter { !it.ok }

fun checkDetailed(r: DetailedResult): List<Check> {
    val out = r.format.toMutableList()
    for (s in r.sheets) {
        val t = s.totals
        val who = s.storeName ?: s.tab
        out += Check("$who: net sales add up", near(t.headerNet, t.sumNet), "The sheet says ${n2(t.headerNet)}; its ${localeNum(t.rows)} item rows add up to ${n2(t.sumNet)}.", true)
        out += Check("$who: units add up", near(t.headerQty, t.sumQty), "The sheet says ${jsNum(t.headerQty)}; its item rows add up to ${jsNum(t.sumQty)}.", true)
        out += Check("$who: nothing dropped", near(t.keptNet, t.sumNet) && near(t.keptQty, t.sumQty), "Kept rows add up to ${n2(t.keptNet)} and ${jsNum(t.keptQty)} units; all rows ${n2(t.sumNet)} and ${jsNum(t.sumQty)}.", true)
        val seen = HashSet<String>(); var dup = 0
        for (i in s.items) { if (i.itemCode in seen) dup++; seen += i.itemCode }
        out += Check("$who: no repeated items", dup == 0, "$dup item code${if (dup == 1) " appears" else "s appear"} more than once.", true)
        out += Check("$who: right week", t.sheetWeek == 0 || t.sheetWeek == r.week.week, "The sheet says week ${t.sheetWeek}; the file name says week ${r.week.week}.", true)
    }
    return tagStores(out, r.sheets.map { it.storeName ?: it.tab })
}

fun checkWeekly(r: WeeklyResult): List<Check> {
    val out = r.format.toMutableList()
    val cur = r.rows.filter { it.week == r.current.week }
    val ty = cur.fold(0.0) { a, x -> a + x.tySales }
    val ly = cur.fold(0.0) { a, x -> a + x.lySales }
    val sm = r.summary
    if (sm != null) {
        out += Check("Week ${r.current.week} sales add up to the report's total", near(ty, sm.ty), "Store rows add up to ${n2(ty)}; the report's Group Turnover says ${n2(sm.ty)}.", true)
        out += Check("Week ${r.current.week} last year adds up to the report's total", near(ly, sm.ly), "Store rows add up to ${n2(ly)}; the report's Group Turnover says ${n2(sm.ly)}.", true)
    } else out += Check("Report total found", false, "The Summary-Wk sheet has no Group Turnover line, so the store rows could not be checked against a total.", false)
    val keys = HashSet<String>(); var dup = 0
    for (x in r.rows) { val k = "${x.week}|${x.storeName}|${x.coFran}"; if (k in keys) dup++; keys += k }
    out += Check("No repeated store and week", dup == 0, "$dup store and week rows appear more than once.", true)
    val weeks = r.rows.map { it.week }.toSet()
    val missing = (1..r.current.week).filter { it !in weeks }
    out += Check("Weeks 1 to ${r.current.week} all present", missing.isEmpty(), "Missing: ${missing.joinToString(", ")}.", false)
    val neg = r.rows.count { it.tySales < 0 || it.lySales < 0 }
    out += Check("No negative sales", neg == 0, "$neg rows have negative sales.", true)
    return out
}

fun checkDaily(r: DailyResult): List<Check> {
    val out = r.format.toMutableList()
    for (t in r.totals) {
        val d = r.days.filter { it.location == t.location }
        val ty = d.fold(0.0) { a, x -> a + x.ty }
        val ly = d.fold(0.0) { a, x -> a + x.ly }
        out += Check("${t.storeName.ifEmpty { t.location }}: days add up to the week", d.size == 7 && near(ty, t.tyTotal) && (t.lyTotal == 0.0 || near(ly, t.lyTotal)),
            "${d.size} days. This year adds up to ${n2(ty)} (the sheet says ${n2(t.tyTotal)}); last year ${n2(ly)} (the sheet says ${n2(t.lyTotal)}).", true)
    }
    return out
}

/**
 * Proves each Detailed Sales sheet belongs to the store it is filed under. A sheet's header holds the store's total stock at cost, and the
 * weekly report holds the same figure for each store, so the two must agree to the cent. `proven` holds the stores whose sheet agrees with a
 * Power BI item export of the same week, item by item. For those the sheet is known to be the right store, so a stock figure that differs from
 * the weekly report is noted instead of blocking.
 */
fun crossDetailed(weekly: WeeklyResult, detailed: DetailedResult, proven: Set<String> = emptySet()): List<Check> {
    if (weekly.current.fy != detailed.week.fy) return emptyList()
    val wk = LinkedHashMap<String, StoreWeek>()
    for (x in weekly.rows.filter { it.week == detailed.week.week }) wk[storeKey(x.storeName)] = x
    if (wk.isEmpty()) return emptyList()
    val out = mutableListOf<Check>()
    for (s in detailed.sheets) {
        val w = s.storeName?.let { wk[storeKey(it)] }
        if (w == null) { out += Check("${s.storeName ?: s.tab}: found in the weekly report", false, "No store with this name in the weekly report for the same week.", true); continue }
        val known = storeKey(s.storeName ?: s.tab) in proven
        out += Check("${s.storeName}: stock matches the weekly report", near(s.totals.headerStock, w.stock, 1.0),
            if (known) "The sheet's stock at cost is ${n2(s.totals.headerStock)} but the weekly report has ${n2(w.stock)}. The Power BI item export proves the sheet is ${w.storeName}, so the difference is in the weekly report's stock figure, not in this sheet."
            else "The sheet's stock at cost is ${n2(s.totals.headerStock)} but the weekly report has ${n2(w.stock)} for ${w.storeName}. The sheet may belong to a different store.",
            !known)
        // The items a store sold in a week are part of what it sold in that week, so they cannot add up to more than its weekly sales. Across the real
        // FY27 weeks the item sheets come to 71% to 90% of the weekly sales; a sheet above 102% holds figures from somewhere else.
        if (w.tySales > 0) out += Check("${s.storeName}: item sales fit inside the week's sales", s.totals.sumNet <= w.tySales * 1.02,
            "The item sheet adds up to ${n2(s.totals.sumNet)} of net sales but the weekly report says the whole store sold ${n2(w.tySales)}. The sheet probably holds another week or another store.", true)
    }
    // A store the weekly report shows trading but with no sheet here is shown, never hidden: its items are missing for this week. The other stores
    // are still right, so this does not block (the first weeks of FY27 came without a Cambridge sheet).
    val have = detailed.sheets.map { storeKey(it.storeName ?: it.tab) }.toSet()
    for ((tab, name) in TAB_STORE) {
        val w = if (storeKey(name) in have) null else wk[storeKey(name)]
        if (w != null && !closedOrShop(w.coFran) && w.tySales != 0.0) out += Check("$name: items missing this week", false,
            "The weekly report shows ${n2(w.tySales)} of sales for $name but this file has no $tab sheet, so $name has no item figures for this week.", false)
    }
    return tagStores(out, detailed.sheets.map { it.storeName ?: it.tab })
}

/** The daily and weekly reports are different exports of the same sales, so a store's seven days must equal its week. */
fun crossCheck(weekly: WeeklyResult, daily: DailyResult): List<Check> {
    if (weekly.current.fy != daily.week.fy || weekly.current.week != daily.week.week) return emptyList()
    val wk = LinkedHashMap<String, StoreWeek>()
    for (x in weekly.rows.filter { it.week == daily.week.week }) wk[storeKey(x.storeName)] = x
    val out = mutableListOf<Check>()
    val inDaily = daily.totals.map { storeKey(it.storeName) }.toSet()
    val missing = wk.values.filter { !closedOrShop(it.coFran) && storeKey(it.storeName) !in inDaily }.map { it.storeName }
    if (missing.isNotEmpty()) out += Check("Every trading store is in the daily report", false, "In the weekly report but not the daily one, so they will have no day-by-day figures: ${missing.joinToString(", ")}.", false)
    for (t in daily.totals) {
        val w = wk[storeKey(t.storeName)]
        if (w == null) { out += Check("${t.storeName}: in the weekly report", false, "This store is in the daily report but not the weekly one.", false); continue }
        out += Check("${t.storeName}: daily matches weekly", near(w.tySales, t.tyTotal, 1.0) && (t.lyTotal == 0.0 || near(w.lySales, t.lyTotal, 1.0)),
            "Weekly says ${n2(w.tySales)} (last year ${n2(w.lySales)}); daily says ${n2(t.tyTotal)} (last year ${n2(t.lyTotal)}).", true)
    }
    return out
}

// ---------- reference.ts ----------
// The Power BI "Export data" matrix (item by store: net sales, units, rank) used as an independent check on the Detailed Sales Report of the same
// week. Nothing from it is saved. If a store's sheet agrees with it item by item, that proves the sheet belongs to that store and its sales and
// units are right, whatever else is wrong around it; if it does not agree, the sheet is blocked and the first differences are shown.

data class RefItem(val net: Double, val qty: Double)
data class ReferenceExport(val fy: Int, val week: Int, val stores: Map<String, Map<String, RefItem>>, val items: Int)

private fun refDecode(s: String) = s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'")
private fun jsString(v: Any?): String = when (v) { null -> ""; is Double -> jsNum(v); else -> v.toString() }
private fun jsToNumber(v: Any?): Double = when (v) { null -> 0.0; is Double -> v; is Boolean -> if (v) 1.0 else 0.0; else -> jsNumber(v.toString()) }

private val REF_ROW = Regex("<(?:x:)?row\\b[^>]*>([\\s\\S]*?)</(?:x:)?row>")
private val REF_CELL = Regex("<(?:x:)?c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:x:)?c>)")
private val REF_T = Regex("<(?:x:)?t\\b[^>]*>([\\s\\S]*?)</(?:x:)?t>")
private val REF_V = Regex("<(?:x:)?v>([\\s\\S]*?)</(?:x:)?v>")

/** The export, or null when the file is not one. The name does not matter: the file says what it is (a sheet called Export, Col_Name in A1, the filters in the last row). */
fun parseReference(data: ByteArray): ReferenceExport? {
    val z = HashMap<String, String>()
    unzipText(data, { it == "xl/workbook.xml" || it == "xl/worksheets/sheet1.xml" }) { n, t -> z[n] = t }
    val book = z["xl/workbook.xml"] ?: return null
    val xml = z["xl/worksheets/sheet1.xml"] ?: return null
    if (!Regex("name=\"Export\"").containsMatchIn(book)) return null
    val rows: List<List<Any?>> = REF_ROW.findAll(xml).map { m ->
        REF_CELL.findAll(m.groupValues[1]).map { c ->
            val inner = c.groups[2]?.value ?: ""
            if (Regex("t=\"inlineStr\"").containsMatchIn(c.groupValues[1])) refDecode(REF_T.find(inner)?.groupValues?.get(1) ?: "")
            else {
                val v = REF_V.find(inner)?.groupValues?.get(1)
                if (v == null || v == "") null else jsNumber(v)
            }
        }.toList()
    }.toList()
    if (rows.size < 4 || rows[0].getOrNull(0) != "Col_Name" || rows[1].getOrNull(0) != "No." || "Store Sales LCY" !in rows[1] || "Store Sales Qty" !in rows[1]) return null
    val filters = jsString(rows[rows.size - 1].getOrNull(0))
    val m = Regex("FY\\s*(\\d{4})\\s*Week\\s*(\\d{1,2})", RegexOption.IGNORE_CASE).find(filters) ?: return null
    val head = rows[0]; val sub = rows[1]
    val stores = LinkedHashMap<String, LinkedHashMap<String, RefItem>>()
    data class Col(val name: String, val net: Int, val qty: Int)
    val cols = mutableListOf<Col>()
    for (c in 1 until head.size) {
        val name = jsString(head[c])
        if (name.isEmpty() || name == "Total" || name.uppercase() == "ONLINE" || sub.getOrNull(c) != "Store Sales LCY") continue
        if (sub.getOrNull(c + 1) == "Store Sales Qty") { cols += Col(name, c, c + 1); stores[name] = LinkedHashMap() }
    }
    var items = 0
    for (r in rows.drop(2)) {
        val code = jsString(r.getOrNull(0))
        if (code.isEmpty() || code == "Total" || code.startsWith("Applied")) continue
        items++
        for (col in cols) {
            val net = jsToNumber(r.getOrNull(col.net)); val qty = jsToNumber(r.getOrNull(col.qty))
            if (net != 0.0 || qty != 0.0) stores.getValue(col.name)[code] = RefItem(net, qty)
        }
    }
    return ReferenceExport(m.groupValues[1].toInt(), m.groupValues[2].toInt(), stores, items)
}

/** The reference's store for a sheet's store. "Macquarie Park F" in the export is the store the sheet calls "Macquarie Park". */
private fun refStore(ref: ReferenceExport, name: String): String? {
    val k = storeKey(name)
    val names = ref.stores.keys
    return names.firstOrNull { storeKey(it) == k } ?: names.firstOrNull { val x = storeKey(it); x.startsWith(k) && x.length - k.length <= 1 }
}
private const val TOL_NET = 0.01
private const val TOL_QTY = 0.001

data class RefResult(val checks: List<Check>, val proven: Set<String>)

/** Compares each store's sheet with the export, item by item. `proven` holds the stores whose sheet agrees on every item. */
fun crossReference(ref: ReferenceExport, detailed: DetailedResult): RefResult {
    val checks = mutableListOf<Check>(); val proven = LinkedHashSet<String>()
    if (ref.fy != detailed.week.fy || ref.week != detailed.week.week) return RefResult(checks, proven)
    for (s in detailed.sheets) {
        val name = s.storeName ?: s.tab
        val rs = s.storeName?.let { refStore(ref, it) }
        if (rs == null) { checks += Check("$name: in the Power BI item export", false, "The export has no columns for this store, so it could not be compared.", false, storeKey(name)); continue }
        val mine = s.items.associateBy { it.itemCode }
        // Two different problems. A figure that is WRONG blocks the store: saving it would put a wrong number in front of people. An item the sheet
        // simply LEAVES OUT is shown with its sales and units but does not block: nothing that would be saved is incorrect, one item is just absent.
        val wrong = mutableListOf<String>(); val left = mutableListOf<Pair<String, RefItem>>()
        var shared = 0
        for ((code, x) in ref.stores.getValue(rs)) {
            val i = mine[code]
            if (i == null) { left += code to x; continue }
            shared++
            if (abs(i.netSales - x.net) > TOL_NET || abs(i.qty - x.qty) > TOL_QTY) wrong += "$code: sheet sales ${jsFixed(i.netSales, 2)} and units ${jsNum(i.qty)}, export sales ${jsFixed(x.net, 2)} and units ${jsNum(x.qty)}"
        }
        val ok = wrong.isEmpty() && shared > 0
        if (ok) proven += storeKey(name)
        checks += Check("$name: matches the Power BI item export", ok,
            if (ok) "All $shared items the sheet shares with the export agree on sales and units."
            else "${if (wrong.isNotEmpty()) wrong.size else shared} of $shared shared items disagree. For example: ${wrong.take(3).joinToString("; ")}. The sheet probably has shifted columns or belongs to another week.",
            true, storeKey(name))
        if (left.isNotEmpty()) checks += Check("$name: items the sheet leaves out", false,
            "The export has ${left.size} item${if (left.size == 1) "" else "s"} with sales that the Detailed sheet does not list: ${left.take(4).joinToString(", ") { (c, x) -> "$c (sales ${jsFixed(x.net, 2)}, units ${jsNum(x.qty)})" }}${if (left.size > 4) " and ${left.size - 4} more" else ""}. Together ${jsFixed(left.fold(0.0) { a, l -> a + l.second.net }, 2)} of sales and ${jsNum(left.fold(0.0) { a, l -> a + l.second.qty })} units. They will be missing from this store's item history for the week.",
            false, storeKey(name))
    }
    return RefResult(checks, proven)
}

// ---------- folder.ts: which file is which, which weeks are covered, and which are missing ----------

interface Named { val name: String; val lastModified: Long }

class PlannedWeek<T : Named>(
    val fy: Int,
    val week: Int,
    val files: MutableMap<ReportKind, T> = LinkedHashMap(),
    val covered: Boolean = false, // no file of its own, but the newest weekly report of that year holds this week
    val ignored: MutableList<String> = mutableListOf(), // a second copy of a file for the same week (the older one is left out)
)
data class Unknown<T>(val name: String, val why: String, val file: T)
class FolderPlan<T : Named>(
    val weeks: List<PlannedWeek<T>>,
    /** The weekly report with the highest week of each year. It holds every week up to there, so it is the one that is imported. */
    val latestWeekly: Map<Int, T>,
    /** Files whose name does not say what they are. The screen asks the file itself: a Power BI item export is recognised by its content. */
    val unknown: List<Unknown<T>>,
)

fun <T : Named> planFolder(files: List<T>): FolderPlan<T> {
    val by = LinkedHashMap<String, PlannedWeek<T>>()
    val unknown = mutableListOf<Unknown<T>>()
    for (f in files) {
        if (!Regex("\\.xlsx$", RegexOption.IGNORE_CASE).containsMatchIn(f.name) || f.name.startsWith("~$")) continue
        val kind = kindOf(f.name); val fy = fyOf(f.name); val week = weekOfName(f.name)
        if (kind == null) { unknown += Unknown(f.name, "The name does not say Detailed Sales, Australian Weekly or Daily Sales.", f); continue }
        if (fy == null || week == null || week == 0) { unknown += Unknown(f.name, "The name needs the year and week, like FY2027 and Week 10.", f); continue }
        val key = "$fy|$week"
        val w = by.getOrPut(key) { PlannedWeek(fy, week) }
        val had = w.files[kind]
        if (had == null) w.files[kind] = f
        else if (f.lastModified > had.lastModified) { w.ignored += had.name; w.files[kind] = f } // two copies: the newer file wins
        else w.ignored += f.name
    }
    val latestWeekly = LinkedHashMap<Int, T>()
    for (w in by.values) {
        val f = w.files[ReportKind.Weekly] ?: continue
        val have = latestWeekly[w.fy]
        if (have == null || weekOfName(have.name)!! < w.week) latestWeekly[w.fy] = f
    }
    // Weeks with no file of their own but inside the newest weekly report of their year are still listed, so a gap is visible.
    for ((fy, f) in latestWeekly) {
        val top = weekOfName(f.name)!!
        for (wk in 1..top) if (!by.containsKey("$fy|$wk")) by["$fy|$wk"] = PlannedWeek(fy, wk, covered = true)
    }
    val weeks = by.values.sortedWith(compareBy({ it.fy }, { it.week }))
    return FolderPlan(weeks, latestWeekly, unknown)
}

// ---------- bulk.ts ----------
// Loads a whole folder of past weeks, one week at a time, with the same checks as the single-file upload. A week that fails a blocking check is
// skipped and says why; the rest still load. After saving, what is in the database is read back and compared with the totals of the files
// themselves, to the cent. Nothing is estimated or filled in. With dryRun nothing is saved: it reads and checks everything and reports.

enum class Status(val key: String) { Waiting("waiting"), Working("working"), Ok("ok"), Loaded("loaded"), Blocked("blocked"), Error("error"), None("none"), Covered("covered") }
/** Rows and two totals. weekly: this year's and last year's sales; items: net sales and units; days: this year's and last year's sales. */
data class BulkTotals(val rows: Int, val a: Double, val b: Double)
data class Step(val status: Status, val file: String? = null, val source: BulkTotals? = null, val saved: BulkTotals? = null, val verified: Boolean? = null, val why: List<String>? = null, val notes: List<String>? = null)
data class WeekState(val fy: Int, val week: Int, val weekly: Step, val daily: Step, val detailed: Step) {
    fun step(k: ReportKind) = when (k) { ReportKind.Weekly -> weekly; ReportKind.Daily -> daily; ReportKind.Detailed -> detailed }
    fun with(k: ReportKind, s: Step) = when (k) { ReportKind.Weekly -> copy(weekly = s); ReportKind.Daily -> copy(daily = s); ReportKind.Detailed -> copy(detailed = s) }
}
/** A file in a chosen folder, read only when it is needed. */
interface BulkFile : Named { suspend fun bytes(): ByteArray }

/** What sales_year_totals calls each report. */
fun savedSource(k: ReportKind) = when (k) { ReportKind.Weekly -> "weekly"; ReportKind.Daily -> "days"; ReportKind.Detailed -> "items" }
data class SavedTotals(val week: Int, val source: String, val rows: Int, val a: Double, val b: Double)
data class ImportResult(val rows: Int, val unmatched: List<String>, val note: String? = null)

/** The saves a folder import makes (the web's salesApi), so the steps here can be read without a database. */
interface SalesWriter {
    suspend fun importWeekly(r: WeeklyResult, stores: List<StoreRow>, by: String): ImportResult
    suspend fun importDaily(r: DailyResult, stores: List<StoreRow>, by: String): ImportResult
    suspend fun importDetailed(r: DetailedResult, stores: List<StoreRow>, by: String, onProgress: (done: Int, total: Int) -> Unit): ImportResult
    suspend fun yearTotals(fy: Int): List<SavedTotals>
}

private fun cents(n: Double) = Math.round(n * 100)
/** The saved figures equal the file's: the same number of rows and the same totals to the cent. */
fun sameTotals(a: BulkTotals, b: BulkTotals) = a.rows == b.rows && cents(a.a) == cents(b.a) && cents(a.b) == cents(b.b)

private fun whyOf(checks: List<Check>) = failures(checks).filter { it.blocking }.take(5).map { "${it.label}: ${it.detail}" }
private fun notesOf(checks: List<Check>) = failures(checks).filter { !it.blocking }.take(5).map { "${it.label}: ${it.detail}" }
/** The error's own words; a blank message is never shown as a blank. */
private fun exact(e: Throwable, fallback: String) = e.message?.takeIf { it.isNotBlank() } ?: "$fallback It stopped without giving a reason."

fun <T : BulkFile> initialState(plan: FolderPlan<T>): List<WeekState> {
    val latest = plan.latestWeekly.values.map { it.name }.toSet()
    fun step(f: T?, covered: Boolean = false) = if (f != null) Step(Status.Waiting, file = f.name) else Step(if (covered) Status.Covered else Status.None)
    return plan.weeks.map { w ->
        val weekly = w.files[ReportKind.Weekly]
        WeekState(
            w.fy, w.week,
            // A weekly report that is not the newest of its year is not saved by itself: the newest one holds the same weeks.
            weekly = if (weekly != null && weekly.name !in latest) Step(Status.Covered, file = weekly.name) else step(weekly, w.covered),
            daily = step(w.files[ReportKind.Daily]),
            detailed = step(w.files[ReportKind.Detailed]),
        )
    }
}

class FolderContext(val stores: List<StoreRow>, val email: String, val dryRun: Boolean, val references: List<ReferenceExport> = emptyList())

suspend fun <T : BulkFile> importFolder(plan: FolderPlan<T>, ctx: FolderContext, api: SalesWriter, onChange: (List<WeekState>) -> Unit, stop: () -> Boolean): List<WeekState> {
    val ix = indexStores(ctx.stores)
    val state = initialState(plan).toMutableList()
    fun put(fy: Int, week: Int, kind: ReportKind, change: (Step) -> Step) {
        val i = state.indexOfFirst { it.fy == fy && it.week == week }
        if (i < 0) return
        state[i] = state[i].with(kind, change(state[i].step(kind)))
        onChange(state.toList())
    }
    val parsedWeekly = HashMap<String, WeeklyResult>() // weekly reports are small; each is read once
    suspend fun weeklyOf(f: T): WeeklyResult = parsedWeekly[f.name] ?: parseWeekly(f.bytes(), f.name).also { parsedWeekly[f.name] = it }
    val ok = if (ctx.dryRun) Status.Ok else Status.Loaded

    // 1. The newest weekly report of each year holds every week up to it, so it is the one that is saved.
    for ((fy, f) in plan.latestWeekly) {
        if (stop()) break
        val top = weekOfName(f.name)!!
        put(fy, top, ReportKind.Weekly) { it.copy(status = Status.Working) }
        try {
            val d = weeklyOf(f)
            val checks = checkWeekly(d)
            if (blocked(checks)) { put(fy, top, ReportKind.Weekly) { it.copy(status = Status.Blocked, why = whyOf(checks)) }; continue }
            val unmatched = d.rows.filter { !closedOrShop(it.coFran) && !ix.byName.containsKey(storeKey(it.storeName)) }.map { it.storeName }.distinct()
            if (!ctx.dryRun) api.importWeekly(d, ctx.stores, ctx.email)
            for (wk in d.rows.map { it.week }.distinct()) {
                val rows = d.rows.filter { it.week == wk }
                put(fy, wk, ReportKind.Weekly) {
                    it.copy(
                        status = ok, file = f.name, source = BulkTotals(rows.size, rows.fold(0.0) { a, x -> a + x.tySales }, rows.fold(0.0) { a, x -> a + x.lySales }),
                        notes = if (wk == top) listOf("This file holds weeks 1 to $top of FY${fy.toString().takeLast(2)}; all of them are ${if (ctx.dryRun) "checked" else "saved"}.") + notesOf(checks) +
                            (if (unmatched.isNotEmpty()) listOf("Stores in the report that this app does not have, so no store sees them: ${unmatched.joinToString(", ")}.") else emptyList()) else null,
                    )
                }
            }
        } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; put(fy, top, ReportKind.Weekly) { it.copy(status = Status.Error, why = listOf(exact(e, "Could not save."))) } }
    }

    // 2. Each week's daily and item reports, oldest first, compared with the weekly report of the same week (or the next one that holds it).
    for (w in plan.weeks) {
        if (stop()) break
        val own = w.files[ReportKind.Weekly]?.let { runCatching { weeklyOf(it) }.getOrNull() }
        val later = plan.weeks.filter { it.fy == w.fy && it.week > w.week && it.files[ReportKind.Weekly] != null }.minByOrNull { it.week }
        val ref = own ?: later?.files?.get(ReportKind.Weekly)?.let { runCatching { weeklyOf(it) }.getOrNull() }

        w.files[ReportKind.Daily]?.let { file ->
            put(w.fy, w.week, ReportKind.Daily) { it.copy(status = Status.Working) }
            try {
                val d = parseDaily(file.bytes(), file.name)
                val checks = checkDaily(d) + (if (ref != null && ref.current.week == w.week) crossCheck(ref, d) else emptyList())
                if (blocked(checks)) put(w.fy, w.week, ReportKind.Daily) { it.copy(status = Status.Blocked, why = whyOf(checks)) }
                else {
                    val r = dailyRows(d, ix)
                    if (!ctx.dryRun) api.importDaily(d, ctx.stores, ctx.email)
                    put(w.fy, w.week, ReportKind.Daily) {
                        it.copy(status = ok, source = BulkTotals(r.rows.size, r.rows.fold(0.0) { a, x -> a + x.ty }, r.rows.fold(0.0) { a, x -> a + x.ly }),
                            notes = notesOf(checks) + (if (r.preview.unmatched.isNotEmpty()) listOf("Not in this app, so left out: ${r.preview.unmatched.joinToString(", ")}.") else emptyList()))
                    }
                }
            } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; put(w.fy, w.week, ReportKind.Daily) { it.copy(status = Status.Error, why = listOf(exact(e, "Could not read the file."))) } }
        }

        if (stop()) break
        w.files[ReportKind.Detailed]?.let { file ->
            put(w.fy, w.week, ReportKind.Detailed) { it.copy(status = Status.Working) }
            try {
                val d = parseDetailed(file.bytes(), file.name)
                // Power BI item exports of the same week prove which stores' sheets are right, item by item.
                val proven = HashSet<String>(); val refChecks = mutableListOf<Check>()
                for (rf in ctx.references) if (rf.fy == d.week.fy && rf.week == d.week.week) { val r = crossReference(rf, d); refChecks += r.checks; proven += r.proven }
                val checks = checkDetailed(d) + refChecks + (if (ref != null) crossDetailed(ref, d, proven) else emptyList())
                if (blocked(checks)) put(w.fy, w.week, ReportKind.Detailed) { it.copy(status = Status.Blocked, why = whyOf(checks)) }
                else {
                    val r = detailedRows(d, ix)
                    val kept = dedupeItems(r.rows)
                    val saved = if (ctx.dryRun) null else api.importDetailed(d, ctx.stores, ctx.email) { n, total ->
                        put(w.fy, w.week, ReportKind.Detailed) { it.copy(status = Status.Working, notes = listOf("Saving ${localeNum(n)} of ${localeNum(total)} rows")) }
                    }
                    put(w.fy, w.week, ReportKind.Detailed) {
                        it.copy(status = ok, source = BulkTotals(kept.size, kept.fold(0.0) { a, x -> a + x.item.netSales }, kept.fold(0.0) { a, x -> a + x.item.qty }),
                            notes = notesOf(checks) + listOfNotNull(saved?.note) + (if (r.preview.unmatched.isNotEmpty()) listOf("Not in this app, so left out: ${r.preview.unmatched.joinToString(", ")}.") else emptyList()))
                    }
                }
            } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; put(w.fy, w.week, ReportKind.Detailed) { it.copy(status = Status.Error, why = listOf(exact(e, "Could not read the file."))) } }
        }
    }

    // 3. Read back what is saved and compare it with each file's own totals. Any difference is shown, never smoothed over.
    if (!ctx.dryRun && !stop()) {
        val saved = HashMap<Int, List<SavedTotals>>()
        for (fy in state.map { it.fy }.toSet()) {
            try { saved[fy] = api.yearTotals(fy) } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                saved[fy] = emptyList()
                for (s in state.filter { it.fy == fy }.toList()) put(fy, s.week, ReportKind.Weekly) { it.copy(notes = listOf("Could not read the saved figures back: ${e.message ?: "unknown error"}.")) }
            }
        }
        for (s in state.toList()) {
            for (kind in listOf(ReportKind.Weekly, ReportKind.Daily, ReportKind.Detailed)) {
                val step = s.step(kind)
                val source = step.source
                if (step.status != Status.Loaded || source == null) continue
                val got = saved[s.fy]?.firstOrNull { it.week == s.week && it.source == savedSource(kind) }
                val savedT = if (got != null) BulkTotals(got.rows, got.a, got.b) else BulkTotals(0, 0.0, 0.0)
                val same = sameTotals(source, savedT)
                put(s.fy, s.week, kind) {
                    if (same) it.copy(saved = savedT, verified = true)
                    else it.copy(saved = savedT, verified = false, status = Status.Error, why = listOf("What is saved does not match the file. Do not rely on this week until it is loaded again."))
                }
            }
        }
    }
    return state.toList()
}

/** The whole check as a spreadsheet-ready list: one line per report, what the file holds and what is saved, so it can be kept as a record. */
fun resultsCsv(state: List<WeekState>): String {
    // Text that starts with = + - @ would run as a formula when the file is opened in Excel, so it gets a leading apostrophe.
    fun q(v: Any?): String {
        var s = when (v) { null -> ""; is Double -> jsNum(v); else -> v.toString() }
        if (v is String && Regex("^[=+\\-@\\t\\r]").containsMatchIn(s)) s = "'$s"
        return if (Regex("[\",\\n]").containsMatchIn(s)) "\"${s.replace("\"", "\"\"")}\"" else s
    }
    val head = listOf("Year", "Week", "Report", "File", "Result", "File rows", "File total A", "File total B", "Saved rows", "Saved total A", "Saved total B", "Matches", "Why or notes")
    val label = mapOf(ReportKind.Weekly to "Weekly (a = this year, b = last year)", ReportKind.Daily to "Daily (a = this year, b = last year)", ReportKind.Detailed to "Items (a = net sales, b = units)")
    val lines = mutableListOf(head.joinToString(",") { q(it) })
    for (w in state) for (k in listOf(ReportKind.Weekly, ReportKind.Daily, ReportKind.Detailed)) {
        val s = w.step(k)
        if (s.status == Status.None) continue
        lines += listOf<Any?>(
            "FY${w.fy}", w.week, label[k], s.file, s.status.key, s.source?.rows, s.source?.a?.let { jsFixed(it, 2) }, s.source?.b?.let { jsFixed(it, 2) },
            s.saved?.rows, s.saved?.a?.let { jsFixed(it, 2) }, s.saved?.b?.let { jsFixed(it, 2) }, if (s.verified == null) "" else if (s.verified) "yes" else "NO",
            ((s.why ?: emptyList()) + (s.notes ?: emptyList())).joinToString(" | "),
        ).joinToString(",") { q(it) }
    }
    return lines.joinToString("\n")
}
