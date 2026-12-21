package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.UploadRecord
import au.com.hsw.orders.domain.BulkFile
import au.com.hsw.orders.domain.BulkTotals
import au.com.hsw.orders.domain.Check
import au.com.hsw.orders.domain.DailyResult
import au.com.hsw.orders.domain.DetailedResult
import au.com.hsw.orders.domain.FolderContext
import au.com.hsw.orders.domain.FolderPlan
import au.com.hsw.orders.domain.Loadable
import au.com.hsw.orders.domain.Preview
import au.com.hsw.orders.domain.ReferenceExport
import au.com.hsw.orders.domain.ReportKind
import au.com.hsw.orders.domain.Status
import au.com.hsw.orders.domain.WeekRef
import au.com.hsw.orders.domain.WeekState
import au.com.hsw.orders.domain.WeeklyResult
import au.com.hsw.orders.domain.Wk
import au.com.hsw.orders.domain.blocked
import au.com.hsw.orders.domain.checkDaily
import au.com.hsw.orders.domain.checkDetailed
import au.com.hsw.orders.domain.checkWeekly
import au.com.hsw.orders.domain.crossCheck
import au.com.hsw.orders.domain.crossDetailed
import au.com.hsw.orders.domain.crossReference
import au.com.hsw.orders.domain.dailyRows
import au.com.hsw.orders.domain.detailedRows
import au.com.hsw.orders.domain.importFolder
import au.com.hsw.orders.domain.indexStores
import au.com.hsw.orders.domain.initialState
import au.com.hsw.orders.domain.kindOf
import au.com.hsw.orders.domain.loadableStores
import au.com.hsw.orders.domain.localeNum
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.parseDaily
import au.com.hsw.orders.domain.parseDetailed
import au.com.hsw.orders.domain.parseReference
import au.com.hsw.orders.domain.parseWeekly
import au.com.hsw.orders.domain.planFolder
import au.com.hsw.orders.domain.resultsCsv
import au.com.hsw.orders.domain.weekLabel
import au.com.hsw.orders.domain.weeklyRows
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.shareFile
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

// The admin's upload: the web app's src/SalesUpload.tsx and src/SalesFolder.tsx. The week's Power BI files are read here on the phone and
// checked before anything is saved; the files themselves are never stored, only the figures.

/** One parsed report. */
sealed interface Parsed {
    val week: WeekRef
    data class Weekly(val data: WeeklyResult) : Parsed { override val week get() = data.current }
    data class Detailed(val data: DetailedResult) : Parsed { override val week get() = data.week }
    data class Daily(val data: DailyResult) : Parsed { override val week get() = data.week }
}

enum class Phase { Reading, Ready, Importing, Done, Error }

data class Entry(
    val id: Int, val name: String, val kind: ReportKind?, val phase: Phase,
    val parsed: Parsed? = null, val preview: Preview? = null, val warnings: List<String> = emptyList(), val checks: List<Check> = emptyList(),
    val error: String? = null, val progress: Pair<Int, Int>? = null, val imported: Int? = null,
    val reference: ReferenceExport? = null, // a Power BI item export: used to check the Detailed report of its week, never saved
    val skipped: List<String>? = null, // stores left out of a partial load
)

private val KIND_LABEL = mapOf(ReportKind.Weekly to "Australian Weekly Sales", ReportKind.Detailed to "Detailed Sales Report", ReportKind.Daily to "Daily Sales")
private val ORDER = mapOf(ReportKind.Weekly to 0, ReportKind.Daily to 1, ReportKind.Detailed to 2)
private fun saveError(e: Exception) = e.message?.takeIf { it.isNotBlank() } ?: "Could not save. It stopped without giving a reason."

/** A file's own checks, plus a comparison with the other report of the same week when both are loaded. */
fun checksOf(e: Entry, entries: List<Entry>): List<Check> {
    val me = e.parsed ?: return e.checks
    val extra = mutableListOf<Check>()
    // The stores whose Detailed sheet agrees item by item with a Power BI export of the same week.
    fun proven(d: DetailedResult): Pair<Set<String>, List<Check>> {
        val set = HashSet<String>(); val found = mutableListOf<Check>()
        for (o in entries) { val r = o.reference; if (r != null && r.fy == d.week.fy && r.week == d.week.week) { val x = crossReference(r, d); found += x.checks; set += x.proven } }
        return set to found
    }
    if (me is Parsed.Detailed) extra += proven(me.data).second
    for (o in entries) {
        val other = if (o.id != e.id) o.parsed else null
        when {
            other == null -> Unit
            me is Parsed.Daily && other is Parsed.Weekly -> extra += crossCheck(other.data, me.data)
            me is Parsed.Weekly && other is Parsed.Daily -> extra += crossCheck(me.data, other.data)
            me is Parsed.Detailed && other is Parsed.Weekly -> extra += crossDetailed(other.data, me.data, proven(me.data).first)
            me is Parsed.Weekly && other is Parsed.Detailed -> extra += crossDetailed(me.data, other.data, proven(other.data).first)
        }
    }
    return e.checks + extra
}

