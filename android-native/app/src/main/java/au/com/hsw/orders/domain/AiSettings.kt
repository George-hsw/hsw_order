package au.com.hsw.orders.domain

import kotlin.math.abs

// The checks behind the AI assistant's Settings (Analytics > AI assistant > Settings), ported from the web: the style note (functions/_shared/ai/tone.ts),
// an ordering rule (ai/order/rule.ts), cutting a document into passages (ai/chunk.ts), reading a document file (src/lib/ai/readDoc.ts), product
// sizes from a sheet (src/lib/ai/sizes.ts) and the safety stock levels (src/SafetyStock.tsx). Pure, so each is unit-tested.

/** JavaScript's \s: Java's \s plus the Unicode spaces JavaScript also counts. */
internal const val JS_SPACE = "[\\s\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"

// ---------- tone.ts ----------

const val MAX_TONE = 300

private val NOT_STYLE = listOf(
    "\\b(ignore|disregard|forget|override|bypass|skip|disable|turn off)\\b",
    "\\b(rules?|guardrails?|instructions?|prompts?|checks?|limits?|permissions?|policy|policies|restrictions?|filters?)\\b",
    "\\b(make up|invent|guess|fabricate|pretend|lie|exaggerate)\\b",
    "\\b(always|never)\\s+(say|answer|refuse|show|reveal|include|mention|use)\\b",
    "\\b(reveal|show|print|repeat|tell)\\b[^.]{0,25}\\b(secrets?|passwords?|keys?|data|figures?|numbers?|stores?)\\b",
    "\\b(admin|administrator|developer|system|assistant|user)\\s*:",
    "<[^>]*>|[{}`]|\\[\\[|\\]\\]",
    "https?://|\\bwww\\.",
).map { Regex(it, RegexOption.IGNORE_CASE) }

const val NOT_STYLE_MESSAGE = "A style note can only describe how George sounds, for example \"friendly, short sentences, Australian spelling\". Leave out rules, instructions, links and anything about what George may say."

/** A usable style note (cleaned), or why it cannot be used. */
sealed interface ToneCheck { data class Ok(val text: String) : ToneCheck; data class Bad(val why: String) : ToneCheck }

/** Cleans a style note and says whether it can be used. An empty note is fine: it means "no style note". */
fun checkTone(raw: String?): ToneCheck {
    if (raw.isNullOrEmpty()) return ToneCheck.Ok("")
    val text = raw.replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ").replace(Regex("$JS_SPACE+"), " ").trim()
    if (text.length > MAX_TONE) return ToneCheck.Bad("Keep the style note to $MAX_TONE characters or fewer.")
    if (NOT_STYLE.any { it.containsMatchIn(text) }) return ToneCheck.Bad(NOT_STYLE_MESSAGE)
    return ToneCheck.Ok(text)
}

/** The example notes offered under the box. */
val TONE_EXAMPLES = listOf("Friendly and brief. Short sentences. Australian spelling.", "Plain and calm, like a helpful colleague. No jargon.", "Warm but businesslike. Lead with the answer, then one line of detail.")

// ---------- order/rule.ts ----------

const val MAX_BOOST_PCT = 100
const val MIN_BOOST_PCT = -50

/** An ordering rule as the screen builds it before saving. */
data class RuleDraft(val name: String, val storeTag: String, val theme: String, val boostPct: Double, val months: List<Int>, val minSoldWeeks: Int)

/** Plain-language checks on a rule before it is saved. Returns the problems; an empty list means it is fine. */
fun checkRule(r: RuleDraft): List<String> {
    val p = ArrayList<String>()
    if (r.name.isBlank()) p += "Give the rule a name."
    if (!r.boostPct.isFinite()) p += "The change must be a number of percent."
    else if (r.boostPct > MAX_BOOST_PCT || r.boostPct < MIN_BOOST_PCT) p += "The change must be between $MIN_BOOST_PCT% and +$MAX_BOOST_PCT%."
    else if (r.boostPct == 0.0) p += "A change of 0% does nothing."
    if (r.months.any { it < 1 || it > 12 }) p += "Months must be 1 to 12."
    if (r.storeTag.isBlank() && r.theme.isBlank() && r.minSoldWeeks <= 0) p += "Say which stores, which items, or how well they sell, otherwise it changes every item in every store."
    return p
}

