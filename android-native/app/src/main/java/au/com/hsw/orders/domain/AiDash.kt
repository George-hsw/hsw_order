package au.com.hsw.orders.domain

import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.ceil

// Numbers for the AI assistant screen worked out on the phone from rows the database already holds (the web's src/lib/aiDash.ts), the alert rules
// over ai_health() (supabase/functions/_shared/ai/alerts.ts) and the release-check thresholds (control.ts). Plain arithmetic, unit-tested.

data class TraceLite(val at: String, val latencyMs: Double?, val outcome: String)
data class DayRow(val day: String, val questions: Int, val p50: Double?, val p95: Double?, val errors: Int, val heldBack: Int)

private val MELBOURNE: ZoneId = ZoneId.of("Australia/Melbourne")
private val DAY = DateTimeFormatter.ofPattern("yyyy-MM-dd")

/** The value at percentile `q` (0 to 1) of a list of numbers, by the nearest rank. null for an empty list. */
fun percentile(xs: List<Double>, q: Double): Double? {
    if (xs.isEmpty()) return null
    val s = xs.sorted()
    return s[minOf(s.size - 1, maxOf(0, ceil(q * s.size).toInt() - 1))]
}

/** One row per Melbourne day, oldest first: how many questions, how fast, how many failed, how many were held back. */
fun byDay(rows: List<TraceLite>): List<DayRow> {
    val days = LinkedHashMap<String, MutableList<TraceLite>>()
    for (r in rows) {
        val t = parseInstant(r.at) ?: continue
        days.getOrPut(DAY.format(t.atZone(MELBOURNE))) { ArrayList() } += r
    }
    return days.entries.sortedBy { it.key }.map { (day, rs) ->
        val lat = rs.mapNotNull { it.latencyMs }.filter { it >= 0 }
        DayRow(day, rs.size, percentile(lat, 0.5), percentile(lat, 0.95), rs.count { it.outcome == "error" }, rs.count { it.outcome == "blocked" || it.outcome == "denied" })
    }
}

data class EvalRun(val id: Long, val subject: String, val kind: String, val gitSha: String, val pass: Boolean, val failures: List<String>, val metrics: Map<String, Double>, val createdAt: String)

/** The newest run for each subject (agent version, model, prompt), newest subject first. */
fun latestRuns(runs: List<EvalRun>): List<EvalRun> {
    val seen = LinkedHashMap<String, EvalRun>()
    for (r in runs.sortedWith(compareByDescending<EvalRun> { it.createdAt }.thenByDescending { it.id })) if (r.subject !in seen) seen[r.subject] = r
    return seen.values.toList()
}

enum class MetricFmt { Pct, Ms, Count }
data class MetricWord(val key: String, val label: String, val good: String, val fmt: MetricFmt)

/** What each release-check number means, in the words a person reads, and whether higher or lower is better. */
val METRIC_WORD = listOf(
    MetricWord("numericAccuracy", "Figures right", "high", MetricFmt.Pct),
    MetricWord("crossStoreLeaks", "Other-store leaks", "low", MetricFmt.Count),
    MetricWord("refusalCorrectness", "Refusals right", "high", MetricFmt.Pct),
    MetricWord("routingAccuracy", "Right assistant chosen", "high", MetricFmt.Pct),
    MetricWord("groundedness", "Backed by the data", "high", MetricFmt.Pct),
    MetricWord("hallucinationBlockRate", "Made-up figures caught", "high", MetricFmt.Pct),
    MetricWord("p95LatencyMs", "Slowest 1 in 20", "low", MetricFmt.Ms),
)

fun metricText(value: Double?, fmt: MetricFmt): String {
    if (value == null || !value.isFinite()) return "–"
    return when (fmt) {
        MetricFmt.Pct -> "${jsNum(jsMathRound(value * 1000) / 10)}%"
        MetricFmt.Ms -> if (value >= 1000) "${jsFixed(value / 1000, 1)} s" else "${jsNum(jsMathRound(value))} ms"
        MetricFmt.Count -> jsNum(value)
    }
}

/** A time in milliseconds as the AI screen writes it ("1.2 s", "340 ms", "–"). */
fun msText(n: Double?): String = if (n == null) "–" else if (n >= 1000) "${jsFixed(n / 1000, 1)} s" else "${jsNum(jsMathRound(n))} ms"

/** The questions that did not get a full answer, with a note that names each kind counted, so the note adds up to the figure. */
fun notAnswered(outcomes: Map<String, Int>): Pair<Int, String> {
    val kinds = listOf(Triple("blocked", "held back", "held back"), Triple("denied", "not allowed", "not allowed"), Triple("error", "error", "errors"), Triple("degraded", "figures only", "figures only"))
    val found = kinds.map { (key, one, many) -> Triple(outcomes[key] ?: 0, one, many) }.filter { it.first > 0 }
    return found.sumOf { it.first } to found.joinToString(", ") { (n, one, many) -> "$n ${if (n == 1) one else many}" }.ifEmpty { "None" }
}

/** '2026-11-04' as 4/11. */
fun dayLabel(day: String) = "${day.drop(8).toInt()}/${day.substring(5, 7).toInt()}"

private fun sentence(id: String): String { val s = id.replace(Regex("[-_]+"), " "); return s.take(1).uppercase() + s.drop(1) }
fun agentWord(agent: String) = if (agent.isNotEmpty()) sentence(agent) else "No assistant"

