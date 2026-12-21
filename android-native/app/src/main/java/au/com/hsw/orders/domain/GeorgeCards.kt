package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemRow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlin.math.abs
import kotlin.math.floor

// What George's answers carry to check and save, and the charts drawn from their rows: the web app's src/lib/ai/draft.ts, reminders.ts,
// chartFor.ts, measure.ts, labels.ts and image.ts. George never saves anything itself: the person checks a card and saves it as themselves.

// ---------- A draft order (draft.ts) ----------

data class DraftLine(val itemCode: String, val description: String, val vendorNo: String, val division: String, val qty: Int, val unitCost: Double?, val why: String, val rules: List<String>)
/** What the person chose on the card: a line is added only if it is ticked and has a whole quantity above 0. */
data class Choice(val line: DraftLine, val keep: Boolean, val qty: Int)
data class ExistingLine(val itemCode: String, val qty: Int, val revision: Int)
data class DraftResult(val added: List<String>, val changed: List<String>, val skipped: List<Pair<String, String>>)

fun draftLines(rows: List<JsonElement>): List<DraftLine> = rows.mapNotNull { e ->
    val o = e as? JsonObject ?: return@mapNotNull null
    DraftLine(o.s("item_code") ?: return@mapNotNull null, o.s("description") ?: "", o.s("vendor_no") ?: "", o.s("division") ?: "", wholeQty(o["qty"].prim()?.content), o.d("unit_cost"), o.s("why") ?: "", o.strings("rules"))
}

/** The Order screen's own functions, so every existing check applies (store access, the revision check, the audit trail). */
interface DraftDeps {
    suspend fun openOrder(storeId: String, vendor: String): Pair<String, List<ExistingLine>>
    suspend fun saveLine(orderId: String, item: ItemRow, qty: Int, unitCost: Double, baseRevision: Int)
    suspend fun items(codes: List<String>): List<ItemRow>
    /** The store's own cost per item. A Store-role person is never sent costs by George, so the cost is looked up here, never taken from the draft. */
    suspend fun costs(storeId: String, codes: List<String>): Map<String, Double>
    fun isConflict(e: Exception): Boolean
}

const val MAX_DRAFT_QTY = 99999

/** Math.floor(Number(v)) when it is from 1 to 99,999, else 0. */
fun wholeQty(v: Any?): Int {
    val n = when (v) {
        null -> 0.0
        is Number -> v.toDouble()
        else -> jsNumber(v.toString())
    }.let { floor(it) }
    return if (n.isFinite() && n > 0 && n <= MAX_DRAFT_QTY) n.toInt() else 0
}

fun chosen(cs: List<Choice>): List<Choice> = cs.filter { it.keep && wholeQty(it.qty) > 0 }

/**
 * Adds the chosen quantities to the store's order for this vendor. The draft already counted what was in the order, so the quantity is ADDED to a
 * line that exists. A line someone else changed meanwhile is left alone and reported, never overwritten.
 */
suspend fun applyDraft(storeId: String, vendor: String, cs: List<Choice>, d: DraftDeps): DraftResult {
    val todo = chosen(cs)
    val added = mutableListOf<String>(); val changed = mutableListOf<String>(); val skipped = mutableListOf<Pair<String, String>>()
    if (todo.isEmpty()) return DraftResult(added, changed, skipped)
    val codes = todo.map { it.line.itemCode }
    val items = d.items(codes).associateBy { it.code }
    val costs = d.costs(storeId, codes)
    val (orderId, lines) = d.openOrder(storeId, vendor)
    val have = lines.associateBy { it.itemCode }
    for (c in todo) {
        val code = c.line.itemCode
        val item = items[code]
        if (item == null) { skipped += code to "not in the catalogue"; continue }
        if (item.blocked) { skipped += code to "blocked"; continue }
        if (noOrderReason(vendor, item.status) != null) { skipped += code to "status ${item.status.ifEmpty { "not set" }} cannot be ordered"; continue }
        val existing = have[code]
        val qty = (existing?.qty ?: 0) + wholeQty(c.qty)
        if (qty > MAX_DRAFT_QTY) { skipped += code to "too many for one line"; continue }
        try {
            d.saveLine(orderId, item, qty, costs[code] ?: c.line.unitCost ?: 0.0, existing?.revision ?: 0)
            if (existing != null) changed += code else added += code
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            skipped += code to if (d.isConflict(e)) "someone else changed it just now" else e.message ?: "could not be saved"
        }
    }
    return DraftResult(added, changed, skipped)
}

