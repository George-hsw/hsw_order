package au.com.hsw.orders.domain

import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

// A sheet of items to send to stores, read from an .xlsx or a CSV and checked before anything is saved: the web app's src/lib/xlsx.ts
// (the reading half), src/lib/closures/csv.ts, parse.ts and validate.ts, line for line. Keep them in step.

// ---------- xlsx.ts ----------
// A small, read-only .xlsx reader. It reads values only (never formulas) and keeps nothing: the caller gets plain rows. A cell is a String,
// a Double, a Boolean or null (empty). rows[0] is spreadsheet row 1; a row the file skips is null.

typealias SheetRow = List<Any?>

data class WorkSheet(val name: String, val hidden: Boolean, val rows: List<SheetRow?>)

private val ENTITIES = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'")
private fun decode(s: String) = Regex("&(#x[0-9a-f]+|#\\d+|[a-z]+);", RegexOption.IGNORE_CASE).replace(s) { m ->
    val e = m.groupValues[1]
    if (e[0] == '#') {
        val cp = if (e[1] == 'x' || e[1] == 'X') e.substring(2).toInt(16) else e.substring(1).toInt()
        String(Character.toChars(cp))
    } else ENTITIES[e.lowercase()] ?: m.value
}

/** Column letters to a zero-based index: A is 0, AA is 26. */
fun colIndex(letters: String) = letters.fold(0) { n, ch -> n * 26 + (ch.code - 64) } - 1

private fun attr(tag: String, name: String) = decode(Regex("\\b" + Regex.escape(name) + "=\"([^\"]*)\"").find(tag)?.groupValues?.get(1) ?: "")

private fun parseSheet(xml: String, strings: List<String>): List<SheetRow?> {
    val rows = ArrayList<SheetRow?>()
    var seq = 0
    for (r in Regex("<row\\b([^>]*?)(?:/>|>([\\s\\S]*?)</row>)").findAll(xml)) {
        seq++
        val rowNo = attr(r.groupValues[1], "r").toIntOrNull()?.takeIf { it > 0 } ?: seq
        val body = r.groups[2]?.value
        if (body.isNullOrEmpty()) continue
        val row = ArrayList<Any?>()
        for (c in Regex("<c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</c>)").findAll(body)) {
            val ref = Regex("^([A-Z]+)").find(attr(c.groupValues[1], "r")) ?: continue
            val inner = c.groups[2]?.value ?: continue
            val type = attr(c.groupValues[1], "t")
            val v = Regex("<v>([\\s\\S]*?)</v>").find(inner)?.groupValues?.get(1)
            val value: Any? = when {
                type == "inlineStr" -> decode(Regex("<t\\b[^>]*>([\\s\\S]*?)</t>").findAll(inner).joinToString("") { it.groupValues[1] })
                v == null -> null
                type == "s" -> jsNumber(v).takeIf { it.isFinite() && it >= 0 }?.let { strings.getOrNull(it.toInt()) }
                type == "str" -> decode(v)
                type == "b" -> v == "1"
                type == "e" -> null
                else -> jsNumber(v).let { n -> if (n.isFinite()) n else decode(v) }
            }
            if (value != null && value != "") {
                val i = colIndex(ref.groupValues[1])
                while (row.size <= i) row.add(null)
                row[i] = value
            }
        }
        while (rows.size < rowNo) rows.add(null)
        rows[rowNo - 1] = row
    }
    return rows
}

/** The zip's entries whose names pass `keep`, as text, read in one pass. A file that is not a zip gives none. */
internal fun unzipText(data: ByteArray, keep: (String) -> Boolean, each: (String, String) -> Unit) {
    runCatching {
        ZipInputStream(ByteArrayInputStream(data)).use { zip ->
            while (true) {
                val e = zip.nextEntry ?: break
                if (keep(e.name)) each(e.name, zip.readBytes().toString(Charsets.UTF_8))
            }
        }
    }
}

/**
 * Reads a workbook. `want` limits which sheets are decompressed and parsed (by name), which matters for a 17 MB file with 25 sheets: each wanted
 * sheet is parsed as soon as it is unzipped, so its text is never held beside the others. Sheets that are skipped still appear, with no rows.
 */