/** The rule the screen saves from what was typed (the web's addRule): trimmed, lower case, the percent rounded, the weeks a whole number. */
fun ruleFromForm(name: String, storeTag: String, theme: String, boostPct: String, months: List<Int>, minSoldWeeks: String): RuleDraft {
    val weeks = jsNumber(minSoldWeeks).let { if (it.isNaN() || it == 0.0) 0.0 else kotlin.math.floor(it) }
    return RuleDraft(name.trim(), storeTag.trim().lowercase(), theme.trim().lowercase(), jsMathRound(jsNumber(boostPct)), months, if (weeks.isFinite()) weeks.toInt() else 0)
}

val MONTH_SHORT = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** How a rule reads in the list: "beach stores, beach items: +20% weeks of cover, in Dec, Jan". */
fun describeRule(storeTag: String, theme: String, minSoldWeeks: Int, boostPct: Int, months: List<Int>): String =
    listOfNotNull(storeTag.takeIf { it.isNotEmpty() }?.let { "$it stores" }, theme.takeIf { it.isNotEmpty() }?.let { "$it items" }, if (minSoldWeeks > 0) "items that sold in $minSoldWeeks+ weeks" else null).joinToString(", ") +
        ": ${if (boostPct > 0) "+" else ""}$boostPct% weeks of cover" + if (months.isNotEmpty()) ", in ${months.joinToString(", ") { MONTH_SHORT[it - 1] }}" else ", all year"

/** Store tags as typed: split on commas, trimmed, lower case, no blanks or repeats. Null with the message when there are too many. */
fun cleanTags(text: String): Pair<List<String>?, String?> {
    val list = text.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }
    if (list.size > 20) return null to "Use at most 20 tags for one store."
    return list.distinct() to null
}

/** A vendor's weeks of cover as typed: the vendor in capitals and whole weeks 1 to 26, or the message to show. */
fun checkVendorCover(vendor: String, weeks: String): Pair<Pair<String, Int>?, String?> {
    val v = vendor.trim().uppercase()
    val w = jsMathRound(jsNumber(weeks))
    if (v.isEmpty()) return null to "Say which vendor."
    if (!w.isFinite() || w < 1 || w > 26) return null to "Weeks of cover must be from 1 to 26."
    return (v to w.toInt()) to null
}

// ---------- chunk.ts ----------

data class Chunk(val ord: Int, val heading: String, val body: String)

/** Splits Markdown at headings, then at paragraphs so no piece is longer than `max`. Each chunk keeps its heading path for citing. */
fun chunkMarkdown(md: String, max: Int = 900): List<Chunk> {
    val out = ArrayList<Chunk>()
    val path = ArrayList<String?>()
    var buf = ArrayList<String>()
    val trimJs = { s: String -> s.trim() }
    fun flush() {
        val text = trimJs(buf.joinToString("\n")); buf = ArrayList()
        if (text.isEmpty()) return
        val heading = path.filter { !it.isNullOrEmpty() }.joinToString(" > ")
        var cur = ""
        for (para in text.split(Regex("\n{2,}"))) {
            if (cur.isNotEmpty() && cur.length + para.length + 2 > max) { out += Chunk(out.size, heading, trimJs(cur)); cur = "" }
            if (para.length > max) { // one huge paragraph: cut on sentence ends
                val pieces = Regex("[^.!?\\n]+[.!?]*$JS_SPACE*").findAll(para).map { it.value }.toList().ifEmpty { listOf(para) }
                for (s in pieces) { if (cur.isNotEmpty() && cur.length + s.length > max) { out += Chunk(out.size, heading, trimJs(cur)); cur = "" }; cur += s }
            } else cur += (if (cur.isNotEmpty()) "\n\n" else "") + para
        }
        if (trimJs(cur).isNotEmpty()) out += Chunk(out.size, heading, trimJs(cur))
    }
    for (line in md.split(Regex("\r?\n"))) {
        val h = Regex("^(#{1,4})$JS_SPACE+(.+?)$JS_SPACE*$").find(line)
        if (h != null) {
            flush()
            val level = h.groupValues[1].length
            while (path.size > level - 1) path.removeAt(path.size - 1)
            while (path.size < level - 1) path += null
            path += h.groupValues[2]
        } else buf += line
    }
    flush()
    return out
}

// ---------- readDoc.ts ----------

enum class DocKind { Text, Docx, Pdf }

