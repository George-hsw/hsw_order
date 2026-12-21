package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.Reveal
import au.com.hsw.orders.ui.components.BackLink
import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CHECK
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.ui.text.style.TextOverflow
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.plain
import au.com.hsw.orders.domain.ClosureParse
import au.com.hsw.orders.domain.Check
import au.com.hsw.orders.domain.FIRST_ROW
import au.com.hsw.orders.domain.HandLine
import au.com.hsw.orders.domain.SheetRow
import au.com.hsw.orders.domain.addHandLine
import au.com.hsw.orders.domain.blocked
import au.com.hsw.orders.domain.checkClosure
import au.com.hsw.orders.domain.decodeUtf8
import au.com.hsw.orders.domain.localeCompare
import au.com.hsw.orders.domain.parseClosure
import au.com.hsw.orders.domain.parseCsv
import au.com.hsw.orders.domain.readWorkbook
import au.com.hsw.orders.domain.rowsFromLines
import au.com.hsw.orders.domain.units
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** A sheet (or the list chosen by hand) once it has been read and checked. */
data class SheetRead(val file: String, val rows: List<SheetRow?>, val notes: List<String>, val parsed: ClosureParse, val checks: List<Check>, val firstRow: Int)

data class UploadState(
    val kind: String = "push", // "push" or "closure"
    val mode: String = "sheet", // "sheet" or "hand"
    val handLines: List<HandLine> = emptyList(), // items chosen by hand, in the order they were added
    val storeId: String = "",
    val name: String = "",
    val reading: Boolean = false,
    val read: SheetRead? = null,
    val error: String = "",
    val saving: Int? = null, // lines saved so far while saving
)

/** Thrown when a file cannot be read as a sheet; its message is for the person. */
private class SheetError(message: String) : Exception(message)

/** Excel or CSV bytes to rows (the web's rowsOf). An Excel file uses the first sheet that has a header row we can read, else the first visible one. */
private fun rowsOf(file: String, bytes: ByteArray): Pair<List<SheetRow?>, List<String>> {
    if (Regex("\\.csv$", RegexOption.IGNORE_CASE).containsMatchIn(file)) {
        val (text, suspect) = decodeUtf8(bytes)
        return parseCsv(text) to if (suspect) listOf("Some characters in the file could not be read. If it came from Excel, save it as CSV UTF-8, or upload the .xlsx instead.") else emptyList()
    }
    val visible = try { readWorkbook(bytes) } catch (e: IllegalArgumentException) { throw SheetError(e.message ?: "That file could not be read.") }.filter { !it.hidden }
    val sheet = visible.firstOrNull { parseClosure(it.rows).headerRow >= 0 } ?: visible.firstOrNull() ?: throw SheetError("That workbook has no sheets to read.")
    return sheet.rows to emptyList()
}