/** One plain sentence for the toast. */
fun draftSummary(r: DraftResult): String {
    val n = r.added.size + r.changed.size
    val parts = mutableListOf("$n line${if (n == 1) "" else "s"} added to your order")
    if (r.skipped.isNotEmpty()) parts += "${r.skipped.size} left out (${r.skipped.take(3).joinToString("; ") { "${it.first}: ${it.second}" }}${if (r.skipped.size > 3) "; and more" else ""})"
    return parts.joinToString(", ") + "."
}

// ---------- Reminders (reminders.ts) ----------

const val REMINDER_MAX_TEXT = 200
const val REMINDER_MAX_AHEAD_DAYS = 366

/** What stops this reminder from being saved, in plain words, or "" when it is fine. due is in epoch milliseconds. */
fun checkReminder(text: String, due: Long?, now: Long = System.currentTimeMillis()): String = when {
    text.trim().isEmpty() -> "Say what to be reminded about."
    text.trim().length > REMINDER_MAX_TEXT -> "Keep it to $REMINDER_MAX_TEXT characters."
    due == null -> "Choose when."
    due <= now -> "Choose a time that is still ahead."
    due > now + REMINDER_MAX_AHEAD_DAYS * 86_400_000L -> "A reminder can be at most a year ahead."
    else -> ""
}

/** The words as they are saved: trimmed, with each run of spaces as one. */
fun reminderText(text: String): String = text.trim().replace(Regex("\\s+"), " ")

// ---------- Charts in the chat (chartFor.ts) ----------

data class ChartTable(val head: List<String>, val rows: List<List<String>>)
data class ChartSeries(val name: String, val tone: String, val values: List<Double>) // tone: "ty" this year, "ly" last year
data class ChartBar(val key: String, val label: String, val value: Double, val text: String, val sub: String? = null, val tone: String? = null)

sealed interface ChartSpec {
    val title: String; val sub: String?; val table: ChartTable
    data class Columns(override val title: String, override val sub: String?, val cats: List<String>, val series: List<ChartSeries>, val money: Boolean, val label: String, override val table: ChartTable, val shape: String = "columns") : ChartSpec // shape: "columns" or "line"
    data class Bars(override val title: String, override val sub: String?, val rows: List<ChartBar>, override val table: ChartTable) : ChartSpec
}

private val CHART_ASK = Regex("""^(?:(?:can|could|would|will)\s+(?:you|u|yo\w{0,2})\s+)?(?:please\s+)?(?:(show|draw|make|give|turn|put|change|switch|create|do|plot)\s+(?:me\s+)?(?:that|it|this|the chart|the graph)?\s*(?:as|into|in|to)?\s*(?:an?\s+)?)?(line|bar|column)s?(?:\s+(chart|graph|cahrt|chrat|grpah|graf))?(?:\s+(?:please|instead))?\s*[?.!]*$""", RegexOption.IGNORE_CASE)

/** A request to redraw the chart just shown ("Line chart?", "show that as a line", "as bars please"): "line" or "columns", or null for anything else (chartFor.ts chartAsk). */
fun chartAsk(text: String): String? {
    val m = CHART_ASK.find(text.trim()) ?: return null
    if (m.groupValues[1].isEmpty() && m.groupValues[3].isEmpty()) return null // a bare "line" or "bars" is not a chart request
    return if (m.groupValues[2].equals("line", ignoreCase = true)) "line" else "columns"
}

private val ASKS_LINE = Regex("""\bline\s+(?:chart|graph|cahrt|chrat|grpah|graf)\b|\bas\s+an?\s+line\b""", RegexOption.IGNORE_CASE)

/** A question that itself asks for a line ("a line chart of sales for items starting with HSW"), so its chart is drawn as a line from the start (chartFor.ts asksLine). */
fun asksLine(q: String): Boolean = ASKS_LINE.containsMatchIn(q)
fun shaped(c: ChartSpec?, q: String): ChartSpec? = if (c is ChartSpec.Columns && asksLine(q)) c.copy(shape = "line") else c