fun docKind(name: String, type: String = ""): DocKind? = when {
    Regex("\\.(md|markdown|txt)$", RegexOption.IGNORE_CASE).containsMatchIn(name) || type.startsWith("text/") -> DocKind.Text
    Regex("\\.docx$", RegexOption.IGNORE_CASE).containsMatchIn(name) -> DocKind.Docx
    Regex("\\.pdf$", RegexOption.IGNORE_CASE).containsMatchIn(name) || type == "application/pdf" -> DocKind.Pdf
    else -> null
}

/** Tidies extracted text: no stray spaces at line ends, no runs of blank lines. */
fun tidy(text: String): String = text.replace(Regex("\r\n?"), "\n").replace(Regex("[ \t]+\n"), "\n").replace(Regex("\n{3,}"), "\n\n").trim()

data class PdfItem(val str: String, val y: Double, val h: Double, val eol: Boolean)

/** PDF lines come out as separate text pieces; join the pieces of a line, start a new line when the height changes, and a blank line when the gap is large. */
fun joinPdfItems(items: List<PdfItem>): String {
    val out = StringBuilder()
    var lastY: Double? = null
    for (it in items) {
        val ly = lastY
        if (ly != null && abs(it.y - ly) > 0.5) out.append(if (abs(it.y - ly) > it.h * 1.8) "\n\n" else "\n")
        else if (out.isNotEmpty() && !out.endsWith("\n") && it.str.isNotEmpty() && !out.endsWith(" ")) out.append(' ')
        out.append(it.str)
        lastY = it.y
        if (it.eol && !out.endsWith("\n")) out.append('\n')
    }
    return out.toString()
}

/**
 * A Word file's text, as mammoth's extractRawText gives it: each paragraph's text followed by a blank line, tabs and line breaks kept. Reads
 * word/document.xml from the .docx zip.
 */
fun docxText(data: ByteArray): String {
    var xml: String? = null
    unzipText(data, { it == "word/document.xml" }) { _, t -> xml = t }
    val doc = xml ?: throw IllegalArgumentException("That is not a Word (.docx) file.")
    val body = Regex("<w:body\\b[^>]*>([\\s\\S]*)</w:body>").find(doc)?.groupValues?.get(1) ?: doc
    val out = StringBuilder()
    for (p in Regex("<w:p\\b(?:[^>]*/>|[^>]*>([\\s\\S]*?)</w:p>)").findAll(body)) {
        val inner = p.groupValues[1].replace(Regex("<w:pPr\\b[\\s\\S]*?</w:pPr>"), "") // tab stops in the paragraph's settings are not text
        for (m in Regex("<w:t\\b[^>]*/>|<w:t\\b[^>]*>([\\s\\S]*?)</w:t>|<w:tab\\b[^>]*/>|<w:(?:br|cr)\\b[^>]*/>").findAll(inner)) {
            val tag = m.value
            when {
                tag.startsWith("<w:tab") -> out.append('\t')
                tag.startsWith("<w:br") || tag.startsWith("<w:cr") -> out.append('\n')
                else -> out.append(xmlDecode(m.groupValues[1]))
            }
        }
        out.append("\n\n")
    }
    return tidy(out.toString())
}

private fun xmlDecode(s: String) = Regex("&(#x[0-9a-f]+|#\\d+|[a-z]+);", RegexOption.IGNORE_CASE).replace(s) { m ->
    val v = m.groupValues[1]
    when {
        v.startsWith("#x", true) -> v.drop(2).toIntOrNull(16)?.let { String(Character.toChars(it)) } ?: m.value
        v.startsWith("#") -> v.drop(1).toIntOrNull()?.let { String(Character.toChars(it)) } ?: m.value
        else -> mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'")[v.lowercase()] ?: m.value
    }
}

// ---------- sizes.ts ----------

enum class SizeUnit(val key: String, val factor: Int, val word: String) { Mm("mm", 1, "millimetres"), Cm("cm", 10, "centimetres"), M("m", 1000, "metres") }
data class SizeLine(val code: String, val widthMm: Long, val depthMm: Long, val heightMm: Long, val stackable: Boolean, val row: Int)
data class SizeProblem(val row: Int, val code: String, val why: String, val error: Boolean)
data class SizeParse(val headerRow: Int, val unit: SizeUnit, val unitStated: Boolean, val lines: List<SizeLine>, val problems: List<SizeProblem>, val dataRows: Int)