fun readWorkbook(data: ByteArray, want: (String) -> Boolean = { true }): List<WorkSheet> {
    val files = HashMap<String, String>()
    unzipText(data, { it == "xl/workbook.xml" || it == "xl/_rels/workbook.xml.rels" || it == "xl/sharedStrings.xml" }) { n, t -> files[n] = t }
    val workbook = files["xl/workbook.xml"] ?: throw IllegalArgumentException("That is not an Excel (.xlsx) file.")
    val targets = HashMap<String, String>()
    for (m in Regex("<Relationship\\b[^>]*>").findAll(files["xl/_rels/workbook.xml.rels"] ?: "")) {
        val id = attr(m.value, "Id")
        val target = attr(m.value, "Target").replace(Regex("^/?(xl/)?"), "")
        if (id.isNotEmpty()) targets[id] = "xl/$target"
    }
    val strings = files["xl/sharedStrings.xml"]?.let { xml ->
        Regex("<si\\b[^>]*>([\\s\\S]*?)</si>").findAll(xml).map { m -> decode(Regex("<t\\b[^>]*>([\\s\\S]*?)</t>").findAll(m.groupValues[1]).joinToString("") { it.groupValues[1] }) }.toList()
    } ?: emptyList()
    val list = Regex("<sheet\\b[^>]*>").findAll(workbook).map { m ->
        Triple(attr(m.value, "name"), Regex("state=\"(hidden|veryHidden)\"").containsMatchIn(m.value), targets[attr(m.value, "r:id")] ?: "")
    }.toList()
    val wanted = list.filter { it.third.isNotEmpty() && want(it.first) }.map { it.third }.toSet()
    val parsed = HashMap<String, List<SheetRow?>>()
    unzipText(data, { it in wanted }) { n, t -> parsed[n] = parseSheet(t, strings) }
    return list.map { (name, hidden, path) -> WorkSheet(name, hidden, parsed[path] ?: emptyList()) }
}

/** The cell as trimmed text ('' when empty). A number reads as JavaScript prints it (6, not 6.0). */
fun cellText(c: Any?): String = when (c) {
    null -> ""
    is Double -> jsNum(c).trim()
    else -> c.toString().trim()
}

/** The cell as a number: a number as is, text like "1,250.5" parsed, anything else `fallback`. */
fun cellNum(c: Any?, fallback: Double = 0.0): Double = when {
    c is Double -> if (c.isFinite()) c else fallback
    c is String && c.trim().isNotEmpty() -> jsNumber(c.replace(Regex("[,$%\\s]"), "")).let { if (it.isFinite()) it else fallback }
    else -> fallback
}

// ---------- csv.ts ----------
// A small CSV reader (RFC 4180). Cells are text (a CSV has no types), and an empty field is null like an empty Excel cell.

/** A semicolon when the first line has no comma but has a semicolon (common in Excel exports), else a comma. */
private fun separator(text: String): Char {
    val first = text.split(Regex("\r\n|\n|\r"), limit = 2)[0]
    return if (!first.contains(',') && first.contains(';')) ';' else ','
}

/** Reads CSV text into rows. A blank line is kept as an empty row so row numbers match the file's line numbers. */
fun parseCsv(input: String): List<SheetRow> {
    val text = if (input.isNotEmpty() && input[0] == '﻿') input.substring(1) else input
    val sep = separator(text)
    val rows = ArrayList<SheetRow>()
    var row = ArrayList<Any?>()
    val field = StringBuilder()
    var quoted = false // inside a quoted field
    var touched = false // the current row has had any character at all
    fun endField() { row.add(if (field.isEmpty()) null else field.toString()); field.setLength(0) }
    fun endRow() { endField(); while (row.isNotEmpty() && row.last() == null) row.removeAt(row.size - 1); rows.add(row); row = ArrayList(); touched = false }

    var i = 0
    while (i < text.length) {
        val ch = text[i]
        touched = true
        if (quoted) {
            if (ch == '"') {
                if (text.getOrNull(i + 1) == '"') { field.append('"'); i++ } else quoted = false
            } else field.append(ch)
        } else if (ch == '"' && field.isEmpty()) quoted = true
        else if (ch == sep) endField()
        else if (ch == '\r' || ch == '\n') {
            if (ch == '\r' && text.getOrNull(i + 1) == '\n') i++
            endRow()
        } else field.append(ch)
        i++
    }
    if (touched) endRow() // a last line with no newline after it
    return rows
}