/** The chart just shown, drawn the way asked, with what George says. Only weekly (column) charts can be a line; anything else is said plainly (chartFor.ts reshape). */
fun reshape(spec: ChartSpec?, want: String): Pair<String, ChartSpec?> = when (spec) {
    null -> "There is no chart here to redraw yet. Ask me about sales and I will chart the figures." to null
    is ChartSpec.Bars -> if (want == "line") "That one is a ranked list, so it can only be shown as bars. A line works for figures week by week, such as weekly sales." to null else "Here it is as bars." to spec
    is ChartSpec.Columns -> (if (want == "line") "Here it is as a line." else "Here it is as columns.") to spec.copy(shape = want)
}

/** JavaScript's Number(v) for a JSON value, with anything that is not a finite number as 0. */
fun jnum(e: JsonElement?): Double {
    val p = e as? JsonPrimitive ?: return 0.0
    if (p is JsonNull) return 0.0
    p.booleanOrNull?.let { if (!p.isString) return if (it) 1.0 else 0.0 }
    val n = jsNumber(p.content)
    return if (n.isFinite()) n else 0.0
}

/** String(v ?? ''): the text of a JSON value, empty for nothing. */
fun jstr(e: JsonElement?): String = when (e) {
    null, is JsonNull -> ""
    is JsonPrimitive -> e.content
    else -> e.toString()
}

private fun jsRound(n: Double): Double = floor(n + 0.5)

/** Whole dollars with separators: "$1,234,568", "−$500". */
fun wholeDollars(n: Double): String = "${if (n < 0) "−" else ""}$${localeNum(jsRound(abs(n)))}"
private fun signed(n: Double) = "${if (n > 0) "+" else if (n < 0) "−" else ""}$${localeNum(jsRound(abs(n)))}"
private fun whole(n: Double) = localeNum(jsRound(n))
private fun rowsOf(rows: List<JsonElement>?): List<JsonObject> = rows?.mapNotNull { it as? JsonObject } ?: emptyList()

/** A report's rows as a table: on screen under the chart, and in the download. */
fun reportTable(rows: List<JsonElement>, comparable: Boolean): ChartTable = ChartTable(
    listOf("Group", "Sales", "Share", "Units") + if (comparable) listOf("Period before", "Change") else emptyList(),
    rowsOf(rows).map { r ->
        listOf(jstr(r["label"]), wholeDollars(jnum(r["net_sales"])), "${jsNum(jnum(r["share_pct"]))}%", localeNum(jnum(r["qty"]))) +
            if (comparable) {
                val ch = r["change_pct"].prim()?.takeIf { !it.isString }?.content?.toDoubleOrNull()
                listOf(wholeDollars(jnum(r["prev_sales"])), if (ch != null) "${if (ch > 0) "+" else ""}${jsNum(ch)}%" else "new")
            } else emptyList()
    },
)

/** The same rows as a spreadsheet file, with plain numbers. A cell that would run as a formula is made plain text. */
fun reportCsv(rows: List<JsonElement>, comparable: Boolean): String {
    fun cell(v: JsonElement?): String {
        val t = jstr(v)
        val safe = if ((v as? JsonPrimitive)?.isString == true && Regex("^[=+\\-@\\t\\r]").containsMatchIn(t)) "'$t" else t
        return if (Regex("[\",\\n\\r]").containsMatchIn(safe)) "\"${safe.replace("\"", "\"\"")}\"" else safe
    }
    val keys = listOf("key", "label", "net_sales", "share_pct", "qty") + if (comparable) listOf("prev_sales", "change", "change_pct") else emptyList()
    val head = listOf("Code", "Name", "Sales", "Share %", "Units") + if (comparable) listOf("Sales before", "Change", "Change %") else emptyList()
    return (listOf(head.joinToString(",") { cell(JsonPrimitive(it)) }) + rowsOf(rows).map { r -> keys.joinToString(",") { cell(r[it]) } }).joinToString("\r\n")
}

