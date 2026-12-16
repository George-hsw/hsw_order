package au.com.hsw.orders.domain

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.YearMonth

// George, the assistant: the web app's src/lib/ai/chat.ts (the events), stream.ts, chips.ts, page.ts, fresh.ts and history.ts, line for line.
// Nothing here decides what a person may see: the server builds the chips and answers from the person's own sign-in.

data class Chip(val id: String, val label: String, val question: String, val agent: String, val prefill: Boolean = false)
data class Source(val n: Int, val label: String, val asOf: String?, val rows: Int, val detail: List<String>)
/** What the server says George can do for this person. photo: a vision model is available; many: they see several stores. */
data class GeorgeStart(val chips: List<Chip>, val photo: Boolean, val voice: Boolean = false, val many: Boolean = false)

data class ReminderDraft(val text: String, val dueAt: String, val label: String)
data class ReportInfo(val title: String, val comparable: Boolean, val follow: List<Pair<String, String>>)
data class DraftMeta(val id: String, val storeId: String, val vendorNo: String, val skipped: Int, val tags: List<String>)

/** What a tool sent back: the rows an answer was worked from, and anything to check and save (a draft order, a reminder). */
data class ToolResult(
    val rowCount: Int, val asOf: String?, val rows: List<JsonElement>?, val summary: Map<String, Double>?,
    val draft: DraftMeta?, val reminder: ReminderDraft?, val report: ReportInfo?,
)

sealed interface GeorgeEvent {
    data class Start(val traceId: String, val agent: String?) : GeorgeEvent
    data class Token(val text: String) : GeorgeEvent
    data class ToolStart(val tool: String) : GeorgeEvent
    data object NoAnswer : GeorgeEvent
    data class ToolEnd(val tool: String, val result: ToolResult) : GeorgeEvent
    data class Guardrail(val layer: String, val reason: String) : GeorgeEvent
    data class Breakpoint(val reason: String) : GeorgeEvent
    data class Sources(val items: List<Source>) : GeorgeEvent
    data class Confidence(val value: Double, val level: String, val reasons: List<String>) : GeorgeEvent
    data class End(val degraded: Boolean, val model: String) : GeorgeEvent
    data class Chat(val chatId: String) : GeorgeEvent
    /** Talk mode: one piece of the answer said aloud, sent after the answer in the same reply. audio: an mp3 in base64, null when it could not be made. */
    data class Speech(val index: Int, val of: Int, val line: String, val piece: String, val check: Boolean, val audio: String?) : GeorgeEvent
    data class Error(val message: String, val category: String?, val code: String?, val retryable: Boolean?) : GeorgeEvent
}

val georgeJson = Json { ignoreUnknownKeys = true; isLenient = true }

internal fun JsonElement?.prim(): JsonPrimitive? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }
internal fun JsonObject.s(key: String): String? = this[key].prim()?.content
internal fun JsonObject.b(key: String): Boolean? = this[key].prim()?.booleanOrNull
internal fun JsonObject.d(key: String): Double? = this[key].prim()?.doubleOrNull
internal fun JsonObject.strings(key: String): List<String> = (this[key] as? JsonArray)?.mapNotNull { it.prim()?.content } ?: emptyList()

private fun source(o: JsonObject) = Source(o.d("n")?.toInt() ?: 0, o.s("label") ?: "", o.s("as_of"), o.d("rows")?.toInt() ?: 0, o.strings("detail"))

fun sourcesOf(e: JsonElement?): List<Source> = (e as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(::source) } ?: emptyList()

private fun toolResult(o: JsonObject?): ToolResult {
    val r = o ?: JsonObject(emptyMap())
    val draft = (r["draft"] as? JsonObject)?.let { DraftMeta(it.s("id") ?: "", it.s("store_id") ?: "", it.s("vendor_no") ?: "", it.d("skipped")?.toInt() ?: 0, it.strings("tags")) }
    val reminder = (r["reminder"] as? JsonObject)?.let { ReminderDraft(it.s("text") ?: "", it.s("due_at") ?: "", it.s("label") ?: "") }
    val report = (r["report"] as? JsonObject)?.let { rep ->
        ReportInfo(rep.s("title") ?: "", rep.b("comparable") == true, (rep["follow"] as? JsonArray)?.mapNotNull { f -> (f as? JsonObject)?.let { (it.s("label") ?: "") to (it.s("question") ?: "") } } ?: emptyList())
    }
    val summary = (r["summary"] as? JsonObject)?.mapNotNull { (k, v) -> v.prim()?.doubleOrNull?.let { k to it } }?.toMap()
    return ToolResult(r.d("row_count")?.toInt() ?: 0, r.s("as_of"), (r["rows"] as? JsonArray)?.toList(), summary, draft, reminder, report)
}