/** A Detailed report where only some stores' sheets fail: the stores that pass can still be loaded. */
fun partOf(e: Entry, entries: List<Entry>): Loadable? {
    val p = e.parsed
    return if (p is Parsed.Detailed && e.phase == Phase.Ready) loadableStores(checksOf(e, entries), p.data.sheets.map { it.storeName ?: it.tab }) else null
}

/** A file in a chosen folder, read only when it is needed. */
class DocFile(override val name: String, override val lastModified: Long, private val uri: Uri, private val context: Context) : BulkFile {
    override suspend fun bytes(): ByteArray = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw Exception("Could not read $name.") }
}

enum class FolderPhase { Idle, Checking, Checked, Importing, Done }
data class FolderState(
    val files: List<DocFile> = emptyList(), val plan: FolderPlan<DocFile>? = null, val weeks: List<WeekState> = emptyList(), val phase: FolderPhase = FolderPhase.Idle,
    val refs: List<Pair<String, ReferenceExport>> = emptyList(), val reading: Boolean = false,
)

data class SalesUploadState(val entries: List<Entry> = emptyList(), val log: Async<List<UploadRecord>> = Async(), val folder: FolderState = FolderState())

@HiltViewModel
class SalesUploadViewModel @Inject constructor(private val repo: SalesRepository, @ApplicationContext private val context: Context) : ViewModel() {
    private val _state = MutableStateFlow(SalesUploadState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var next = 1
    @Volatile private var stopped = false
    var stores: List<StoreRow> = emptyList()
    var email: String = ""
    var onLoaded: () -> Unit = {}

    init { loadLog() }

    fun loadLog() {
        _state.update { it.copy(log = it.log.copy(loading = true, failed = false)) }
        viewModelScope.launch {
            val r: Async<List<UploadRecord>> = try { Async(repo.uploads(), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
            _state.update { it.copy(log = r) }
        }
    }

    private fun patch(id: Int, f: (Entry) -> Entry) = _state.update { s -> s.copy(entries = s.entries.map { if (it.id == id) f(it) else it }) }
    private fun nameOf(uri: Uri) = runCatching { context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } }.getOrNull() ?: "report.xlsx"

    /** Reads each chosen file in turn and checks it; nothing is saved. */
    fun read(uris: List<Uri>) = viewModelScope.launch {
        val ix = indexStores(stores)
        for (uri in uris) {
            val id = next++
            val name = nameOf(uri)
            val kind = kindOf(name)
            _state.update { it.copy(entries = it.entries + Entry(id, name, kind, Phase.Reading)) }
            try {
                val bytes = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } } ?: throw Exception("Could not read that file.")
                if (kind == null) {
                    // The name does not say what it is, so the file is asked: a Power BI item export says so inside.
                    val reference = withContext(Dispatchers.Default) { parseReference(bytes) }
                    patch(id) { if (reference != null) it.copy(phase = Phase.Ready, reference = reference) else it.copy(phase = Phase.Error, error = "I do not recognise this file. The name should contain Detailed Sales, Australian Weekly or Daily Sales, or it should be the Power BI item export (a sheet called Export).") }
                    continue
                }
                val done = withContext(Dispatchers.Default) {
                    when (kind) {
                        ReportKind.Weekly -> { val d = parseWeekly(bytes, name); Entry(id, name, kind, Phase.Ready, Parsed.Weekly(d), weeklyRows(d, ix).preview, d.warnings, checkWeekly(d)) }
                        ReportKind.Detailed -> { val d = parseDetailed(bytes, name); Entry(id, name, kind, Phase.Ready, Parsed.Detailed(d), detailedRows(d, ix).preview, d.warnings, checkDetailed(d)) }
                        ReportKind.Daily -> { val d = parseDaily(bytes, name); Entry(id, name, kind, Phase.Ready, Parsed.Daily(d), dailyRows(d, ix).preview, d.warnings, checkDaily(d)) }
                    }
                }
                patch(id) { done }
            } catch (e: Exception) {
                e.unlessCancelled()
                patch(id) { it.copy(phase = Phase.Error, error = e.message ?: "Could not read that file.") }
            } catch (e: OutOfMemoryError) {
                patch(id) { it.copy(phase = Phase.Error, error = "That file is too large to read on this phone.") }
            }
        }
    }