/** A chart drawn straight from a tool's rows, so every bar is a number from the data; null when there is nothing worth drawing. */
fun chartFor(tool: String, result: ToolResult): ChartSpec? {
    val rows = rowsOf(result.rows)
    if (rows.isEmpty()) return null

    result.report?.let { rep ->
        val t = reportTable(result.rows!!, rep.comparable)
        val bars = rows.take(10).filter { jnum(it["net_sales"]) > 0 }.mapIndexed { i, r -> ChartBar("${jstr(r["key"])}$i", jstr(r["label"]), jnum(r["net_sales"]), wholeDollars(jnum(r["net_sales"]))) }
        return if (bars.isNotEmpty()) ChartSpec.Bars("Sales", rep.title, bars, t) else null
    }

    when (tool) {
        "sales_trend" -> {
            val weeks = rows.reversed() // the tool lists newest first; a trend reads left to right
            if (weeks.size < 2) return null
            val ty = weeks.map { jnum(it["ty_sales"]) }; val ly = weeks.map { jnum(it["ly_sales"]) }
            val hasLy = ly.any { it > 0 }
            return ChartSpec.Columns(
                "Weekly sales", if (hasLy) "This year beside the same week last year" else null, weeks.map { "W${jsNum(jnum(it["week"]))}" },
                listOf(ChartSeries("This year", "ty", ty)) + if (hasLy) listOf(ChartSeries("Last year", "ly", ly)) else emptyList(), true, "Weekly sales",
                ChartTable(listOf("Week", "This year") + if (hasLy) listOf("Last year") else emptyList(), weeks.mapIndexed { i, w -> listOf("Week ${jsNum(jnum(w["week"]))}", wholeDollars(ty[i])) + if (hasLy) listOf(wholeDollars(ly[i])) else emptyList() }),
            )
        }
        "compare_weeks" -> {
            val r = rows[0]
            val pts = mutableListOf<Pair<String, Double>>()
            if (r["ly_sales"].prim() != null && jnum(r["ly_sales"]) > 0) pts += "Same week last year" to jnum(r["ly_sales"])
            if (r["prev_sales"].prim() != null) pts += "Week before" to jnum(r["prev_sales"])
            pts += "This week" to jnum(r["ty_sales"])
            if (pts.size < 2) return null
            return ChartSpec.Columns("Sales compared", null, pts.map { it.first }, listOf(ChartSeries("Sales", "ty", pts.map { it.second })), true, "Sales this week, the week before and last year", ChartTable(listOf("Week", "Sales"), pts.map { listOf(it.first, wholeDollars(it.second)) }))
        }
        "item_movers" -> {
            val bars = rows.take(10).mapIndexed { i, r -> val ch = jnum(r["sales_change"]); ChartBar("${jstr(r["item_code"])}$i", jstr(r["item_code"]), abs(ch), signed(ch), jstr(r["description"]), if (ch >= 0) "ty" else "ly") }
            return ChartSpec.Bars("Items that moved", "Change in sales on the week before", bars, ChartTable(listOf("Item", "Change in sales"), bars.map { listOf("${it.label} ${it.sub}".trim(), it.text) }))
        }
        "sales_outlook", "item_outlook" -> {
            val r = rows[0]
            val weekly = (r["weekly"] as? JsonArray)?.map { jnum(it) } ?: emptyList()
            if (weekly.size < 4) return null
            val isItem = tool == "item_outlook"
            val rate = if (isItem) jnum(r["rate_per_week"]) else jnum(r["average_weekly_sales"])
            val ahead = 13
            val past = weekly.indices.map { i -> val k = i - weekly.size + 1; if (k == 0) "now" else "$k" }
            val cats = past + (1..ahead).map { "+$it" }
            fun fmt(n: Double) = if (isItem) jsNum(jsRound(n * 10) / 10) else wholeDollars(n)
            return ChartSpec.Columns(
                if (isItem) "${r["item_code"].prim()?.content ?: "Item"}: sold and expected" else "Sales: so far and expected",
                "Weeks so far, then 13 weeks if the recent average carries on (no seasonal lift)", cats,
                listOf(ChartSeries("So far", "ty", weekly + List(ahead) { 0.0 }), ChartSeries("If it carries on", "ly", List(weekly.size) { 0.0 } + List(ahead) { rate })),
                !isItem, "Weekly figures so far and the expected weeks",
                ChartTable(listOf("Week", if (isItem) "Units" else "Sales"), weekly.mapIndexed { i, v -> listOf(past[i], fmt(v)) } + (1..ahead).map { listOf("+$it", fmt(rate)) }),
            )
        }
        "quote_summary" -> {
            val bars = rows.take(12).mapIndexed { i, r -> ChartBar("${jstr(r["doc_type"])}${jstr(r["status"])}$i", jstr(r["doc_type"]), jnum(r["count"]), jsNum(jnum(r["count"])), jstr(r["status"])) }.filter { it.value > 0 }
            if (bars.isEmpty()) return null
            return ChartSpec.Bars("Quotes and invoices", "How many in each state", bars, ChartTable(listOf("Type", "State", "Count"), bars.map { listOf(it.label, it.sub ?: "", it.text) }))
        }
    }

    // Plain bars for a ranked list: only when there are at least two to compare and something is above zero.
    fun ranked(title: String, sub: String, head: List<String>, list: List<ChartBar>): ChartSpec? {
        val bars = list.filter { it.value > 0 }
        if (bars.size < 2) return null
        return ChartSpec.Bars(title, sub, bars, ChartTable(head, bars.map { listOf("${it.label} ${it.sub ?: ""}".trim(), it.text) }))
    }

    return when (tool) {
        "get_stock" -> ranked("Stock on hand", "Items with the least stock", listOf("Item", "On hand"), rows.take(20).mapIndexed { i, r ->
            ChartBar("${jstr(r["item_code"])}$i", jstr(r["item_code"]), maxOf(jnum(r["actual_stock"]), 0.0), whole(jnum(r["actual_stock"])), r["description"].prim()?.content?.takeIf { it.isNotEmpty() })
        })
        "get_item_sales" -> {
            // titled and measured as the answer was: units or dollars, most or least, over the same weeks
            val s = result.summary ?: emptyMap()
            val byValue = s["by_value"] == 1.0
            val whenText = if ((s["weeks"] ?: 0.0) > 1) "weeks ${s["from_week"]?.let(::jsNum)} to ${s["week"]?.let(::jsNum)}" else if (s["week"] != null && s["week"] != 0.0) "week ${jsNum(s["week"]!!)}" else "the latest week"
            ranked(if (s["lowest"] == 1.0) "Lowest items" else "Top items", "${if (byValue) "Sales value" else "Units sold"}, $whenText", listOf("Item", if (byValue) "Sales" else "Units"), rows.take(10).mapIndexed { i, r ->
                val v = jnum(if (byValue) r["net_sales"] else r["qty"])
                ChartBar("${jstr(r["item_code"])}$i", jstr(r["item_code"]), v, if (byValue) wholeDollars(v) else whole(v), jstr(r["description"]))
            })
        }
        "get_orders" -> ranked("Stock orders", "Units on each order, newest first", listOf("Order", "Units"), rows.take(12).mapIndexed { i, r ->
            val nav = jstr(r["nav_ref"])
            ChartBar("${if (r["nav_ref"].prim() != null) nav else jstr(r["created_at"])}$i", nav.ifEmpty { jstr(r["created_at"]).take(10).ifEmpty { "Order" } }, jnum(r["units"]), whole(jnum(r["units"])), jstr(r["status"]))
        })
        "analytics_by_store" -> ranked("App use by store", "Events in the period", listOf("Store", "Events"), rows.take(15).mapIndexed { i, r ->
            ChartBar("${jstr(r["store"])}$i", jstr(r["store"]), jnum(r["events"]), whole(jnum(r["events"])))
        })
        "avg_sales" -> {
            val weeks = rows.sortedBy { jnum(it["fy"]) * 100 + jnum(it["week"]) }
            if (weeks.size < 2) null else {
                val ty = weeks.map { jnum(it["ty_sales"]) }
                ChartSpec.Columns("Weekly sales", null, weeks.map { "W${jsNum(jnum(it["week"]))}" }, listOf(ChartSeries("Sales", "ty", ty)), true, "Weekly sales", ChartTable(listOf("Week", "Sales"), weeks.mapIndexed { i, w -> listOf("Week ${jsNum(jnum(w["week"]))}", wholeDollars(ty[i])) }))
            }
        }
        else -> null
    }
}