@HiltViewModel
class ClosureUploadViewModel @Inject constructor(private val repo: ClosuresRepository) : ViewModel() {
    private val _state = MutableStateFlow(UploadState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()
    private var stores: List<StoreRow> = emptyList()
    private var handJob: Job? = null

    fun start(all: List<StoreRow>) { stores = all }
    private fun store() = stores.firstOrNull { it.id == _state.value.storeId }

    /** Reads, then checks the item numbers against the item list and, for a chosen store, its stock. */
    private suspend fun check(file: String, rows: List<SheetRow?>, notes: List<String>, forStore: String, firstRow: Int = 1) {
        val parsed = withContext(Dispatchers.Default) { parseClosure(rows, firstRow) }
        val codes = parsed.lines.map { it.code }
        val (known, stock) = kotlinx.coroutines.coroutineScope {
            val k = async { repo.knownCodes(codes) }
            val s = async { if (forStore.isNotEmpty()) repo.opsStock(forStore, codes) else emptyMap() }
            k.await() to s.await()
        }
        val checks = checkClosure(parsed, known, stock).toMutableList()
        notes.forEach { checks.add(0, Check("File reads cleanly", false, it, false)) }
        _state.update { it.copy(read = SheetRead(file, rows, notes, parsed, checks, firstRow)) }
    }

    fun pick(file: String, bytes: ByteArray?) {
        _state.update { it.copy(error = "", read = null, reading = true) }
        viewModelScope.launch {
            try {
                if (bytes == null) throw SheetError("That file could not be read.")
                val (rows, notes) = withContext(Dispatchers.Default) { rowsOf(file, bytes) }
                check(file, rows, notes, _state.value.storeId)
            } catch (e: Exception) {
                e.unlessCancelled()
                _state.update { it.copy(error = if (e is SheetError) e.message.orEmpty() else e.plain("That file could not be read.")) }
            } finally { _state.update { it.copy(reading = false) } }
        }
    }

    fun setKind(kind: String) {
        val before = _state.value
        _state.update { if (kind == "push") it.copy(kind = kind, storeId = "", read = null) else it.copy(kind = kind, read = null) }
        if (before.storeId != _state.value.storeId) handChanged() // the list chosen by hand is checked again when the store changes
    }

    fun setMode(mode: String) {
        val changed = _state.value.mode != mode
        _state.update { it.copy(mode = mode, read = null) }
        if (changed) handChanged()
    }

    fun setName(n: String) = _state.update { it.copy(name = n.take(100)) }

    fun changeStore(id: String) {
        val st = _state.value
        val s = stores.firstOrNull { it.id == id }
        _state.update { if (s != null && it.name.isBlank()) it.copy(storeId = id, name = if (it.kind == "push") "Push from ${s.name}" else "${s.name} closing") else it.copy(storeId = id) }
        val read = st.read
        // The sheet's quantities are compared with the chosen store's stock.
        if (read != null && st.mode == "sheet") viewModelScope.launch { runCatching { check(read.file, read.rows, read.notes, id, read.firstRow) } }
        if (st.storeId != id) handChanged()
    }

    fun addHand(code: String, description: String, qty: Int) { _state.update { it.copy(handLines = addHandLine(it.handLines, HandLine(code, description, qty))) }; handChanged() }

    /** A quantity typed for a chosen item: kept when it is a whole number of 1 or more that differs. Otherwise the box goes back (returns false). */
    fun setHandQty(code: String, q: Int): Boolean {
        val l = _state.value.handLines.firstOrNull { it.code == code } ?: return false
        if (q < 1 || q == l.qty) return false
        _state.update { it.copy(handLines = it.handLines.map { x -> if (x.code == code) x.copy(qty = q) else x }) }
        handChanged()
        return true
    }

    fun removeHand(code: String) { _state.update { it.copy(handLines = it.handLines.filter { x -> x.code != code }) }; handChanged() }

    /** The list chosen by hand is checked as it changes, so what you see is always what would be saved. */
    private fun handChanged() {
        val st = _state.value
        if (st.mode != "hand") return
        handJob?.cancel()
        if (st.handLines.isEmpty()) { _state.update { it.copy(read = null) }; return }
        _state.update { it.copy(error = "") }
        handJob = viewModelScope.launch {
            try { check("chosen by hand", rowsFromLines(st.handLines), emptyList(), st.storeId, FIRST_ROW) }
            catch (e: Exception) { e.unlessCancelled(); _state.update { it.copy(error = e.plain("Could not check the list.")) } }
        }
    }

    fun save(onDone: (String) -> Unit) {
        val st = _state.value
        val read = st.read ?: return
        val store = store()
        if ((st.kind == "closure" && store == null) || blocked(read.checks)) return
        _state.update { it.copy(saving = 0) }
        viewModelScope.launch {
            try {
                val fallback = if (st.kind == "push") "Push to stores" else "${store?.name ?: "Store"} closing"
                val c = repo.create(store?.id, st.name.trim().ifEmpty { fallback }, read.file, st.kind)
                try { repo.addLines(c.id, read.parsed.lines) { n -> _state.update { it.copy(saving = n) } } }
                catch (e: Exception) { runCatching { repo.deleteClosure(c.id) }; throw e }
                _messages.emit("Saved ${units(read.parsed.lines.size.toDouble())} items. Now choose the stores.")
                onDone(c.id)
            } catch (e: Exception) {
                e.unlessCancelled()
                _state.update { it.copy(saving = null) }
                _messages.emit(e.plain("Could not save it. Try again."))
            }
        }
    }
}

/** Start a closure or a push: choose the store, upload a sheet or choose the items, check them, and save as a draft to plan from (the web ClosureUpload). */
@Composable
fun ClosureUploadScreen(stores: List<StoreRow>, onMessage: (String) -> Unit, onCancel: () -> Unit, onDone: (String) -> Unit, vm: ClosureUploadViewModel) {
    val s by vm.state.collectAsState()
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.start(stores) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val chooser = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            val name = runCatching { context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } }.getOrNull() ?: "sheet.xlsx"
            vm.pick(name, runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull())
        }
    }
    ClosureUploadBody(stores, s, vm, onMessage, onCancel, onDone, onChoose = {
        chooser.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv", "text/comma-separated-values", "application/csv", "text/plain", "application/vnd.ms-excel"))
    })
}

