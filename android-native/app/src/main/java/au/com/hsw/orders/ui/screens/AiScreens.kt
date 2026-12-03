package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.BackLink
import androidx.compose.ui.semantics.heading
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.AiData
import au.com.hsw.orders.data.AiDoc
import au.com.hsw.orders.data.DocFile
import au.com.hsw.orders.data.RuleRow
import au.com.hsw.orders.data.RulesData
import au.com.hsw.orders.data.SpanRow
import au.com.hsw.orders.data.Theme
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.AlertConfig
import au.com.hsw.orders.domain.MAX_TONE
import au.com.hsw.orders.domain.METRIC_WORD
import au.com.hsw.orders.domain.MetricFmt
import au.com.hsw.orders.domain.SAFETY_LEVELS
import au.com.hsw.orders.domain.SheetRow
import au.com.hsw.orders.domain.SizeProblem
import au.com.hsw.orders.domain.SizeUnit
import au.com.hsw.orders.domain.TONE_EXAMPLES
import au.com.hsw.orders.domain.Thresholds
import au.com.hsw.orders.domain.ToneCheck
import au.com.hsw.orders.domain.agentWord
import au.com.hsw.orders.domain.byDay
import au.com.hsw.orders.domain.checkRule
import au.com.hsw.orders.domain.checkTone
import au.com.hsw.orders.domain.checkVendorCover
import au.com.hsw.orders.domain.chunkMarkdown
import au.com.hsw.orders.domain.cleanTags
import au.com.hsw.orders.domain.dayLabel
import au.com.hsw.orders.domain.describeRule
import au.com.hsw.orders.domain.docKind
import au.com.hsw.orders.domain.evaluateAlerts
import au.com.hsw.orders.domain.guardWord
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.jsMathRound
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.latestRuns
import au.com.hsw.orders.domain.metricText
import au.com.hsw.orders.domain.msText
import au.com.hsw.orders.domain.notAnswered
import au.com.hsw.orders.domain.parseSizes
import au.com.hsw.orders.domain.ruleFromForm
import au.com.hsw.orders.domain.sizeRowsOf
import au.com.hsw.orders.domain.subjectWord
import au.com.hsw.orders.domain.unknownCodes
import au.com.hsw.orders.domain.voiceSpeed
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.NumberFormat
import java.util.Locale

private enum class AiPane(val label: String) { Health("Health"), Settings("Settings") }
private val RANGES = listOf(24 to "Last 24 hours", 168 to "Last 7 days", 720 to "Last 30 days")
private val CHIP = mapOf("ok" to Tone.Ok, "blocked" to Tone.Warn, "denied" to Tone.Warn, "error" to Tone.Bad, "degraded" to Tone.Warn)
private val OUTCOME_WORD = mapOf("ok" to "Answered", "blocked" to "Held back", "denied" to "Not allowed", "error" to "Error", "degraded" to "Figures only")
private val LEVEL_WORD = mapOf("high" to "High", "medium" to "Medium", "low" to "Low")
private fun pct(n: Int, of: Int) = if (of > 0) "${jsNum(jsMathRound(n.toDouble() / of * 100))}%" else "–"
private fun aiWhen(iso: String) = transferWhen(iso)

/** What has been typed in the settings, kept while the admin looks at Health (the web keeps both panes on the page). */
private class Drafts {
    var title by mutableStateOf(""); var kind by mutableStateOf("manual"); var version by mutableStateOf("1"); var roles by mutableStateOf(listOf<String>()); var text by mutableStateOf("")
    var tone by mutableStateOf<String?>(null)
    var store by mutableStateOf(""); var tags by mutableStateOf<String?>(null)
    var thKind by mutableStateOf("category"); var thValue by mutableStateOf(""); var thTheme by mutableStateOf("")
    var rName by mutableStateOf(""); var rTag by mutableStateOf(""); var rTheme by mutableStateOf(""); var rBoost by mutableStateOf("20"); var rMonths by mutableStateOf(listOf<Int>()); var rMinWeeks by mutableStateOf("0")
    var vcVendor by mutableStateOf(""); var vcWeeks by mutableStateOf("4")
    var z by mutableStateOf<Double?>(null)
    fun clearDoc() { title = ""; kind = "manual"; version = "1"; roles = emptyList(); text = "" }
    fun clearRule() { rName = ""; rTag = ""; rTheme = ""; rBoost = "20"; rMonths = emptyList(); rMinWeeks = "0" }
}

/** A card or panel that could not be read: says what is missing and offers another go, so a failed load never looks like an empty one. */
@Composable
private fun LoadError(what: String, hint: String? = null, retry: () -> Unit) = StateBlock("Could not load $what", hint, error = true, onRetry = retry, compact = true)

/** One line of a findings list: a chip, words, and a time or an action at the end (the web's ul.findings li). */
@Composable
private fun Finding(chip: String?, tone: Tone = Tone.Plain, trailing: String? = null, action: (@Composable () -> Unit)? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        chip?.let { ToneChip(it, tone) }
        content()
        trailing?.let { Muted(it) }
        action?.invoke()
    }
}

@Composable
private fun Findings(rows: List<@Composable () -> Unit>) = rows.forEachIndexed { i, r -> if (i > 0) Rule(); r() }