// ---------- Measuring a space from a photo (measure.ts) ----------

data class Measured(val subject: String, val widthMm: Double, val heightMm: Double, val depthMm: Double?, val confidence: String, val uncertaintyPct: Double, val reference: String, val warnings: List<String>)

fun measuredOf(o: JsonObject): Measured = Measured(o.s("subject") ?: "", o.d("width_mm") ?: 0.0, o.d("height_mm") ?: 0.0, o.d("depth_mm"), o.s("confidence") ?: "low", o.d("uncertainty_pct") ?: 0.0, o.s("reference") ?: "", o.strings("warnings"))

/** The wording that goes into George so the "Will it fit?" tool gets the numbers, the shelves and the allowance for error. */
fun spaceQuestion(widthMm: Double, heightMm: Double, uncertaintyPct: Double, depthMm: Double, levels: Int): String {
    val lv = if (levels > 1) ", $levels shelves" else ""
    return "Will these fit in a space ${jsNum(widthMm)} wide, ${jsNum(depthMm)} deep and ${jsNum(heightMm)} high$lv (measured from a photo, about ${jsNum(Math.ceil(uncertaintyPct))}% off): ITEMCODE:1?"
}

// ---------- Codes read off a label photo (labels.ts) ----------

private val CODE = Regex("\\b([A-Z]{2,3})[ -]?([0-9OIlS]{3,9})\\b")
private val LOOKALIKE = mapOf('O' to '0', 'I' to '1', 'l' to '1', 'S' to '5')