/** A new send for a state: the kind, the store, the list or sheet, and its checks. Drawn in screenshot tests. */
@Composable
internal fun ClosureUploadBody(stores: List<StoreRow>, s: UploadState, vm: ClosureUploadViewModel, onMessage: (String) -> Unit, onCancel: () -> Unit, onDone: (String) -> Unit, onChoose: () -> Unit) {
    val store = stores.firstOrNull { it.id == s.storeId }
    val push = s.kind == "push"
    val needsStore = s.kind == "closure" && store == null // a closure needs its closing store; a push may have no sending store
    val busy = s.saving != null
    val read = s.read
    val stop = read != null && blocked(read.checks)

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        OrderCard {
            SectionHead(
                if (push) "Send items to stores" else "Start a store closing",
                if (push) "Make a list of the items stores should buy: upload a sheet, or search and add them. Next you choose all stores or only some, and the quantity each is asked for. A sheet is read and checked on this phone, and only the item numbers and quantities are saved, never the file."
                else "Choose the store that is closing and upload its stock sheet, or type the items. A sheet is read and checked on this phone, and only the item numbers and quantities are saved, never the file.",
            )
            AreaTabs(listOf("push" to "Send items to stores", "closure" to "Store closing"), s.kind, vm::setKind) // two lines when narrow, so the label is never cut short
            if (!push) {
                val sorted = stores.sortedWith(compareBy<StoreRow> { it.active }.thenComparator { a, b -> localeCompare(a.name, b.name) })
                Picker("Closing store", sorted.map { it.id to it.name + if (it.active) "" else " (closed)" }, s.storeId, vm::changeStore, placeholder = "Choose a store")
            }
            HswField("Name (shown in the list)", s.name, vm::setName, placeholder = if (push) "Spring range push" else "Parramatta closing")
            Segmented(listOf("sheet" to "Upload a sheet", "hand" to "Add by hand"), s.mode, vm::setMode)
            if (s.mode == "hand") {
                Muted("Search for an item, choose it, give a quantity and add it. The list below is what will be saved.")
                ItemPicker(disabled = busy, onMessage = onMessage) { item, qty -> vm.addHand(item.code, item.description, qty); true }
                s.handLines.forEach { l ->
                    Rule()
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Column(Modifier.weight(1f)) {
                            Text(l.description, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(l.code, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                        }
                        CommitQtyBox(l.qty, "Quantity of ${l.code}", enabled = !busy) { q -> vm.setHandQty(l.code, q) }
                        HswIconButton(ICON_CLOSE, "Remove ${l.code}", { vm.removeHand(l.code) }, enabled = !busy)
                    }
                }
            } else {
                Column(
                    Modifier.fillMaxWidth().background(HswColor.paper3, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
                    verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(if (s.reading) "Reading…" else "Choose the stock sheet", style = MaterialTheme.typography.bodyLarge)
                    HswButton("Choose a file", onChoose, primary = false, enabled = !s.reading && !busy)
                    Muted("An Excel (.xlsx) or CSV file with an item number column and a quantity column.")
                }
            }
            if (s.error.isNotEmpty()) Note(s.error, bad = true)
        }

        if (read != null) {
            val preview = read.parsed.lines.take(8)
            OrderCard {
                SectionHead(read.file, "${units(read.parsed.lines.size.toDouble())} items, ${units(read.parsed.lines.sumOf { it.qty }.toDouble())} units")
                Checks(read.checks)
                preview.forEach { l ->
                    Rule()
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                        Column(Modifier.weight(1f)) {
                            Text(l.description.ifEmpty { "–" }, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(l.code, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                        }
                        Text(l.qty.toString(), style = MaterialTheme.typography.titleMedium.tabular())
                    }
                }
                if (read.parsed.lines.size > preview.size) Muted("The first ${preview.size} are shown.")
                s.saving?.let { done ->
                    val total = read.parsed.lines.size
                    Box(Modifier.fillMaxWidth().height(6.dp).background(HswColor.paper3, MaterialTheme.shapes.small)) {
                        Box(Modifier.fillMaxWidth(if (total > 0) done.toFloat() / total else 0f).height(6.dp).background(HswColor.accent, MaterialTheme.shapes.small))
                    }
                }
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Cancel", onCancel, primary = false, enabled = !busy)
                    HswButton(if (busy) "Saving…" else "Next: choose stores", { vm.save(onDone) }, enabled = !stop && !needsStore, busy = busy)
                }
                if (needsStore && !stop) Muted("Choose the closing store above to continue.")
            }
        } else {
            BackLink("Back", onCancel)
        }
    }
}

/** The pre-upload checks, in the same wording and layout as the sales upload. */
@Composable
internal fun Checks(checks: List<Check>, blockedLead: String = "Blocked") {
    val bad = checks.filter { !it.ok }
    val stop = bad.filter { it.blocking }
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        Note(
            (if (stop.isNotEmpty()) "$blockedLead: ${stop.size} check${if (stop.size == 1) "" else "s"} failed. Nothing has been saved." else "${checks.size - bad.size} of ${checks.size} checks passed.") +
                if (stop.isEmpty() && bad.isNotEmpty()) " ${bad.size} to read below." else "",
            bad = stop.isNotEmpty(),
        )
        bad.forEach { c -> Text(boldCode("${c.label}.", " ${c.detail}"), style = MaterialTheme.typography.bodyMedium) }
        Disclosure("See every check", open, { open = !open })
        Reveal(open) {
            checks.forEach { c ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    LineIcon(if (c.ok) ICON_CHECK else ICON_CLOSE, if (c.ok) HswColor.success else HswColor.error, size = 20.dp, description = if (c.ok) "Passed" else "Failed")
                    Text(c.label, color = if (c.ok) HswColor.success else HswColor.error, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}