/** Several on/off choices side by side, each pressed when chosen (the web's .segmented.months with aria-pressed). */
@Composable
private fun <T> ToggleChips(options: List<Pair<T, String>>, chosen: List<T>, onToggle: (T) -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        options.forEach { (v, label) ->
            val on = v in chosen
            Box(
                Modifier.heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small).background(if (on) HswColor.paper3 else HswColor.paper2)
                    .border(1.dp, if (on) HswColor.ink else HswColor.field, MaterialTheme.shapes.small)
                    .clickable(role = Role.Checkbox) { onToggle(v) }.semantics { contentDescription = label + if (on) ", chosen" else "" }
                    .padding(horizontal = HswSize.spaceSm),
                contentAlignment = Alignment.Center,
            ) { Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) HswColor.ink else HswColor.ink2) }
        }
    }
}

/** Up to five typed-ahead choices under a box (the web's datalist). */
@Composable
private fun Suggest(typed: String, options: List<String>, onPick: (String) -> Unit) {
    val t = typed.trim().lowercase()
    if (t.isEmpty()) return
    val hits = options.filter { it.lowercase().contains(t) && it.lowercase() != t }.take(5)
    if (hits.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        hits.forEach { h -> Text(h, Modifier.heightIn(min = HswSize.hit).clickable(role = Role.Button) { onPick(h) }.padding(horizontal = HswSize.spaceXs, vertical = HswSize.spaceSm), color = HswColor.link, style = MaterialTheme.typography.bodyMedium) }
    }
}

/** Admin only (web AiQuality.tsx): how the assistant is doing, and its settings. No answers or data rows are stored or shown. */
@Composable
fun AiScreen(vm: AdminViewModel, onMessage: (String) -> Unit, onBack: () -> Unit) {
    var pane by remember { mutableStateOf(AiPane.Health) }
    val drafts = remember { Drafts() }
    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                BackLink("Back to usage", onBack)
                Text("AI assistant", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                Segmented(AiPane.entries.map { it to it.label }, pane, { pane = it })
            }
        }
        when (pane) {
            AiPane.Health -> item(key = "health") { HealthPane(vm) }
            AiPane.Settings -> {
                item(key = "docs") { Procedures(vm, drafts, onMessage) }
                item(key = "tone") { ToneCard(vm, drafts, onMessage) }
                item(key = "rules") { OrderRules(vm, drafts, onMessage) }
                item(key = "safety") { SafetyStock(vm, drafts, onMessage) }
                item(key = "sizes") { ProductSizes(vm, onMessage) }
            }
        }
    }
}

// ---------- Health ----------