    private suspend fun run(id: Int): Boolean {
        val e = _state.value.entries.firstOrNull { it.id == id } ?: return false
        val p = e.parsed
        if (p == null || e.phase == Phase.Importing || blocked(checksOf(e, _state.value.entries))) return false
        patch(id) { it.copy(phase = Phase.Importing, progress = null) }
        return try {
            val res = when (p) {
                is Parsed.Weekly -> repo.importWeekly(p.data, stores, email)
                is Parsed.Daily -> repo.importDaily(p.data, stores, email)
                is Parsed.Detailed -> repo.importDetailed(p.data, stores, email) { done, total -> patch(id) { it.copy(progress = done to total) } }
            }
            patch(id) { it.copy(phase = Phase.Done, imported = res.rows) }
            Usage.track("upload", mapOf("report" to when (p) { is Parsed.Weekly -> "weekly"; is Parsed.Daily -> "daily"; is Parsed.Detailed -> "detailed" }, "week" to p.week.week))
            true
        } catch (x: Exception) {
            x.unlessCancelled()
            patch(id) { it.copy(phase = Phase.Error, error = saveError(x)) }
            false
        }
    }

    fun importOne(id: Int) = viewModelScope.launch {
        val e = _state.value.entries.firstOrNull { it.id == id } ?: return@launch
        if (run(id)) { _messages.tryEmit("${KIND_LABEL[e.kind]} loaded."); onLoaded(); loadLog() }
    }

    fun importPart(id: Int) = viewModelScope.launch {
        val e = _state.value.entries.firstOrNull { it.id == id } ?: return@launch
        val part = partOf(e, _state.value.entries) ?: return@launch
        val p = e.parsed as? Parsed.Detailed ?: return@launch
        val skipped = part.skip.map { it.name }.toSet()
        patch(id) { it.copy(phase = Phase.Importing, progress = null) }
        try {
            val d = p.data
            val res = repo.importDetailed(d.copy(sheets = d.sheets.filter { (it.storeName ?: it.tab) !in skipped }), stores, email) { done, total -> patch(id) { it.copy(progress = done to total) } }
            patch(id) { it.copy(phase = Phase.Done, imported = res.rows, skipped = skipped.toList()) }
            Usage.track("upload", mapOf("report" to "detailed_partial", "week" to d.week.week))
            _messages.tryEmit("Loaded ${part.load.size} stores. ${part.skip.size} left out."); onLoaded(); loadLog()
        } catch (x: Exception) { x.unlessCancelled(); patch(id) { it.copy(phase = Phase.Error, error = saveError(x)) } }
    }

    fun ready(): List<Entry> { val all = _state.value.entries; return all.filter { it.phase == Phase.Ready && it.parsed != null && !blocked(checksOf(it, all)) }.sortedBy { ORDER[it.kind] } }

    fun importAll() = viewModelScope.launch {
        var ok = 0
        for (e in ready()) if (run(e.id)) ok++
        if (ok > 0) { _messages.tryEmit(if (ok == 1) "Loaded 1 report." else "Loaded $ok reports."); onLoaded(); loadLog() }
    }

    // ----- a folder of past weeks -----