/** One event as the server sent it, or null for one this app does not know (it is skipped, as the web's screen ignores it). */
fun eventOf(o: JsonObject): GeorgeEvent? = when (o.s("type")) {
    "start" -> GeorgeEvent.Start(o.s("traceId") ?: "", o.s("agent"))
    "token" -> GeorgeEvent.Token(o.s("text") ?: "")
    "tool_start" -> GeorgeEvent.ToolStart(o.s("tool") ?: "")
    "no_answer" -> GeorgeEvent.NoAnswer
    "tool_end" -> GeorgeEvent.ToolEnd(o.s("tool") ?: "", toolResult(o["result"] as? JsonObject))
    "guardrail_block" -> GeorgeEvent.Guardrail(o.s("layer") ?: "", o.s("reason") ?: "")
    "breakpoint" -> GeorgeEvent.Breakpoint(o.s("reason") ?: "")
    "sources" -> GeorgeEvent.Sources(sourcesOf(o["items"]))
    "confidence" -> GeorgeEvent.Confidence(o.d("value") ?: 0.0, o.s("level") ?: "high", o.strings("reasons"))
    "end" -> GeorgeEvent.End(o.b("degraded") == true, o.s("model") ?: "")
    "chat" -> GeorgeEvent.Chat(o.s("chatId") ?: "")
    "speech" -> GeorgeEvent.Speech(o.d("index")?.toInt() ?: 0, o.d("of")?.toInt() ?: 1, o.s("line") ?: "", o.s("piece") ?: "", o.b("check") == true, o.s("audio")?.takeIf { it.isNotEmpty() })
    "error" -> GeorgeEvent.Error(o.s("message") ?: "George could not answer. Please try again.", o.s("category"), o.s("code"), o.b("retryable"))
    else -> null
}

/** Splits a text buffer into whole events plus whatever is left of a half-received one. */
fun parseSse(buffer: String): Pair<List<GeorgeEvent>, String> {
    val parts = buffer.split("\n\n")
    val rest = parts.last()
    val events = mutableListOf<GeorgeEvent>()
    for (p in parts.dropLast(1)) {
        val line = p.split("\n").firstOrNull { it.startsWith("data: ") } ?: continue
        // a damaged event is skipped, the next one still arrives
        val o = runCatching { georgeJson.parseToJsonElement(line.substring(6)) as? JsonObject }.getOrNull() ?: continue
        eventOf(o)?.let { events += it }
    }
    return events to rest
}

/** The suggestions reply, or null when George is not on for this person (the launcher then stays hidden). */
fun startOf(o: JsonObject): GeorgeStart {
    val chips = (o["suggestions"] as? JsonArray)?.mapNotNull { e ->
        (e as? JsonObject)?.let { Chip(it.s("id") ?: "", it.s("label") ?: "", it.s("question") ?: "", it.s("agent") ?: "", it.b("prefill") == true) }
    } ?: emptyList()
    return GeorgeStart(chips, o.b("photo") == true, o.b("voice") == true, o.b("many") == true)
}

// ---------- While the person waits (stream.ts) ----------

private val TOOL_LABELS = mapOf(
    "get_sales_report" to "Looking at your sales",
    "avg_sales" to "Working out your averages",
    "get_item_sales" to "Looking at item sales",
    "get_orders" to "Looking at your orders",
    "get_stock" to "Checking your stock",
    "find_items" to "Searching the catalogue",
    "check_space" to "Checking the fit",
    "draft_order" to "Drafting your order",
    "promo_buys" to "Finding the best promo buys",
    "labels_waiting" to "Checking the labels to print",
    "label_help" to "Looking at how Labels works",
    "quote_help" to "Looking at how invoices work",
    "latest_manual" to "Reading the manuals",
    "analytics_by_store" to "Looking at the analytics",
    "flagged_logins" to "Checking sign-ins",
)