@Composable
private fun HealthPane(vm: AdminViewModel) {
    var hours by remember { mutableStateOf(24) }
    var reload by remember { mutableStateOf(0) }
    var data by remember { mutableStateOf<AiData?>(null) }
    var failed by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(hours, reload) {
        data = null; failed = false
        try { data = vm.repo.ai(hours) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    val retry: () -> Unit = { reload++ }
    val tokens = remember { NumberFormat.getNumberInstance(Locale.forLanguageTag("en-AU")) }

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Segmented(RANGES, hours, { hours = it })
        HswButton("Refresh", retry, primary = false)
        val a = data
        when {
            failed -> StateBlock("Could not load the assistant numbers", "Has migration 053 been applied, and are you signed in as an admin?", error = true, onRetry = retry)
            a == null -> LoadingState()
            else -> {
                val d = a.dash
                val missed = notAnswered(d.outcomes)
                val alerts = a.health?.let { evaluateAlerts(it, System.currentTimeMillis(), AlertConfig(primaryModel = "")) }
                val runs = a.runs?.let(::latestRuns)
                val days = a.days?.let(::byDay)
                val voice = a.voice?.let(::voiceSpeed)

                VizCard {
                    SectionHead("Needs a look", "Rules over the counts below. They point at things worth checking.")
                    when {
                        alerts == null -> LoadError("the health check", retry = retry)
                        alerts.isEmpty() -> Muted("Nothing needs attention.")
                        else -> Findings(alerts.map { al -> { Finding(if (al.critical) "Look now" else "Worth a look", if (al.critical) Tone.Bad else Tone.Warn) { Text(al.message, style = MaterialTheme.typography.bodyMedium) } } })
                    }
                }

                Kpis {
                    StatTile("Questions", d.requests.toString(), modifier = Modifier.weight(1f))
                    StatTile("Typical speed", msText(d.p50), "Slowest 1 in 20: ${msText(d.p95)}", Modifier.weight(1f))
                    StatTile("Held back or failed", pct(missed.first, d.requests), missed.second, Modifier.weight(1f))
                    StatTile("Used a backup model", pct(d.fallbacks, d.requests), modifier = Modifier.weight(1f))
                    StatTile("Answered from the cache", pct(d.cacheHits, d.requests), modifier = Modifier.weight(1f))
                    StatTile("Cost", "US$${jsFixed(d.costUsd, 2)}", "${tokens.format(d.tokens)} tokens", Modifier.weight(1f))
                }

                VizCard {
                    SectionHead("Release checks", "An assistant version goes live only after a test run passes: right figures, no leaks between stores, made-up figures caught, and fast enough. The database decides pass or fail.")
                    when {
                        runs == null -> LoadError("the release checks", retry = retry)
                        runs.isEmpty() -> Muted("No test runs recorded yet.")
                        else -> Findings(runs.map { r ->
                            {
                                val live = a.agents.firstOrNull { "agent:${it.agent}@${it.version}" == r.subject }
                                Finding(if (r.pass) "Passed" else "Failed", if (r.pass) Tone.Ok else Tone.Bad, aiWhen(r.createdAt)) {
                                    Text(subjectWord(r.subject) + (live?.let { ", ${if (it.status == "active") "live now" else it.status}" } ?: ""), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                                    Muted(METRIC_WORD.joinToString(", ") { m -> "${m.label} ${metricText(r.metrics[m.key], m.fmt)}" } + ".")
                                    if (!r.pass && r.failures.isNotEmpty()) Note(r.failures.joinToString("; "), bad = true)
                                }
                            }
                        })
                    }
                    Muted("To pass: figures right ${metricText(Thresholds.NUMERIC_ACCURACY, MetricFmt.Pct)}, leaks ${jsNum(Thresholds.CROSS_STORE_LEAKS)}, right assistant at least ${metricText(Thresholds.ROUTING_ACCURACY, MetricFmt.Pct)}, backed by the data at least ${metricText(Thresholds.GROUNDEDNESS, MetricFmt.Pct)}, slowest 1 in 20 under ${metricText(Thresholds.P95_LATENCY_MS, MetricFmt.Ms)}.")
                }

                if (days == null) VizCard { SectionHead("Speed by day"); LoadError("the daily figures", retry = retry) }
                else ChartCard(
                    "Speed by day", "Slowest 1 in 20 answers each day, in seconds. The table also lists errors.${if (a.daysCut) " There are too many questions to count them all, so this covers only the newest." else ""}",
                    TableData(listOf("Day", "Questions", "Typical", "Slowest 1 in 20", "Errors", "Held back"), days.map { listOf(dayLabel(it.day), it.questions.toString(), msText(it.p50), msText(it.p95), it.errors.toString(), it.heldBack.toString()) }),
                    legend = { Legend(listOf(VizTone.Ty to "Slowest 1 in 20")) },
                ) {
                    if (days.isEmpty()) Muted("No questions in this period.")
                    else ColumnChart(days.map { dayLabel(it.day) }, listOf(ColumnSeries("Slowest 1 in 20", VizTone.Ty, days.map { (it.p95 ?: 0.0) / 1000 })), fmt = { "${jsFixed(it, 1)} s" },
                        label = "Slowest 1 in 20 answers each day", height = 208.dp)
                }

                VizCard {
                    SectionHead("Voice speed", "The newest 1,000 voice steps in this period. The time to work out the answer is under Typical speed.")
                    when {
                        voice == null -> LoadError("the voice figures", retry = retry)
                        voice.none { it.tries > 0 } -> Muted("No voice use in this period.")
                        else -> Findings(voice.map { v -> { Finding(if (v.failed > 0) "${v.failed} failed" else "Working", if (v.failed > 0) Tone.Warn else Tone.Ok) {
                            Text(v.label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                            Muted("${v.tries} tries, typical ${msText(v.p50)}, slowest 1 in 20 ${msText(v.p95)}.")
                        } } })
                    }
                }

                VizCard {
                    SectionHead("Recent errors", "Answers that failed or fell back to figures only. Select one in Latest questions to see where it went wrong.")
                    val p = a.problems
                    when {
                        p == null -> LoadError("the recent errors", retry = retry)
                        p.isEmpty() -> Muted("No errors in this period.")
                        else -> Findings(p.map { t -> { Finding(OUTCOME_WORD[t.outcome] ?: t.outcome, CHIP[t.outcome] ?: Tone.Plain, aiWhen(t.at)) {
                            Text(t.question.ifEmpty { "(no question)" }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                            Muted("${agentWord(t.agent)}, ${msText(t.latencyMs)}${if (t.guardLayer.isNotEmpty()) ", held back by ${guardWord(t.guardLayer)}" else ""}")
                        } } })
                    }
                }

                VizCard {
                    SectionHead("How good the answers are", "Confidence is worked out by code from how each answer was made and checked, not by the model.")
                    Findings(listOf(
                        { Finding("High", Tone.Ok) { Text("${d.confidence["high"] ?: 0} answers. Worked out from the data by code, fresh, all checks passed.", style = MaterialTheme.typography.bodyMedium) } },
                        { Finding("Medium") { Text("${d.confidence["medium"] ?: 0} answers. A model wrote the wording, or the data or manual match was only fair.", style = MaterialTheme.typography.bodyMedium) } },
                        { Finding("Low", Tone.Warn) { Text("${d.confidence["low"] ?: 0} answers. Weak evidence: these are held back or replaced.", style = MaterialTheme.typography.bodyMedium) } },
                        { Finding("Checked") { Text("${d.judged} sampled answers were judged by a second model: ${d.ungrounded} were not grounded in the data. ${d.thumbsUp} helpful and ${d.thumbsDown} not helpful ratings.", style = MaterialTheme.typography.bodyMedium) } },
                    ))
                }

                VizCard {
                    SectionHead("By assistant")
                    if (d.byAgent.isEmpty()) Muted("No questions in this period.")
                    else Findings(d.byAgent.map { ag -> { Finding(agentWord(ag.agent)) {
                        Text("${ag.requests} questions, typical ${msText(ag.p50)}, slowest 1 in 20 ${msText(ag.p95)}. ${ag.problems} held back or failed${ag.avgConfidence?.let { ", average confidence ${jsNum(it)}" } ?: ""}.", style = MaterialTheme.typography.bodyMedium)
                    } } })
                    if (d.guardLayers.isNotEmpty()) Muted("Held back by: ${d.guardLayers.entries.joinToString(", ") { "${guardWord(it.key)} ${it.value}" }}.")
                }

                VizCard {
                    SectionHead("Latest questions", "Select one to see where the time went.")
                    val t = a.traces
                    when {
                        t == null -> LoadError("the latest questions", retry = retry)
                        t.isEmpty() -> Muted("Nothing yet.")
                        else -> Findings(t.map { tr -> { Finding(OUTCOME_WORD[tr.outcome] ?: tr.outcome, CHIP[tr.outcome] ?: Tone.Plain, aiWhen(tr.at)) {
                            Text(tr.question.ifEmpty { "(no question)" }, Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.Button) { open = if (open == tr.traceId) null else tr.traceId }
                                .semantics { contentDescription = tr.question.ifEmpty { "(no question)" } + if (open == tr.traceId) ", open" else ", closed" }.padding(vertical = HswSize.spaceXs),
                                style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = HswColor.link)
                            Text("${agentWord(tr.agent)}, ${msText(tr.latencyMs)}${if (tr.level.isNotEmpty()) ", ${LEVEL_WORD[tr.level] ?: tr.level} confidence" else ""}${if (tr.guardLayer.isNotEmpty()) ", held back by ${guardWord(tr.guardLayer)}" else ""}${if (tr.fellBack) ", backup model" else ""}${if (tr.cached) ", from cache" else ""}", style = MaterialTheme.typography.bodyMedium)
                            if (open == tr.traceId) Spans(vm, tr.traceId)
                        } } })
                    }
                }
            }
        }
    }
}

/** Where the time went in one answer: its steps from ai_spans. */
@Composable
private fun Spans(vm: AdminViewModel, traceId: String) {
    var reload by remember { mutableStateOf(0) }
    var spans by remember { mutableStateOf<List<SpanRow>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(traceId, reload) {
        spans = null; failed = false
        try { spans = vm.repo.spans(traceId) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    val s = spans
    when {
        failed -> LoadError("the steps", retry = { reload++ })
        s == null -> Muted("Loading steps")
        else -> s.forEachIndexed { i, sp ->
            Muted("${i + 1}. ${sp.name} ${msText(sp.durationMs)}${if (sp.status != "ok") " (${sp.status})" else ""}${sp.tool?.let { ": $it" } ?: ""}${sp.chose?.let { ": understood as $it" } ?: ""}${sp.model?.let { ": $it" } ?: ""}")
        }
    }
}

// ---------- Settings: procedures and documents ----------

private val ROLE_WORD = listOf("store" to "Store staff", "manager" to "Store managers", "area" to "Area managers", "ops" to "Operations", "admin" to "Admins")
private val KIND_WORD = mapOf("manual" to "Manual or procedure", "update" to "Update or announcement")
private const val MAX_CHARS = 200_000
private const val MAX_SECTIONS = 400

private fun Uri.name(context: android.content.Context): String =
    runCatching { context.contentResolver.query(this, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } }.getOrNull() ?: "file"

/**
 * The procedures, manuals and update notes George searches to answer "how do we..." questions (web Procedures.tsx). Each upload is cut at its
 * headings into passages, stored with their meaning as numbers so the right passage is found.
 */
@Composable
private fun Procedures(vm: AdminViewModel, f: Drafts, say: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var reload by remember { mutableStateOf(0) }
    var docs by remember { mutableStateOf<List<AiDoc>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf("") }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    LaunchedEffect(reload) {
        failed = false
        try { docs = vm.repo.docs() } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        val name = uri.name(context)
        val mime = context.contentResolver.getType(uri).orEmpty()
        scope.launch {
            val size = runCatching { context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } }.getOrNull() ?: -1L
            if (size > MAX_CHARS * 2L) return@launch say("That file is too large. Split it into smaller documents.")
            if (docKind(name, mime) == null) return@launch say("Upload a Word (.docx), PDF, text or Markdown file, or paste the text below.")
            val text = try {
                withContext(Dispatchers.IO) { DocFile.read(context, name, mime, context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)) }
            } catch (e: Exception) { e.unlessCancelled(); return@launch say("That file could not be read. Try saving it again, or paste the text below.") }
            if (text.isBlank()) return@launch say("No text was found in that file. A scanned PDF has none: paste the text below instead.")
            f.text = text
            if (f.title.isEmpty()) f.title = name.replace(Regex("\\.[^.]+$"), "").replace(Regex("[-_]+"), " ").trim()
        }
    }

    fun upload() {
        if (busy) return
        val title = f.title.trim()
        if (title.isEmpty()) return say("Give the document a title.")
        if (f.text.isBlank()) return say("Add the text, or choose a file.")
        if (f.text.length > MAX_CHARS) return say("That is too long. Split it into smaller documents.")
        val chunks = chunkMarkdown(f.text)
        if (chunks.size > MAX_SECTIONS) return say("That is ${chunks.size} sections. Split it into documents of up to $MAX_SECTIONS.")
        busy = true
        scope.launch {
            try {
                vm.repo.uploadDoc(f.kind, title, f.version.trim().ifEmpty { "1" }, f.roles, chunks) { progress = it }
                say("Added \"$title\" as ${chunks.size} searchable ${if (chunks.size == 1) "section" else "sections"}. George can use it now.")
                f.clearDoc(); reload++
            } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "The document could not be added. Check your connection and try again."); reload++ }
            finally { busy = false; progress = "" }
        }
    }

    VizCard {
        SectionHead("Procedures and documents", "What George searches to answer how-do-we questions. George answers only from these and shows where each answer came from. A new version of the same title replaces the old one.")
        val d = docs
        when {
            failed -> LoadError("the documents", "Has migration 066 been applied, and are you signed in as an admin?") { reload++ }
            d == null -> LoadingState()
            else -> {
                if (d.isEmpty()) Muted("No documents yet. George cannot answer procedure questions until you add some.")
                Findings(d.map { doc -> {
                    Finding(if (!doc.ready) "Unfinished" else if (doc.superseded) "Replaced" else "Current", if (!doc.ready) Tone.Warn else if (doc.superseded) Tone.Plain else Tone.Ok, action = {
                        HswButton("Delete", {
                            ask = AdminAsk("Delete \"${doc.title}\" (version ${doc.version})?", "George stops using it straight away. This cannot be undone: upload it again to bring it back.", "Delete", danger = true) {
                                scope.launch {
                                    try { vm.repo.deleteDoc(doc.id); say("Deleted."); reload++ } catch (e: Exception) { e.unlessCancelled(); say("That could not be deleted. Only an admin can change documents.") }
                                }
                            }
                        }, primary = false)
                    }) {
                        Text("${doc.title}  ·  version ${doc.version}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        val who = if (doc.roles.isEmpty()) "Everyone" else doc.roles.joinToString(", ") { r -> ROLE_WORD.firstOrNull { it.first == r }?.second ?: r }
                        Muted("${KIND_WORD[doc.kind] ?: doc.kind}, ${doc.chunks} sections. For: $who. Added ${transferDay(doc.publishedAt)}.${if (doc.embedModel.isNotEmpty()) " Searched with ${doc.embedModel}." else ""}")
                    }
                } })

                PanelHead("Add a document")
                Muted("Use headings (# Opening the store) to mark each section, and put each step on its own line. Each section becomes one passage George can find. You can also choose a Word (.docx) or PDF file: the text is read on this phone and put in the box for you to check before adding. A scanned PDF has no text to read.")
                HswField("Title", f.title, { f.title = it.take(200) }, placeholder = "Opening the store")
                Picker("What it is", KIND_WORD.toList(), f.kind, { f.kind = it })
                QField("Version", f.version, { f.version = it.take(40) }, hint = "A new version replaces the earlier one.")
                Muted("Who can find it (none ticked = everyone)")
                ToggleChips(ROLE_WORD, f.roles) { r -> f.roles = if (r in f.roles) f.roles - r else f.roles + r }
                QField("The text", f.text, { f.text = it }, lines = 8, placeholder = "# Opening the store\n\n1. Disarm the alarm within 30 seconds.\n2. Turn on the lights and the tills.")
                Actions {
                    HswButton("Choose a file", { chooser.launch(arrayOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/pdf", "text/*", "application/octet-stream")) }, primary = false)
                    HswButton(if (busy) progress.ifEmpty { "Adding…" } else "Add document", ::upload, enabled = !busy)
                }
            }
        }
    }
    AskHost(ask) { ask = null }
}

// ---------- Settings: how George sounds ----------

@Composable
private fun ToneCard(vm: AdminViewModel, f: Drafts, say: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var reload by remember { mutableStateOf(0) }
    var saved by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(reload) {
        failed = false
        try { val v = vm.repo.tone(); saved = v; if (f.tone == null || reload > 0) f.tone = v } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    val text = f.tone.orEmpty()
    val verdict = checkTone(text)
    val changed = saved != null && text.trim().replace(Regex("\\s+"), " ") != saved

    fun save() {
        val ok = verdict as? ToneCheck.Ok ?: return
        if (busy) return
        busy = true
        scope.launch {
            try { vm.repo.saveTone(ok.text); say(if (ok.text.isNotEmpty()) "Saved. George uses it from the next answer a model writes." else "Cleared. George goes back to its standard wording."); reload++ }
            catch (e: Exception) { e.unlessCancelled(); say("That could not be saved. Only an admin can change this.") }
            busy = false
        }
    }

    VizCard {
        SectionHead("How George sounds", "A short note about the style of George's wording. It never changes what George may say or show, and it does not touch answers that are worked out directly from your data.")
        when {
            failed -> LoadError("the style note", "Has migration 069 been applied, and are you signed in as an admin?") { reload++ }
            saved == null -> LoadingState()
            else -> {
                QField("Style note", text, { f.tone = it.take(MAX_TONE + 50) }, hint = "${text.length} of $MAX_TONE characters", lines = 3, placeholder = "Friendly and brief. Short sentences. Australian spelling.")
                (verdict as? ToneCheck.Bad)?.let { Note(it.why, bad = true) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                    TONE_EXAMPLES.forEach { x -> Text(x.substringBefore('.'), Modifier.heightIn(min = HswSize.hit).clickable(role = Role.Button) { f.tone = x }.padding(horizontal = HswSize.spaceXs, vertical = HswSize.spaceSm), color = HswColor.link, style = MaterialTheme.typography.bodyMedium) }
                }
                Actions {
                    HswButton(if (busy) "Saving…" else "Save", ::save, primary = false, enabled = verdict is ToneCheck.Ok && changed, busy = busy)
                    if (!saved.isNullOrEmpty()) HswButton("Clear", { f.tone = "" }, primary = false, enabled = !busy)
                }
            }
        }
    }
}

// ---------- Settings: ordering rules ----------

private val MATCH_KIND = listOf("category" to "a category", "division" to "a division", "item" to "one item code")
private val MATCH_WORD = mapOf("item" to "item code", "category" to "category", "division" to "division")

/** What the people who know the stores say about them (web OrderRules.tsx). George uses this when it drafts an order; the quantities are still worked out by code. */
@Composable
private fun OrderRules(vm: AdminViewModel, f: Drafts, say: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var reload by remember { mutableStateOf(0) }
    var data by remember { mutableStateOf<RulesData?>(null) }
    var failed by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) } // a second tap while the first is saving would add the row twice
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    LaunchedEffect(reload) {
        failed = false
        try { data = vm.repo.rules() } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    fun fail(what: String) = say("Could not $what. Only an admin or operations person can change this.")
    fun act(what: String, block: suspend () -> Unit) { scope.launch { try { block(); reload++ } catch (e: Exception) { e.unlessCancelled(); fail(what) } } }

    VizCard {
        SectionHead("Ordering rules", "What you know about your stores, so George's draft orders fit them: a store near the beach orders more beach items in summer. George only drafts; a person adds it to the order.")
        val d = data
        when {
            failed -> LoadError("the ordering rules", "Has migration 056 been applied?") { reload++ }
            d == null -> LoadingState()
            else -> {
                val sid = f.store.ifEmpty { d.stores.firstOrNull()?.first.orEmpty() }
                val current = d.tags[sid]?.joinToString(", ").orEmpty()

                PanelHead("Weeks of cover by vendor")
                Muted("Match a vendor's lead time. A vendor with weeks set uses them on every store's Order screen and in George's outlook; a vendor with none uses each store's own target (12 weeks unless the store chose another). Weeks are rounded up to a Hold choice: 8, then every 4.")
                if (!d.coverReady) LoadError("the weeks by vendor", "Has migration 065 been applied?") { reload++ }
                else {
                    if (d.covers.isEmpty()) Muted("No vendor has its own weeks yet.")
                    Findings(d.covers.map { (v, w) -> {
                        Finding("$w ${if (w == 1) "week" else "weeks"}", action = {
                            HswButton("Remove", { ask = AdminAsk("Remove the weeks set for $v?", "Its items go back to each store’s own target.", "Remove", danger = true) { act("remove it") { vm.repo.removeVendorCover(v) } } }, primary = false)
                        }) { Text(v, style = MaterialTheme.typography.bodyMedium) }
                    } })
                    HswField("Vendor", f.vcVendor, { f.vcVendor = it }, placeholder = "V100")
                    Suggest(f.vcVendor, d.vendors) { f.vcVendor = it }
                    QField("Weeks of cover", f.vcWeeks, { f.vcWeeks = it }, hint = "1 to 26, under 8 counts as 8. Setting a vendor again changes it.", keyboard = KeyboardType.Number)
                    HswButton("Save weeks", {
                        val (ok, why) = checkVendorCover(f.vcVendor, f.vcWeeks)
                        if (ok == null) say(why.orEmpty())
                        else scope.launch {
                            try { vm.repo.saveVendorCover(ok.first, ok.second); say("${ok.first} now aims for ${ok.second} ${if (ok.second == 1) "week" else "weeks"} of stock on the Order screen."); f.vcVendor = ""; reload++ }
                            catch (e: Exception) { e.unlessCancelled(); fail("save the weeks") }
                        }
                    }, primary = false)
                }

                PanelHead("Store tags")
                Muted("Short words that describe where a store is: beach, picnic spot, school, tourist, rural.")
                Picker("Store", d.stores, sid, { f.store = it; f.tags = null })
                HswField("Tags, separated by commas", f.tags ?: current, { f.tags = it }, placeholder = "beach, tourist")
                HswButton("Save tags", {
                    val (list, why) = cleanTags(f.tags ?: current)
                    if (list == null) say(why.orEmpty())
                    else if (sid.isNotEmpty()) scope.launch {
                        try { vm.repo.saveTags(sid, list); say("Tags saved."); f.tags = null; reload++ } catch (e: Exception) { e.unlessCancelled(); fail("save the tags") }
                    }
                }, primary = false, enabled = f.tags != null)

                PanelHead("Item themes")
                Muted("Which items belong to a theme. Name a whole category or division, so you do not tag items one by one.")
                if (d.themes.isEmpty()) Muted("No themes yet.")
                Findings(d.themes.map { t: Theme -> {
                    Finding(t.theme, action = {
                        HswButton("Remove", { ask = AdminAsk("Remove \"${t.value}\" from ${t.theme}?", null, "Remove", danger = true) { act("remove it") { vm.repo.removeTheme(t.id) } } }, primary = false)
                    }) { Text("${MATCH_WORD[t.kind] ?: t.kind} ${t.value}", style = MaterialTheme.typography.bodyMedium) }
                } })
                Picker("Match", MATCH_KIND, f.thKind, { f.thKind = it })
                HswField("Name or code", f.thValue, { f.thValue = it })
                Suggest(f.thValue, d.cats) { f.thValue = it }
                HswField("Theme", f.thTheme, { f.thTheme = it }, placeholder = "beach")
                HswButton("Add theme", {
                    val value = f.thValue.trim(); val theme = f.thTheme.trim().lowercase()
                    if (value.isEmpty() || theme.isEmpty()) say("Say which category, division or item, and the theme it belongs to.")
                    else if (!adding) {
                        adding = true
                        scope.launch {
                            try { vm.repo.addTheme(f.thKind, value, theme); f.thValue = ""; reload++ } catch (e: Exception) { e.unlessCancelled(); fail("add the theme") }
                            adding = false
                        }
                    }
                }, primary = false, enabled = !adding)

                PanelHead("Rules")
                if (d.rules.isEmpty()) Muted("No rules yet. Without rules George drafts exactly what the Order screen suggests.")
                Findings(d.rules.map { x: RuleRow -> {
                    Finding(if (x.active) "On" else "Off", if (x.active) Tone.Ok else Tone.Plain, action = {
                        Actions {
                            HswButton(if (x.active) "Turn off" else "Turn on", { act("change the rule") { vm.repo.setRuleActive(x.id, !x.active) } }, primary = false)
                            HswButton("Delete", { ask = AdminAsk("Delete the rule \"${x.name}\"?", null, "Delete", danger = true) { act("delete it") { vm.repo.deleteRule(x.id) } } }, primary = false)
                        }
                    }) {
                        Text(x.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        Muted(describeRule(x.storeTag, x.theme, x.minSoldWeeks, x.boostPct, x.months))
                    }
                } })
                HswField("Name", f.rName, { f.rName = it }, placeholder = "Beach stores, beach items")
                HswField("Store tag", f.rTag, { f.rTag = it }, placeholder = "beach")
                HswField("Item theme", f.rTheme, { f.rTheme = it }, placeholder = "beach")
                QField("Change in weeks of cover (%)", f.rBoost, { f.rBoost = it }, hint = "-50 to +100. Positive orders more.", keyboard = KeyboardType.Number)
                QField("Only items that sold in this many weeks (0 = any)", f.rMinWeeks, { f.rMinWeeks = it }, hint = "Out of the last 13. A good mover is 10 or more.", keyboard = KeyboardType.Number)
                Muted("Months (none ticked = all year)")
                ToggleChips(au.com.hsw.orders.domain.MONTH_SHORT.mapIndexed { i, m -> (i + 1) to m }, f.rMonths) { m -> f.rMonths = if (m in f.rMonths) f.rMonths - m else (f.rMonths + m).sorted() }
                HswButton("Save rule", {
                    if (adding) return@HswButton
                    val next = ruleFromForm(f.rName, f.rTag, f.rTheme, f.rBoost, f.rMonths, f.rMinWeeks)
                    val problems = checkRule(next)
                    if (problems.isNotEmpty()) return@HswButton say(problems.first())
                    adding = true
                    scope.launch {
                        try { vm.repo.addRule(next.name, next.storeTag, next.theme, next.boostPct.toInt(), next.months, next.minSoldWeeks); say("Rule saved. It applies the next time George drafts an order."); f.clearRule(); reload++ }
                        catch (e: Exception) { e.unlessCancelled(); fail("save the rule") }
                        adding = false
                    }
                }, primary = false, enabled = !adding)
            }
        }
    }
    AskHost(ask) { ask = null }
}

// ---------- Settings: safety stock ----------

/** A buffer on top of the weeks of cover for items whose sales are uneven (web SafetyStock.tsx). One setting for the whole chain. */
@Composable
private fun SafetyStock(vm: AdminViewModel, f: Drafts, say: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var reload by remember { mutableStateOf(0) }
    var saved by remember { mutableStateOf<Double?>(null) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(reload) {
        failed = false
        try { val v = vm.repo.safetyZ(); saved = v; if (f.z == null || reload > 0) f.z = v } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    val z = f.z ?: 0.0
    VizCard {
        SectionHead("Safety stock", "Adds a buffer to suggested orders for items whose weekly sales jump around. It applies to the Order screen, George's draft orders, the Needs list and closures. Slow sellers and items with under 8 weeks of sales never get one.")
        when {
            failed -> LoadError("the safety stock setting", "Has migration 074 been applied, and are you signed in as an admin?") { reload++ }
            saved == null -> LoadingState()
            else -> {
                Text("How sure to be of not running out", style = MaterialTheme.typography.labelMedium)
                SAFETY_LEVELS.forEach { l ->
                    Row(Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.RadioButton) { f.z = l.z }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(z == l.z, null, colors = RadioButtonDefaults.colors(selectedColor = HswColor.accent, unselectedColor = HswColor.field))
                        Column { Text(l.label, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold); Muted(l.note) }
                    }
                }
                HswButton(if (busy) "Saving…" else "Save", {
                    busy = true
                    scope.launch {
                        try { vm.repo.saveSafetyZ(z); say(if (z == 0.0) "No buffer: suggested orders are as before." else "Saved. Suggested orders include the buffer from the next time a screen loads."); reload++ }
                        catch (e: Exception) { e.unlessCancelled(); say("That could not be saved. Only an admin can change this.") }
                        busy = false
                    }
                }, primary = false, enabled = !busy && z != saved)
            }
        }
    }
}

// ---------- Settings: product sizes ----------

/** Product sizes (millimetres) for the "Will it fit?" check (web ProductSizes.tsx). Checked first, saved only after a confirm. */
@Composable
private fun ProductSizes(vm: AdminViewModel, say: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var stored by remember { mutableStateOf<Long?>(null) }
    var count by remember { mutableStateOf(0) }
    var file by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf<List<SheetRow?>?>(null) }
    var note by remember { mutableStateOf("") }
    var unit by remember { mutableStateOf<SizeUnit?>(null) } // null: work it out from the sheet
    var unknown by remember { mutableStateOf<List<SizeProblem>>(emptyList()) }
    var saving by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    LaunchedEffect(count) { stored = vm.repo.sizesStored() }
    val parsed = remember(rows, unit) { rows?.let { parseSizes(it, unit) } }
    // Which codes the catalogue does not know: a warning, not a block.
    LaunchedEffect(parsed) {
        unknown = emptyList()
        val lines = parsed?.lines.orEmpty()
        if (lines.isNotEmpty()) runCatching { vm.repo.knownCodes(lines.map { it.code }) }.onSuccess { unknown = unknownCodes(lines, it) }
    }
    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        val name = uri.name(context)
        scope.launch {
            try {
                val (r, n) = withContext(Dispatchers.IO) { sizeRowsOf(name, context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IllegalArgumentException("That file could not be read.")) }
                file = name; rows = r; note = n; unit = null
            } catch (e: Exception) { e.unlessCancelled(); say(e.message ?: "That file could not be read.") }
        }
    }
    fun plural(n: Int) = if (n == 1) "" else "s"

    VizCard {
        SectionHead("Product sizes", "Used by \"Will it fit?\". ${stored?.let { "$it product size${plural(it.toInt())} saved. " } ?: ""}Upload a sheet with the item code, width, depth and height.")
        HswButton("Choose a sheet", { chooser.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv", "text/comma-separated-values", "application/octet-stream")) }, primary = false)
        val p = parsed
        if (p != null) Picker("Unit in the sheet", listOf("auto" to "Work it out from the sheet", "mm" to "Millimetres", "cm" to "Centimetres", "m" to "Metres"), unit?.key ?: "auto",
            { k -> unit = SizeUnit.entries.firstOrNull { it.key == k } })
        if (note.isNotEmpty()) Note(note)
        if (p != null && p.headerRow < 0) Note("I could not find the item code, width, depth and height columns in $file. Check the headings, for example \"Item No.\", \"Width\", \"Depth\", \"Height\".", bad = true)
        if (p != null && p.headerRow >= 0) {
            val problems = p.problems + unknown
            val errors = problems.filter { it.error }
            val shown = (errors + problems.filter { !it.error }).take(12)
            val first = p.lines.firstOrNull()
            Note("$file: ${p.lines.size} size${plural(p.lines.size)} ready to save as ${p.unit.word}${if (p.unitStated) "" else " (assumed)"}." +
                (if (errors.isNotEmpty()) " ${errors.size} row${if (errors.size == 1) " is" else "s are"} left out, see below." else "") +
                (first?.let { " For example ${it.code} will be saved as ${it.widthMm} x ${it.depthMm} x ${it.heightMm} mm." } ?: ""), bad = errors.isNotEmpty())
            Findings(shown.map { pr -> { Finding(if (pr.error) "Left out" else "Check", if (pr.error) Tone.Bad else Tone.Warn) {
                Text((if (pr.code.isNotEmpty()) "Row ${pr.row}, ${pr.code}: " else "") + pr.why, style = MaterialTheme.typography.bodyMedium)
            } } })
            if (problems.size > shown.size) Muted("And ${problems.size - shown.size} more.")
            Actions {
                HswButton("Cancel", { rows = null; file = "" }, primary = false)
                HswButton(if (saving) "Saving" else "Save ${p.lines.size} size${plural(p.lines.size)}", {
                    val n = p.lines.size
                    ask = AdminAsk("Save $n product size${plural(n)}?", "Sizes already saved for the same item codes are replaced. \"Will it fit?\" will use these sizes straight away.", "Save") {
                        saving = true
                        scope.launch {
                            try { vm.repo.saveSizes(p.lines, file); say("Saved $n product size${plural(n)}."); rows = null; file = ""; count++ }
                            catch (e: Exception) { e.unlessCancelled(); say("Could not save: ${e.message ?: "try again"}") }
                            saving = false
                        }
                    }
                }, primary = false, enabled = p.lines.isNotEmpty() && !saving)
            }
        }
    }
    AskHost(ask) { ask = null }
}