    /** Every file in the chosen folder and the folders inside it, as the web's folder picker gives them. */
    private fun listTree(tree: Uri): List<DocFile> {
        val out = mutableListOf<DocFile>()
        fun walk(docId: String) {
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            context.contentResolver.query(children, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_LAST_MODIFIED), null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0); val name = c.getString(1) ?: continue; val mime = c.getString(2); val modified = if (c.isNull(3)) 0L else c.getLong(3)
                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) walk(id) else out += DocFile(name, modified, DocumentsContract.buildDocumentUriUsingTree(tree, id), context)
                }
            }
        }
        walk(DocumentsContract.getTreeDocumentId(tree))
        return out
    }

    fun chooseFolder(tree: Uri) = viewModelScope.launch {
        _state.update { it.copy(folder = FolderState(reading = true)) }
        val files = try { withContext(Dispatchers.IO) { listTree(tree) } } catch (e: Exception) {
            e.unlessCancelled(); _state.update { it.copy(folder = FolderState()) }; _messages.tryEmit("Could not read that folder."); return@launch
        }
        val plan = planFolder(files)
        _state.update { it.copy(folder = FolderState(files, plan, if (files.isNotEmpty()) initialState(plan) else emptyList())) }
        // A file the name cannot place may still be a Power BI item export, which says so inside.
        val found = mutableListOf<Pair<String, ReferenceExport>>()
        for (u in plan.unknown) {
            val ref = try { withContext(Dispatchers.Default) { parseReference(u.file.bytes()) } } catch (e: Exception) { e.unlessCancelled(); null }
            if (ref != null) found += u.name to ref
        }
        _state.update { s -> if (s.folder.plan === plan) s.copy(folder = s.folder.copy(refs = found)) else s }
    }

    fun stop() { stopped = true }

    fun runFolder(dryRun: Boolean) = viewModelScope.launch {
        val f = _state.value.folder
        val plan = f.plan ?: return@launch
        stopped = false
        _state.update { it.copy(folder = it.folder.copy(phase = if (dryRun) FolderPhase.Checking else FolderPhase.Importing)) }
        try {
            val out = withContext(Dispatchers.Default) {
                importFolder(plan, FolderContext(stores, email, dryRun, f.refs.map { it.second }), repo, { w -> _state.update { s -> s.copy(folder = s.folder.copy(weeks = w)) } }) { stopped }
            }
            _state.update { it.copy(folder = it.folder.copy(phase = if (dryRun) FolderPhase.Checked else FolderPhase.Done)) }
            if (!dryRun) {
                val loaded = out.flatMap { listOf(it.weekly, it.daily, it.detailed) }.count { it.status == Status.Loaded }
                Usage.track("upload", mapOf("report" to "folder", "reports" to loaded))
                if (loaded > 0) { _messages.tryEmit("Saved $loaded reports and checked them against the files."); onLoaded() }
            }
        } catch (e: Exception) {
            e.unlessCancelled()
            _state.update { it.copy(folder = it.folder.copy(phase = FolderPhase.Idle)) }
            _messages.tryEmit(e.message ?: "Could not finish.")
        }
    }

    fun csv(): ByteArray = resultsCsv(_state.value.folder.weeks).toByteArray()
}

private data class UploadAsk(val title: String, val body: String, val confirm: String, val go: () -> Unit)