/** What to tell the person while they wait, or null when an event changes nothing they should see. */
fun statusFor(e: GeorgeEvent): String? = when (e) {
    is GeorgeEvent.Start -> if (e.agent != null) "Working out what you need" else null
    is GeorgeEvent.ToolStart -> TOOL_LABELS[e.tool] ?: "Looking at your data"
    is GeorgeEvent.ToolEnd -> "Checking and writing the answer"
    else -> null
}

/** About a second for a typical answer: long answers are not slower to start reading, short ones are not rushed past. */
fun frames(len: Int): Int = minOf(70, maxOf(20, Math.round(len / 2.0).toInt()))

/** How many characters to show after this frame: a step forward that ends on a word, so the screen never shows half a word. */
fun advance(shown: Int, text: String): Int {
    if (shown >= text.length) return text.length
    val step = maxOf(1, Math.ceil(text.length.toDouble() / frames(text.length)).toInt())
    var next = minOf(text.length, shown + step)
    while (next < text.length && !text[next - 1].isWhitespace() && !text[next].isWhitespace()) next++
    return next
}

// ---------- Which agent a screen belongs to (page.ts) ----------

private val BY_SCREEN = mapOf(
    "new" to "quotes", "docs" to "quotes", "reports" to "quotes", "tansel" to "quotes",
    "order" to "orders", "orders" to "orders", "price" to "orders", "count" to "orders", "counts" to "orders", "closures" to "orders", "holds" to "orders", "transfers" to "orders",
    "sales" to "sales", "analytics" to "analytics", "labels" to "labels", "home" to "planner", // the start screen is where "what should I do today" belongs
)

fun agentForPage(screen: String?): String? = screen?.let { BY_SCREEN[it] }

// ---------- How old the data is (fresh.ts) ----------

const val STALE_DAYS = 8
private val MELBOURNE: ZoneId = ZoneId.of("Australia/Melbourne")
/** en-AU's short months, as the browser writes them. */
val AU_MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec")

/** "Based on data from 14 Nov" when the data is older than STALE_DAYS, otherwise nothing. */
fun staleNote(iso: String?, now: Instant = Instant.now()): String? {
    // a plain date is midnight UTC, as JavaScript reads it
    val d = parseInstant(iso) ?: runCatching { java.time.LocalDate.parse(iso).atStartOfDay(java.time.ZoneOffset.UTC).toInstant() }.getOrNull() ?: return null
    if (now.toEpochMilli() - d.toEpochMilli() < STALE_DAYS * 86_400_000L) return null
    val m = d.atZone(MELBOURNE)
    return "Based on data from ${m.dayOfMonth} ${AU_MONTHS[m.monthValue - 1]}"
}

// ---------- Which suggestions, in what order (chips.ts) ----------

val AGENT_LABEL = mapOf("sales" to "Sales", "orders" to "Orders", "quotes" to "Quotes", "planner" to "Today", "labels" to "Labels", "space" to "Space", "ops" to "How we work", "analytics" to "Admin")

/** The ids worth asking first right now, most useful first. `now` is the person's own clock. */
fun timely(now: LocalDateTime): List<String> {
    val day = now.dayOfWeek.value % 7 // 0 Sunday, as JavaScript's getDay
    val hour = now.hour
    val date = now.dayOfMonth
    val lastDay = YearMonth.from(now).lengthOfMonth()
    val weekday = now.dayOfWeek != DayOfWeek.SATURDAY && now.dayOfWeek != DayOfWeek.SUNDAY
    val ids = mutableListOf<String>()
    if (weekday && hour < 10) ids += "planner-today" // the first thing on a working morning
    if ((day == 1 || day == 2) && hour < 15) ids += listOf("sales-last-week", "sales-compare") // the week just finished
    if (day == 5 && hour >= 12) ids += listOf("orders-stock", "orders-ordered") // before the weekend
    if (date >= lastDay - 2 || date <= 2) ids += listOf("quotes-overdue", "quotes-open") // month end and start: invoices to chase
    if (!weekday || hour >= 16) ids += "planner-reminders" // out of the rush: what was left to do
    return ids
}

/** Moves the timely suggestions to the front. On a screen that belongs to an agent, only that agent's (and the planner's) are moved. */
fun byTime(chips: List<Chip>, now: LocalDateTime, pageAgent: String? = null): List<Chip> {
    val want = timely(now).filter { id ->
        val c = chips.firstOrNull { it.id == id }
        c != null && (pageAgent == null || c.agent == pageAgent || c.agent == "planner")
    }
    if (want.isEmpty()) return chips
    val front = want.take(3).map { id -> chips.first { it.id == id } }
    return front + chips.filter { it !in front }
}