/** EAN-13 / UPC-A check digit: the last digit must match the weighted sum of the others. */
fun validBarcode(digits: String): Boolean {
    if (!Regex("^\\d{12,13}$").matches(digits)) return false
    val d = digits.padStart(13, '0').map { it - '0' }
    val sum = (0 until 12).sumOf { i -> d[i] * if (i % 2 == 0) 1 else 3 }
    return (10 - sum % 10) % 10 == d[12]
}

data class Found(val codes: List<String>, val barcodes: List<String>)

fun extractCodes(text: String, max: Int = 5): Found {
    val codes = mutableListOf<String>()
    val upper = text.replace(Regex("\\s+"), " ")
    for (m in CODE.findAll(upper)) {
        val digits = m.groupValues[2].map { LOOKALIKE[it] ?: it }.joinToString("")
        if (!Regex("^\\d{3,9}$").matches(digits)) continue
        val code = m.groupValues[1] + digits
        if (code !in codes) codes += code
    }
    val barcodes = mutableListOf<String>()
    for (m in Regex("\\b\\d{12,13}\\b").findAll(upper.replace(Regex("(\\d)[ -](?=\\d)"), "$1"))) if (validBarcode(m.value) && m.value !in barcodes) barcodes += m.value
    return Found(codes.take(max), barcodes.take(max))
}

/** The line added to the question when a label was read, e.g. "Label text shows: ANA0001, barcode 9300000000008." Empty when nothing useful was found. */
fun labelLine(f: Found): String {
    val parts = f.codes + f.barcodes.map { "barcode $it" }
    return if (parts.isNotEmpty()) "Label text shows: ${parts.joinToString(", ")}." else ""
}

// ---------- A photo for George (image.ts) ----------

const val GEORGE_PHOTO_SIDE = 1024
const val MAX_DATA_URL = 600_000 // the server accepts up to 700,000 characters; stay clear of it

fun isImageFile(type: String?, size: Long): Boolean = type != null && Regex("^image/(jpeg|png|webp|heic|heif)$", RegexOption.IGNORE_CASE).matches(type) && size in 1..25_000_000

/** Reads a label photo with the phone's own text reader. Never throws: a failed read just means no codes (the photo can still go to the vision model). */
suspend fun readLabel(engine: suspend () -> String): Pair<Found, String> = try {
    val found = extractCodes(engine())
    found to labelLine(found)
} catch (e: Exception) {
    if (e is kotlinx.coroutines.CancellationException) throw e
    Found(emptyList(), emptyList()) to ""
}

private val AU_DAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

/** "Sat, 4 July, 12:05 am": a reminder's time as the bell writes it (en-AU weekday, day, month, hour and minute). */
fun reminderWhen(at: java.time.Instant, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
    val d = at.atZone(zone)
    return "${AU_DAYS[d.dayOfWeek.value - 1]}, ${d.dayOfMonth} ${AU_MONTHS[d.monthValue - 1]}, ${clock(d.hour, d.minute)}"
}