/** Decodes bytes as UTF-8. `suspect` is true when the text holds the replacement character, which usually means a Windows-1252 file. */
fun decodeUtf8(bytes: ByteArray): Pair<String, Boolean> {
    val text = String(bytes, Charsets.UTF_8).let { if (it.startsWith('﻿')) it.substring(1) else it }
    return text to text.contains('�')
}

// ---------- parse.ts ----------

/**
 * A check before saving, worded as the sales upload's: a blocking one that fails stops the upload; a warning is shown but does not. `store` (sales
 * only) is the storeKey of the one store the check is about.
 */
data class Check(val label: String, val ok: Boolean, val detail: String, val blocking: Boolean, val store: String? = null)

fun blocked(checks: List<Check>) = checks.any { it.blocking && !it.ok }

data class ClosureLine(val code: String, val qty: Long, val description: String)
data class Skipped(val row: Int, val code: String, val reason: String) // row is the sheet's row number, from 1
data class BadQty(val row: Int, val code: String, val why: String)
data class ClosureParse(
    val headerRow: Int, // zero-based index of the header row, or -1 when none was found
    val lines: List<ClosureLine>, // every kept line, repeated codes included (checkClosure reports those)
    val dataRows: Int, // rows below the header that have an item code
    val skipped: List<Skipped>,
    val badQty: List<BadQty>,
    val checks: List<Check>, // warnings found while reading; checkClosure includes these in its own list
)

val CODE_ALIASES = listOf("item no", "item no.", "no.", "item code", "code", "sku", "item number")
val QTY_ALIASES = listOf("qty", "quantity", "qty.", "units", "on hand")
val DESC_ALIASES = listOf("description", "desc", "item description")

private fun norm(s: String) = s.lowercase().replace(Regex("\\s+"), " ").trim()

/** Column index of the first header that matches any alias, ignoring case and extra spaces, or -1. */
fun colOfAny(header: SheetRow, aliases: List<String>): Int {
    val want = aliases.map(::norm).toSet()
    for (i in header.indices) if (norm(cellText(header[i])) in want) return i
    return -1
}

private val TOTALS = Regex("^(grand\\s+|sub\\s*)?totals?\\b", RegexOption.IGNORE_CASE)

/** `firstRow` is the sheet row number of rows[0]'s successor minus one: 1 for a sheet (rows[0] is row 1); 0 when rows[0] is a header added to typed lines. */
fun parseClosure(rows: List<SheetRow?>, firstRow: Int = 1): ClosureParse {
    var headerRow = -1
    var cCode = -1; var cQty = -1; var cDesc = -1
    for (i in 0 until minOf(rows.size, 30)) {
        val r = rows[i] ?: continue
        val a = colOfAny(r, CODE_ALIASES); val b = colOfAny(r, QTY_ALIASES)
        if (a >= 0 && b >= 0 && a != b) { headerRow = i; cCode = a; cQty = b; cDesc = colOfAny(r, DESC_ALIASES); break }
    }
    if (headerRow < 0) return ClosureParse(-1, emptyList(), 0, emptyList(), emptyList(), emptyList())

    val lines = ArrayList<ClosureLine>(); val skipped = ArrayList<Skipped>(); val badQty = ArrayList<BadQty>(); val checks = ArrayList<Check>()
    var dataRows = 0
    val numericCodes = ArrayList<String>(); val textCodes = ArrayList<String>()
    for (i in headerRow + 1 until rows.size) {
        val r = rows[i] ?: continue
        if (r.all { cellText(it) == "" }) continue
        val row = i + firstRow
        val raw = r.getOrNull(cCode)
        val code = cellText(raw)
        if (code.isEmpty()) { skipped += Skipped(row, "", "no item code"); continue }
        if (TOTALS.containsMatchIn(code)) { skipped += Skipped(row, code, "totals row"); continue }
        dataRows++

        val q = r.getOrNull(cQty)
        if (cellText(q) == "") { badQty += BadQty(row, code, "blank"); continue }
        val qty = cellNum(q, Double.NaN)
        if (qty.isNaN()) { badQty += BadQty(row, code, "not a number"); continue }
        if (qty < 0) { badQty += BadQty(row, code, "negative"); continue }
        if (qty != Math.floor(qty) || qty.isInfinite()) { badQty += BadQty(row, code, "not a whole number"); continue }
        if (qty == 0.0) { skipped += Skipped(row, code, "zero quantity"); continue }

        (if (raw is Double) numericCodes else textCodes).add(code)
        lines += ClosureLine(code, qty.toLong(), if (cDesc >= 0) cellText(r.getOrNull(cDesc)) else "")
    }

    // Excel turns 00123 into the number 123 when a column is formatted as a number. If some codes here are numbers, and the codes are not all
    // the same length or others start with zero, some may have lost their zeros, so ask for a look.
    if (numericCodes.isNotEmpty()) {
        val mixedLength = (numericCodes + textCodes).map { it.length }.toSet().size > 1
        if (mixedLength || textCodes.any { it.startsWith('0') }) {
            val n = numericCodes.size
            checks += Check("Item codes may have lost leading zeros", false,
                "$n item code${if (n == 1) " is" else "s are"} stored as numbers in the sheet, so any zeros at the start would have been dropped by Excel. Check that they match your item list.", false)
        }
    }
    return ClosureParse(headerRow, lines, dataRows, skipped, badQty, checks)
}