/** During a chat: questions already asked drop out, the agent that just answered comes first, ones that need typing come last. */
fun nextChips(chips: List<Chip>, asked: List<String>, lastAgent: String?, max: Int = 6): List<Chip> {
    val done = asked.map { it.trim().lowercase() }.toSet()
    fun rank(c: Chip) = if (c.prefill) 2 else if (c.agent == lastAgent) 0 else 1
    return chips.withIndex()
        .filter { (_, c) -> c.prefill || c.question.trim().lowercase() !in done }
        .sortedWith(compareBy({ rank(it.value) }, { it.index }))
        .take(max)
        .map { it.value }
}

// ---------- Earlier chats (history.ts) ----------

const val MAX_CHATS = 50

data class ChatSummary(val id: String, val title: String, val updatedAt: String)
data class StoredTurn(val q: String, val a: String, val held: Boolean = false, val photo: Boolean = false, val sources: List<Source> = emptyList())

/** The well-formed turns of a stored chat: each must have a question and an answer. */
fun storedTurns(e: JsonElement?): List<StoredTurn>? {
    val arr = e as? JsonArray ?: return null
    return arr.mapNotNull { t ->
        val o = t as? JsonObject ?: return@mapNotNull null
        val q = o["q"].prim()?.takeIf { it.isString }?.content ?: return@mapNotNull null
        val a = o["a"].prim()?.takeIf { it.isString }?.content ?: return@mapNotNull null
        StoredTurn(q, a, o.b("held") == true, o.b("photo") == true, sourcesOf(o["sources"]))
    }
}

/** Stored turns as screen turns: question, then answer. A held-back answer says so. Nothing here can be rated or acted on again. */
fun toShown(turns: List<StoredTurn>): List<Turn> = turns.flatMapIndexed { i, t ->
    listOf(
        Turn(id = i * 2 + 1.0, who = Who.Me, text = t.q, photo = if (t.photo) "Photo attached" else null, restored = true),
        Turn(id = i * 2 + 2.0, who = Who.George, text = t.a, sources = t.sources.ifEmpty { null }, note = if (t.held) "This answer was held back by a check." else null, restored = true),
    )
}

// ---------- A turn on the screen ----------

enum class Who { Me, George }
data class Conf(val level: String, val reasons: List<String>)
data class ReportCard(val rows: List<JsonElement>, val comparable: Boolean, val follow: List<Pair<String, String>>)
data class DraftCard(val meta: DraftMeta, val lines: List<DraftLine>)
data class QuoteCard(val quote: QuoteInput, val computed: Computed)

/** One bubble in the chat (the web's Turn). Ids are numbers, the answer to question n being n + 0.5, as on the web. */
data class Turn(
    val id: Double, val who: Who, val text: String,
    val restored: Boolean = false, val revealed: Boolean = false, val at: Long? = null, val agent: String? = null,
    val status: String? = null, val note: String? = null, val conf: Conf? = null, val sources: List<Source>? = null,
    val report: ReportCard? = null, val options: List<FlowOption>? = null, val card: QuoteCard? = null, val chart: ChartSpec? = null,
    val draft: DraftCard? = null, val reminder: ReminderDraft? = null, val failed: Boolean = false, val noRetry: Boolean = false,
    val trace: String? = null, val question: String? = null, val rated: Boolean = false, val photo: String? = null,
)

/** Only an answer George is not sure about says so; a confident one needs no label. */
val UNSURE = mapOf("medium" to "Fairly sure", "low" to "Not sure, please check")

/** "3 Dec 2026, 2:05 pm": toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }). */
fun mediumWhen(iso: String, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = (parseInstant(iso) ?: return iso).atZone(zone)
    return "${d.dayOfMonth} ${AU_MONTHS[d.monthValue - 1]} ${d.year}, ${clock(d.hour, d.minute)}"
}

/** "2:05 pm": the browser's en-AU hour and minute. */
fun clock(hour: Int, minute: Int): String = "${if (hour % 12 == 0) 12 else hour % 12}:${minute.toString().padStart(2, '0')} ${if (hour < 12) "am" else "pm"}"