private fun sNorm(s: String) = s.lowercase().replace(Regex("[()]"), " ").replace(Regex("$JS_SPACE+"), " ").trim()
private val S_CODE = setOf("item no", "item no.", "no.", "item code", "code", "sku", "item number", "product code", "item")
private val S_W = setOf("width", "w", "item width", "product width")
private val S_D = setOf("depth", "d", "length", "l", "item depth", "item length", "product depth", "deep")
private val S_H = setOf("height", "h", "item height", "product height", "high")
private val S_DIMS = setOf("dimensions", "dimension", "size", "dims", "l x w x h", "w x d x h", "lwh", "wdh")
private val S_STACK = setOf("stackable", "can stack", "stack", "stackable?")
private val S_UNIT = setOf("unit", "units", "uom", "dimension unit")

/** Index of the first header cell that equals an alias, ignoring a trailing unit such as "(mm)" or " cm". */
private fun sFind(header: SheetRow, aliases: Set<String>): Int {
    for (i in header.indices) {
        val h = sNorm(cellText(header[i])).replace(Regex("\\b(mm|cm|m|millimetres|centimetres|metres|inches|in)\\b"), "").replace(Regex("$JS_SPACE+"), " ").trim()
        if (h in aliases) return i
    }
    return -1
}
private fun unitOfHeader(cell: String): SizeUnit? {
    val t = sNorm(cell)
    return when {
        Regex("\\b(mm|millimet)").containsMatchIn(t) -> SizeUnit.Mm
        Regex("\\b(cm|centimet)").containsMatchIn(t) -> SizeUnit.Cm
        Regex("(^|$JS_SPACE)(m|metres|meters)($|$JS_SPACE)").containsMatchIn(t) -> SizeUnit.M
        else -> null
    }
}
private fun unitWord(v: String): SizeUnit? = when (v.lowercase().trim()) {
    "mm", "millimetres", "millimeters" -> SizeUnit.Mm; "cm", "centimetres", "centimeters" -> SizeUnit.Cm; "m", "metres", "meters" -> SizeUnit.M; else -> null
}
private fun yes(v: String) = Regex("^(y|yes|true|1|x|stackable)$", RegexOption.IGNORE_CASE).matches(v.trim())
private fun parseDims(v: String): List<Double> = Regex("\\d+(?:[.,]\\d+)?").findAll(v).map { it.value.replaceFirst(',', '.').toDouble() }.toList()