// ---------- validate.ts ----------

const val MAX_SHEET_LINES = 20_000

/** "A, B, C and 4 more" for the first few items of a long list. */
private fun few(items: List<String>, n: Int = 5) = if (items.size > n) "${items.take(n).joinToString(", ")} and ${items.size - n} more" else items.joinToString(", ")
private fun s(n: Int, one: String, many: String) = if (n == 1) one else many

/**
 * The gate before a sheet is used. `knownCodes`: when given, any code not in it blocks. `systemQty`: the closing store's stock in the system, by
 * code; a larger sheet quantity is only a warning.
 */
fun checkClosure(p: ClosureParse, knownCodes: Set<String>? = null, systemQty: Map<String, Double>? = null): List<Check> {
    val out = ArrayList(p.checks)
    val found = p.headerRow >= 0
    out += Check("Header row found", found,
        "No header row was found in the first 30 rows. The sheet needs a column for the item code (such as Item No or Code) and one for the quantity (such as Qty or Quantity).", true)
    if (!found) return out

    out += Check("Sheet has items", p.dataRows > 0, "There are no item rows below the header.", true)
    out += Check("Not too many lines", p.dataRows <= MAX_SHEET_LINES,
        "The sheet has ${units(p.dataRows.toDouble())} item rows, and the limit is ${units(MAX_SHEET_LINES.toDouble())}. Split it into smaller sheets.", true)

    val counts = LinkedHashMap<String, Int>()
    for (l in p.lines) counts[l.code] = (counts[l.code] ?: 0) + 1
    val dups = counts.filter { it.value > 1 }.keys.toList()
    out += Check("No repeated item codes", dups.isEmpty(),
        "${dups.size} item ${s(dups.size, "code appears", "codes appear")} more than once: ${few(dups)}. Combine them into one row each.", true)

    out += Check("Quantities are whole numbers of zero or more", p.badQty.isEmpty(),
        "${p.badQty.size} ${s(p.badQty.size, "row has", "rows have")} a quantity that cannot be used: ${few(p.badQty.map { "row ${it.row} (${it.code}, ${it.why})" }, 3)}.", true)

    val zero = p.skipped.filter { it.reason == "zero quantity" }
    out += Check("Zero quantities left out", zero.isEmpty(),
        "${zero.size} ${s(zero.size, "item has", "items have")} a quantity of zero and will be left out: ${few(zero.map { it.code })}.", false)

    if (knownCodes != null) {
        val unknown = p.lines.filter { it.code !in knownCodes }.map { it.code }.distinct()
        out += Check("Item codes are known", unknown.isEmpty(),
            "${unknown.size} item ${s(unknown.size, "code is", "codes are")} not in the item list: ${few(unknown)}.", true)
    }
    if (systemQty != null) {
        val over = p.lines.filter { systemQty.containsKey(it.code) && it.qty > systemQty.getValue(it.code) }.map { "${it.code} (sheet ${it.qty}, system ${jsNum(systemQty.getValue(it.code))})" }
        out += Check("Sheet quantities are within system stock", over.isEmpty(),
            "${over.size} ${s(over.size, "item has", "items have")} more on the sheet than the system shows: ${few(over, 3)}.", false)
    }
    return out
}