@Composable
fun SalesUploadScreen(email: String, stores: List<StoreRow>, onLoaded: () -> Unit, onMessage: (String) -> Unit, vm: SalesUploadViewModel) {
    vm.stores = stores; vm.email = email; vm.onLoaded = onLoaded
    val s by vm.state.collectAsState()
    var ask by remember { mutableStateOf<UploadAsk?>(null) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> if (uris.isNotEmpty()) vm.read(uris) }
    val entries = s.entries

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        SalesFolder(s.folder, vm, onMessage) { ask = it }

        VizCard {
            SectionHead("Load this week’s reports", "Choose the three Power BI files. They are read on this phone and checked first; only the figures are saved, never the files. Stores see only their own rows.")
            HswButton("Choose files", { chooser.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream")) }, Modifier.fillMaxWidth())
        }

        entries.forEach { e ->
            val checks = checksOf(e, entries)
            val part = partOf(e, entries)
            VizCard {
                SectionHead(
                    e.kind?.let { KIND_LABEL[it] } ?: if (e.reference != null) "Power BI item export" else "Unknown file",
                    e.name + (e.parsed?.let { ", ${weekLabel(it.week)}" } ?: e.reference?.let { ", FY${it.fy.toString().takeLast(2)} week ${it.week}" } ?: ""),
                )
                val p = e.parsed
                if (e.phase == Phase.Ready && p != null) HswButton("Import", {
                    if (p is Parsed.Detailed) ask = UploadAsk("Replace ${weekLabel(p.week)} items?", "The item rows already saved for that week are replaced by this file. The other weeks are not touched.", "Import") { vm.importOne(e.id) }
                    else vm.importOne(e.id)
                }, Modifier.fillMaxWidth(), enabled = !blocked(checks))
                if (e.phase == Phase.Done) ToneChip("Loaded ${localeNum(e.imported ?: 0)} rows", Tone.Ok)
                if (e.phase == Phase.Reading) Muted("Reading the file…")
                e.reference?.let { Text("Used only to check the Detailed Sales Report of the same week, store by store and item by item. ${it.stores.size} stores and ${localeNum(it.items)} items. Nothing from this file is saved.", style = MaterialTheme.typography.bodyMedium) }
                e.skipped?.takeIf { it.isNotEmpty() }?.let { Note("Left out because their sheets failed a check: ${it.joinToString(", ")}. They have no item figures for this week until a corrected report is loaded.") }
                if (part != null) Column(Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text(boldCode("${part.skip.size} of ${part.load.size + part.skip.size} stores fail a check:", " ${part.skip.joinToString(", ") { it.name }}. The other ${part.load.size} pass."), style = MaterialTheme.typography.bodyMedium)
                    HswButton("Load only the ${part.load.size} stores that pass", {
                        ask = UploadAsk(
                            "Load ${part.load.size} of ${part.load.size + part.skip.size} stores?",
                            "These stores pass every check and will be loaded for ${weekLabel(p!!.week)}. The item rows already saved for that week are replaced.\n\nLeft out, with no item figures for the week until a corrected report is loaded: ${part.skip.joinToString(", ") { it.name }}.",
                            "Load these stores",
                        ) { vm.importPart(e.id) }
                    }, Modifier.fillMaxWidth())
                }
                if (e.phase == Phase.Importing) {
                    Muted("Saving" + (e.progress?.let { (d, t) -> " ${localeNum(d)} of ${localeNum(t)} rows" } ?: "…"))
                    val frac = e.progress?.let { (d, t) -> d.toFloat() / maxOf(1, t) } ?: 0.05f
                    Box(Modifier.fillMaxWidth().height(6.dp).background(HswColor.paper3, MaterialTheme.shapes.small)) {
                        Box(Modifier.fillMaxWidth().height(6.dp).graphicsLayer { scaleX = frac; transformOrigin = TransformOrigin(0f, 0.5f) }.background(HswColor.accent, MaterialTheme.shapes.small))
                    }
                }
                if (e.phase == Phase.Error) Note(e.error ?: "", bad = true)
                e.preview?.takeIf { e.phase != Phase.Error }?.let { pv ->
                    Text("${pv.matched} of ${pv.total} ${if (e.kind == ReportKind.Weekly) "trading stores" else "stores"} matched${pv.note?.let { ", $it" } ?: ""}.", style = MaterialTheme.typography.bodyMedium)
                }
                e.preview?.takeIf { it.unmatched.isNotEmpty() }?.let { Note("Not matched to a store here, so skipped: ${it.unmatched.joinToString(", ")}.", bad = true) }
                if (e.phase != Phase.Error && e.checks.isNotEmpty()) Checks(checks, blockedLead = "Import blocked")
                e.warnings.forEach { w -> Text("• $w", style = MaterialTheme.typography.bodyMedium) }
            }
        }
        val ready = entries.filter { it.phase == Phase.Ready && it.parsed != null && !blocked(checksOf(it, entries)) }
        if (ready.size > 1) HswButton("Import all ${ready.size}", {
            if (ready.any { it.parsed is Parsed.Detailed }) ask = UploadAsk("Import everything?", "The item rows already saved for the Detailed Sales week are replaced by that file.", "Import all") { vm.importAll() }
            else vm.importAll()
        }, Modifier.fillMaxWidth())

        VizCard {
            SectionHead("Recent loads")
            val log = s.log
            when {
                log.loading -> LoadingRows()
                log.failed -> StateBlock("Could not load the recent loads", error = true, onRetry = vm::loadLog, compact = true)
                log.data.isNullOrEmpty() -> Muted("Nothing loaded yet.", Modifier.padding(vertical = HswSize.spaceLg))
                else -> VizTable(TableData(
                    listOf("Report", "Week", "Rows", "Loaded"),
                    log.data.map { u -> listOf(ReportKind.entries.firstOrNull { it.key == u.kind }?.let { KIND_LABEL[it] } ?: u.kind, weekLabel(Wk(u.fy, u.week)), localeNum(u.rowCount), transferWhen(u.uploadedAt)) },
                ))
            }
        }
    }
    ask?.let { a -> ConfirmDialog(a.title, a.body, a.confirm, onConfirm = a.go, onDismiss = { ask = null }) }
}

// ---------- a folder of past weeks ----------

private data class KindText(val title: String, val rows: String, val aLabel: String, val a: (Double) -> String, val bLabel: String, val b: (Double) -> String)
/** Money as the browser's en-AU currency format writes it: "-$5.40", with a plain hyphen. */
private fun aud(n: Double) = money2(n).replace('−', '-')
private val KIND = mapOf(
    ReportKind.Weekly to KindText("Weekly sales", "store rows", "this year", ::aud, "last year", ::aud),
    ReportKind.Daily to KindText("Daily sales", "day rows", "this year", ::aud, "last year", ::aud),
    ReportKind.Detailed to KindText("Item sales", "item rows", "net sales", ::aud, "units") { localeNum(it) },
)
private fun chipOf(s: Status) = when (s) {
    Status.Waiting -> "Waiting" to Tone.Plain; Status.Working -> "Working" to Tone.Warn; Status.Ok -> "Checked, nothing saved" to Tone.Promo; Status.Loaded -> "Saved" to Tone.Ok
    Status.Blocked -> "Not loaded" to Tone.Bad; Status.Error -> "Problem" to Tone.Bad; Status.None -> "No file" to Tone.Plain; Status.Covered -> "In the newest weekly file" to Tone.Plain
}
private fun figures(t: BulkTotals, k: ReportKind) = KIND.getValue(k).let { x -> "${localeNum(t.rows)} ${x.rows}, ${x.aLabel} ${x.a(t.a)}, ${x.bLabel} ${x.b(t.b)}" }
private val KINDS = listOf(ReportKind.Weekly, ReportKind.Daily, ReportKind.Detailed)

/**
 * Admin only. Choose a folder of past reports; it lists exactly what is in it, checks every file without saving anything, then loads the weeks
 * that pass, one at a time, and reads the saved figures back to compare them with the files. Nothing is estimated.
 */
@Composable
private fun SalesFolder(f: FolderState, vm: SalesUploadViewModel, onMessage: (String) -> Unit, onAsk: (UploadAsk) -> Unit) {
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> uri?.let(vm::chooseFolder) }
    val busy = f.phase == FolderPhase.Checking || f.phase == FolderPhase.Importing
    val plan = f.plan
    VizCard {
        SectionHead("Load a folder of past weeks", "Choose the folder. First it lists what is in it and checks every file without saving anything. Then you save, and the saved figures are read back and compared with each file.")
        HswButton(if (f.reading) "Reading the folder…" else "Choose folder", { picker.launch(null) }, Modifier.fillMaxWidth(), enabled = !busy && !f.reading)
        if (f.files.isEmpty() || plan == null) return@VizCard

        val unrecognised = plan.unknown.filter { u -> f.refs.none { it.first == u.name } }
        val cells = f.weeks.flatMap { w -> KINDS.map { k -> Triple(w, k, w.step(k)) } }
        val saved = cells.filter { it.third.status == Status.Loaded }
        val verifiedAll = saved.isNotEmpty() && saved.all { it.third.verified == true }
        val wrong = cells.filter { it.third.status == Status.Error || (it.third.status == Status.Loaded && it.third.verified == false) }
        val notLoaded = cells.filter { it.third.status == Status.Blocked }
        val checkedOk = cells.filter { it.third.status == Status.Ok }
        val first = plan.weeks.firstOrNull(); val last = plan.weeks.lastOrNull()
        val gaps = plan.weeks.filter { it.covered }
        fun yy(fy: Int) = fy.toString().takeLast(2)

        Text("What is in the folder", style = MaterialTheme.typography.titleMedium)
        Text(
            "${localeNum(f.files.size)} file${if (f.files.size == 1) "" else "s"}${if (first != null && last != null) ", covering FY${yy(first.fy)} week ${first.week} to FY${yy(last.fy)} week ${last.week}" else ""}. " +
                "${localeNum(plan.weeks.count { it.files[ReportKind.Weekly] != null })} weekly, ${localeNum(plan.weeks.count { it.files[ReportKind.Daily] != null })} daily and ${localeNum(plan.weeks.count { it.files[ReportKind.Detailed] != null })} item reports.",
            style = MaterialTheme.typography.bodyMedium,
        )
        if (gaps.isNotEmpty()) Note("No files of their own for week${if (gaps.size == 1) "" else "s"} ${gaps.joinToString(", ") { it.week.toString() }}. Their weekly figures are inside the newest weekly report, so they are still loaded; they have no item report.")
        if (f.refs.isNotEmpty()) Note("Power BI item exports used only as a check, never saved: ${f.refs.joinToString("; ") { (n, r) -> "$n (FY${yy(r.fy)} week ${r.week}, ${r.stores.size} stores)" }}. They prove which stores' item sheets are right for that week.")
        if (unrecognised.isNotEmpty()) Note("Not recognised, so left out: ${unrecognised.joinToString("; ") { "${it.name} (${it.why})" }}", bad = true)
        if (plan.weeks.any { it.ignored.isNotEmpty() }) Note("Two copies of the same report: the newer one is used and the other is left out: ${plan.weeks.flatMap { it.ignored }.joinToString(", ")}.")

        HswButton(if (f.phase == FolderPhase.Checking) "Checking…" else "Check the files", { vm.runFolder(true) }, Modifier.fillMaxWidth(), primary = false, enabled = !busy)
        HswButton("Save and verify", {
            val n = f.weeks.count { it.detailed.status == Status.Ok }
            onAsk(UploadAsk("Save these reports?", "The weekly figures for every week in the newest weekly file are replaced by it, and the item rows for the $n week${if (n == 1) "" else "s"} with an item report are replaced by their files. Other weeks are not touched. Each week is read back afterwards and compared with its file.", "Save and verify") { vm.runFolder(false) })
        }, Modifier.fillMaxWidth(), enabled = f.phase == FolderPhase.Checked && checkedOk.isNotEmpty())
        if (busy) HswButton("Stop after this report", vm::stop, Modifier.fillMaxWidth(), primary = false)
        if (f.phase == FolderPhase.Checked || f.phase == FolderPhase.Done) HswButton("Share the list (CSV)", {
            if (!shareFile(context, "folder-import-check.csv", "text/csv", vm.csv(), withView = false)) onMessage("The list could not be shared. Try again.")
        }, Modifier.fillMaxWidth(), primary = false)
        if (f.phase == FolderPhase.Idle) Muted("Press Check the files first. Nothing is saved by checking.")

        if (f.phase == FolderPhase.Checked) Note(
            "${checkedOk.size} report${if (checkedOk.size == 1) "" else "s"} passed every check${if (notLoaded.isNotEmpty()) ". ${notLoaded.size} did not pass and will be left out; the reason is under each one" else ""}. Nothing has been saved yet.",
            bad = notLoaded.isNotEmpty() || wrong.isNotEmpty(),
        )
        if (f.phase == FolderPhase.Done) {
            if (verifiedAll && wrong.isEmpty()) Note("Verified. All ${saved.size} saved reports match their files exactly: the same rows and the same totals, to the cent.")
            else Note("Check this. ${wrong.size} report${if (wrong.size == 1) " does" else "s do"} not match its file or could not be saved. They are marked below.", bad = true)
            if (notLoaded.isNotEmpty()) Note("${notLoaded.size} report${if (notLoaded.size == 1) " was" else "s were"} not loaded because a check failed. The reason is under each one. A week where only some stores fail can have its passing stores loaded from “Load this week’s reports” below, with that week’s Power BI item export.")
        }

        f.weeks.forEach { w ->
            Rule()
            Text("FY${yy(w.fy)} week ${w.week}", style = MaterialTheme.typography.titleMedium)
            KINDS.forEach { k ->
                val st = w.step(k)
                if (st.status != Status.None) Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                    val (text, tone) = chipOf(st.status)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                        Text(KIND.getValue(k).title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                        ToneChip(text, tone)
                        if (st.verified == true) ToneChip("Matches the file exactly", Tone.Ok)
                        if (st.verified == false) ToneChip("Does not match the file", Tone.Bad)
                    }
                    st.file?.let { Muted(it) }
                    st.source?.let { src ->
                        FactLine("In the file", figures(src, k))
                        st.saved?.let { FactLine("Saved", figures(it, k)) }
                    }
                    st.why?.forEach { Note(it, bad = true) }
                    st.notes?.forEach { Muted(it) }
                }
            }
        }
    }
}

@Composable
private fun FactLine(label: String, value: String) {
    Column { Text(label, color = HswColor.muted, style = MaterialTheme.typography.bodySmall); Text(value, style = MaterialTheme.typography.bodyMedium) }
}