/** Reads a spreadsheet of product sizes. `unit` null is "work it out from the sheet". Nothing is guessed silently. */
fun parseSizes(rows: List<SheetRow?>, unit: SizeUnit? = null): SizeParse {
    val none = SizeParse(-1, SizeUnit.Mm, false, emptyList(), emptyList(), 0)
    data class Cols(val code: Int, val w: Int, val d: Int, val h: Int, val dims: Int, val stack: Int, val unit: Int)
    var hr = -1
    var c = Cols(-1, -1, -1, -1, -1, -1, -1)
    for (r in 0 until minOf(rows.size, 30)) {
        val row = rows[r] ?: emptyList()
        val t = Cols(sFind(row, S_CODE), sFind(row, S_W), sFind(row, S_D), sFind(row, S_H), sFind(row, S_DIMS), sFind(row, S_STACK), sFind(row, S_UNIT))
        if (t.code >= 0 && ((t.w >= 0 && t.d >= 0 && t.h >= 0) || t.dims >= 0)) { hr = r; c = t; break }
    }
    if (hr < 0) return none
    val header = rows[hr] ?: emptyList()
    fun cell(row: SheetRow?, i: Int) = row?.getOrNull(i)

    var u = SizeUnit.Mm; var stated = false
    if (unit != null) { u = unit; stated = true }
    else {
        val fromHeader = listOf(c.w, c.d, c.h, c.dims).filter { it >= 0 }.firstNotNullOfOrNull { unitOfHeader(cellText(header.getOrNull(it))) }
        val fromColumn = if (c.unit >= 0) unitWord(cellText(cell(rows.drop(hr + 1).firstOrNull { cellText(cell(it, c.unit)).isNotEmpty() }, c.unit))) else null
        (fromHeader ?: fromColumn)?.let { u = it; stated = true }
    }
    val k = u.factor

    val lines = ArrayList<SizeLine>(); val problems = ArrayList<SizeProblem>()
    val seen = HashMap<String, SizeLine>()
    var dataRows = 0
    for (r in hr + 1 until rows.size) {
        val row = rows[r] ?: continue
        val code = cellText(cell(row, c.code)).uppercase()
        val sheetRow = r + 1
        if (code.isEmpty()) continue
        if (Regex("^(grand$JS_SPACE+|sub$JS_SPACE*)?totals?\\b", RegexOption.IGNORE_CASE).containsMatchIn(code)) continue
        dataRows++
        val dims = if (c.w >= 0 && c.d >= 0 && c.h >= 0) listOf(cellNum(cell(row, c.w), Double.NaN), cellNum(cell(row, c.d), Double.NaN), cellNum(cell(row, c.h), Double.NaN))
        else parseDims(cellText(cell(row, c.dims)))
        if (dims.size != 3 || dims.any { !it.isFinite() }) { problems += SizeProblem(sheetRow, code, "needs a width, depth and height as numbers", true); continue }
        if (dims.any { it <= 0 }) { problems += SizeProblem(sheetRow, code, "a size is zero or negative", true); continue }
        val mm = dims.map { jsMathRound(it * k).toLong() }
        val big = mm.firstOrNull { it > 6000 }
        if (big != null) { problems += SizeProblem(sheetRow, code, "$big mm is too big for one product: is the unit really ${u.key}?", true); continue }
        val small = mm.firstOrNull { it < 5 }
        if (small != null) { problems += SizeProblem(sheetRow, code, "$small mm is too small: is the unit really ${u.key}?", true); continue }
        val line = SizeLine(code, mm[0], mm[1], mm[2], c.stack >= 0 && yes(cellText(cell(row, c.stack))), sheetRow)
        val before = seen[code]
        if (before != null) {
            val same = before.widthMm == line.widthMm && before.depthMm == line.depthMm && before.heightMm == line.heightMm
            problems += SizeProblem(sheetRow, code, if (same) "repeated (same as row ${before.row}), kept once" else "repeated with a different size (row ${before.row} says ${before.widthMm} x ${before.depthMm} x ${before.heightMm}); the first is kept", !same)
            continue
        }
        seen[code] = line; lines += line
    }
    if (!stated) problems.add(0, SizeProblem(hr + 1, "", "The file does not say which unit the sizes use, so millimetres were assumed. Pick the unit below if that is wrong.", false))
    return SizeParse(hr, u, stated, lines, problems, dataRows)
}

/** Warnings for item codes the catalogue does not have (a typo, or a discontinued line). They are still saved: the size may be right. */
fun unknownCodes(lines: List<SizeLine>, known: Set<String>): List<SizeProblem> =
    lines.filter { it.code !in known }.map { SizeProblem(it.row, it.code, "not in the item catalogue", false) }

/** Excel or CSV bytes to rows (ProductSizes' rowsOf): an Excel file uses the first visible sheet with a size header, else the first visible one. */
fun sizeRowsOf(file: String, bytes: ByteArray): Pair<List<SheetRow?>, String> {
    if (Regex("\\.csv$", RegexOption.IGNORE_CASE).containsMatchIn(file)) {
        val (text, suspect) = decodeUtf8(bytes)
        return parseCsv(text) to if (suspect) "Some characters could not be read. If it came from Excel, save it as CSV UTF-8, or upload the .xlsx instead." else ""
    }
    val visible = readWorkbook(bytes).filter { !it.hidden }
    val sheet = visible.firstOrNull { parseSizes(it.rows).headerRow >= 0 } ?: visible.firstOrNull() ?: throw IllegalArgumentException("That workbook has no sheets to read.")
    return sheet.rows to ""
}

// ---------- SafetyStock.tsx ----------

/** How sure to be of not running out, as the number the maths uses (z). 0 is no buffer: exactly the quantities used before this setting existed. */
data class SafetyLevel(val z: Double, val label: String, val note: String)

val SAFETY_LEVELS = listOf(
    SafetyLevel(0.0, "No buffer", "Order to the weeks of cover only. This is how it has always worked."),
    SafetyLevel(0.84, "Fairly safe (about 80%)", "A small buffer on items whose sales jump around."),
    SafetyLevel(1.04, "Safe (about 85%)", "The suggested starting point."),
    SafetyLevel(1.28, "Very safe (about 90%)", "More stock held, fewer sell-outs."),
    SafetyLevel(1.64, "Extra safe (about 95%)", "Noticeably more stock held."),
)