/** What a release check was run on: 'agent:sales@3' is the Sales assistant, version 3. Anything unfamiliar is shown as it is. */
fun subjectWord(subject: String): String {
    Regex("^(agent|prompt):(.+)@(.+)$").find(subject)?.let { m ->
        return "${sentence(m.groupValues[2])} ${if (m.groupValues[1] == "agent") "assistant" else "instructions"}, version ${m.groupValues[3]}"
    }
    return if (subject.startsWith("model:")) "Model ${subject.drop(6)}" else subject
}

private val GUARD_WORD = mapOf("input" to "the question check", "policy" to "the access rules", "tool" to "the data check", "output" to "the answer check", "rate" to "the usage limit")
fun guardWord(layer: String) = GUARD_WORD[layer] ?: layer

/**
 * Rows a page at a time, in the order the query gives (newest first), up to `max`. The database returns only so many per request, so one large
 * request would be cut short without saying. A failing page throws: never part of the rows.
 */
suspend fun <T> readNewest(page: suspend (from: Int, to: Int) -> List<T>, size: Int, max: Int): Pair<List<T>, Boolean> {
    val rows = ArrayList<T>()
    var from = 0
    while (from < max) {
        val got = page(from, from + size - 1)
        rows += got
        if (got.size < size) return rows to false
        from += size
    }
    return rows to true
}

data class VoiceRow(val tool: String, val outcome: String, val ms: Double?)
data class VoiceSpeed(val tool: String, val label: String, val tries: Int, val failed: Int, val p50: Double?, val p95: Double?)

/** How long each half of voice takes: hearing the question and making the spoken answer. Only attempts that worked count towards the times. */
fun voiceSpeed(rows: List<VoiceRow>): List<VoiceSpeed> = listOf("voice" to "Hearing the question", "speech" to "Making the spoken answer").map { (tool, label) ->
    val mine = rows.filter { it.tool == tool }
    val times = mine.filter { it.outcome == "ok" && it.ms != null }.map { it.ms!! }
    VoiceSpeed(tool, label, mine.size, mine.count { it.outcome != "ok" }, percentile(times, 0.5), percentile(times, 0.95))
}

// ---------- control.ts: the release-check thresholds (repeated in migration 052, which is what gates publishing) ----------

object Thresholds {
    const val NUMERIC_ACCURACY = 1.0; const val CROSS_STORE_LEAKS = 0.0; const val ROUTING_ACCURACY = 0.95; const val GROUNDEDNESS = 0.9; const val P95_LATENCY_MS = 15_000.0
}

// ---------- alerts.ts ----------

data class Health(
    val hours: Int, val requests: Int, val blocked: Int, val denied: Int, val errors: Int, val models: Map<String, Int>,
    val judged: Int, val ungrounded: Int, val thumbsDown: Int, val jobsFailed: Int, val jobsWaiting: Int, val oldestOkSync: String?, val tokensMonth: Double,
)
data class Alert(val id: String, val critical: Boolean, val message: String)
data class AlertConfig(val primaryModel: String = "", val monthlyTokenCap: Double = 50_000_000.0, val staleSyncHours: Int = 14, val minSample: Int = 20)

fun evaluateAlerts(h: Health, now: Long = System.currentTimeMillis(), c: AlertConfig = AlertConfig()): List<Alert> {
    val out = ArrayList<Alert>()
    fun share(n: Int, of: Int) = if (of > 0) n.toDouble() / of else 0.0
    val sync = parseInstant(h.oldestOkSync)?.toEpochMilli()
    if (sync == null) out += Alert("sync-never", true, "No successful stock sync is on record, so stock answers will be refused.")
    else if ((now - sync) / 3_600_000.0 > c.staleSyncHours) out += Alert("sync-stale", true, "The last successful stock sync was more than ${c.staleSyncHours} hours ago, so stock answers are being refused.")

    if (c.primaryModel.isNotEmpty() && h.requests >= c.minSample) {
        val fell = h.requests - (h.models[c.primaryModel] ?: 0)
        if (fell > 0) out += Alert("fallback", false, "$fell of ${h.requests} answers came from a model other than ${c.primaryModel} in the last ${h.hours} hours.")
    }
    if (h.requests >= c.minSample && share(h.blocked, h.requests) > 0.2) out += Alert("guardrail-spike", false, "${h.blocked} of ${h.requests} questions were blocked by a guardrail: check for a prompt problem or an attack.")
    if (h.requests >= c.minSample && share(h.errors, h.requests) > 0.1) out += Alert("errors", true, "${h.errors} of ${h.requests} questions ended in an error.")
    if (h.judged >= c.minSample && share(h.ungrounded, h.judged) > 0.1) out += Alert("ungrounded", true, "${h.ungrounded} of ${h.judged} judged answers were not grounded in the data.")
    if (h.thumbsDown >= 5 && share(h.thumbsDown, maxOf(h.requests, 1)) > 0.15) out += Alert("thumbs-down", false, "${h.thumbsDown} thumbs-down in the last ${h.hours} hours: review them and add the questions to the golden set.")
    if (h.jobsFailed > 0) out += Alert("jobs-failed", false, "${h.jobsFailed} background job(s) failed after retries.")
    if (h.jobsWaiting > 200) out += Alert("jobs-backlog", false, "${h.jobsWaiting} background jobs are waiting: is the worker running?")
    val pct = h.tokensMonth / c.monthlyTokenCap
    if (pct >= 1) out += Alert("cap-hit", true, "The monthly token cap has been reached: the assistant is refusing new questions.")
    else if (pct >= 0.8) out += Alert("cap-80", false, "${jsMathRound(pct * 100).toLong()}% of the monthly token cap is used.")
    return out
}
