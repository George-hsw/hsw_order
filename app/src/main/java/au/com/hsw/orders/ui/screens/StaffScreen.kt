package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.StaffProblem
import au.com.hsw.orders.data.StaffRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.PASSCODE_LENGTH
import au.com.hsw.orders.domain.STAFF_CODE_LENGTH
import au.com.hsw.orders.domain.StaffError
import au.com.hsw.orders.domain.StaffEvent
import au.com.hsw.orders.domain.StaffMember
import au.com.hsw.orders.domain.clockTime
import au.com.hsw.orders.domain.passcodeProblem
import au.com.hsw.orders.domain.staffCodeProblem
import au.com.hsw.orders.domain.staffEventText
import au.com.hsw.orders.domain.staffNameProblem
import au.com.hsw.orders.ui.components.ActionRow
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

// A store's staff logins (docs/staff-logins.md 3.3): who can unlock the store's shared device, with a 4-digit staff ID and their own 6-digit
// passcode. For an admin (from Admin > Stores) and that store's manager (from the account sheet). The database decides who may (42501).

/** What the staff screen shows for one store. [off]: the database has no staff logins yet (migration 095 not applied). */
data class StaffAdminState(
    val storeId: String = "", val staff: List<StaffMember>? = null, val events: List<StaffEvent>? = null, val off: Boolean = false, val failed: String? = null,
    val busy: Boolean = false,
)

@HiltViewModel
class StaffAdminViewModel @Inject constructor(private val repo: StaffRepository) : ViewModel() {
    private val _state = MutableStateFlow(StaffAdminState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()

    fun load(storeId: String) {
        if (storeId.isEmpty()) return
        _state.update { if (it.storeId == storeId) it.copy(failed = null) else StaffAdminState(storeId) }
        viewModelScope.launch {
            try {
                val list = repo.list(storeId)
                _state.update { if (it.storeId == storeId) it.copy(staff = list, off = false, failed = null) else it }
            } catch (e: StaffProblem) {
                _state.update { if (it.storeId == storeId) it.copy(off = e.kind == StaffError.NotSwitchedOn, failed = e.message.takeIf { _ -> e.kind != StaffError.NotSwitchedOn }) else it }
                return@launch
            }
            // The log is an extra: if it cannot be read, the list still shows.
            val events = runCatching { repo.events(storeId) }.getOrNull()
            _state.update { if (it.storeId == storeId) it.copy(events = events) else it }
        }
    }

    /** One change, then the done message and a fresh list. True when it worked; else the database's own words are shown. */
    private suspend fun change(done: String, block: suspend () -> Unit): Boolean {
        _state.update { it.copy(busy = true) }
        return try { block(); _messages.tryEmit(done); load(_state.value.storeId); true }
        catch (e: StaffProblem) { _messages.tryEmit(e.message ?: "Could not save. Try again."); false }
        finally { _state.update { it.copy(busy = false) } }
    }

    suspend fun add(name: String, code: String, passcode: String) = change("${name.trim()} added. They unlock with staff ID $code.") { repo.add(_state.value.storeId, name, code, passcode) }
    suspend fun reset(m: StaffMember, passcode: String) = change("Passcode reset for ${m.name}.") { repo.resetPasscode(m.id, passcode) }
    suspend fun rename(m: StaffMember, name: String) = change("Renamed to ${name.trim()}.") { repo.rename(m.id, name) }
    suspend fun setActive(m: StaffMember, active: Boolean) = change(if (active) "${m.name} can unlock again." else "${m.name} can no longer unlock.") { repo.setActive(m.id, active) }
}

/** The staff logins of [stores] (one, or the stores a manager runs), in a popup. */
@Composable
fun StaffDialog(stores: List<StoreRow>, onClose: () -> Unit, onMessage: (String) -> Unit, initial: String? = null) {
    Scoped("staff-logins") {
        val vm: StaffAdminViewModel = hiltViewModel()
        val s by vm.state.collectAsState()
        var storeId by remember { mutableStateOf(initial ?: stores.firstOrNull()?.id.orEmpty()) }
        LaunchedEffect(storeId) { vm.load(storeId) }
        LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
        var resetFor by remember { mutableStateOf<StaffMember?>(null) }
        var renameFor by remember { mutableStateOf<StaffMember?>(null) }
        var ask by remember { mutableStateOf<AdminAsk?>(null) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        HswDialog("Staff logins", onClose = { if (!s.busy) onClose() }) {
            StaffBody(
                stores, storeId, { storeId = it }, s, onRetry = { vm.load(storeId) },
                onAdd = { n, c, p, done -> scope.launch { if (vm.add(n, c, p)) done() } },
                onReset = { resetFor = it }, onRename = { renameFor = it },
                onActive = { m, on ->
                    ask = if (on) AdminAsk("Turn ${m.name} back on?", "They can unlock this store’s device again with staff ID ${m.code} and their passcode.", "Turn on") { scope.launch { vm.setActive(m, true) } }
                    else AdminAsk("Turn off ${m.name}?", "They can no longer unlock this store’s device, and anyone using it as them is locked out now. Their quotes, payments and counts keep their name. You can turn them back on later.", "Turn off", danger = true) { scope.launch { vm.setActive(m, false) } }
                },
            )
        }
        AskHost(ask) { ask = null }
        resetFor?.let { m -> PasscodeDialog(m, s.busy, onClose = { resetFor = null }) { p -> scope.launch { if (vm.reset(m, p)) resetFor = null } } }
        renameFor?.let { m -> RenameDialog(m, s.busy, onClose = { renameFor = null }) { n -> scope.launch { if (vm.rename(m, n)) renameFor = null } } }
    }
}

private val DAY = DateTimeFormatter.ofPattern("d MMM", Locale.forLanguageTag("en-AU"))

/** "Today 9:12 am", or "3 Dec, 9:12 am". */
fun whenText(at: Instant, zone: ZoneId = ZoneId.systemDefault(), today: LocalDate = LocalDate.now(zone)): String {
    val d = at.atZone(zone).toLocalDate()
    return (if (d == today) "Today" else "${DAY.format(d)},") + " " + clockTime(at, zone)
}

/** The staff screen for a state: the store, its staff, adding one, and the recent log. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun StaffBody(
    stores: List<StoreRow>, storeId: String, onStore: (String) -> Unit, s: StaffAdminState, onRetry: () -> Unit,
    onAdd: (name: String, code: String, passcode: String, done: () -> Unit) -> Unit, onReset: (StaffMember) -> Unit, onRename: (StaffMember) -> Unit,
    onActive: (StaffMember, Boolean) -> Unit, zone: ZoneId = ZoneId.systemDefault(), now: Instant = Instant.now(),
) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        if (stores.size > 1) Picker("Store", stores.map { it.id to it.name }, storeId, onStore, Modifier.fillMaxWidth())
        Muted("Staff unlock ${stores.firstOrNull { it.id == storeId }?.name ?: "the store"}’s shared device with a 4-digit staff ID and their own 6-digit passcode. What they save is recorded against their name.")
        val list = s.staff
        when {
            s.off -> StateBlock("Staff logins are not switched on yet", "Once they are, you can add this store’s staff here.")
            s.failed != null -> StateBlock("The staff did not load", s.failed, error = true, onRetry = onRetry)
            list == null -> LoadingBlock(120.dp)
            else -> {
                SectionTitle("Staff", count = list.size.toString())
                if (list.isEmpty()) Muted("No staff yet. Add the first below.")
                list.forEach { m -> StaffCard(m, s.busy, zone, now, onReset, onRename, onActive) }
                AddStaff(list.map { it.code }.toSet(), s.busy, onAdd)
                s.events?.takeIf { it.isNotEmpty() }?.let { ev ->
                    SectionTitle("Recent activity")
                    HswCard {
                        ev.take(12).forEachIndexed { i, e ->
                            if (i > 0) Rule()
                            val who = e.staffId?.let { id -> list.firstOrNull { it.id == id }?.name }
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                                Column(Modifier.weight(1f)) {
                                    Text(staffEventText(e), style = MaterialTheme.typography.bodyLarge)
                                    who?.let { Muted(it) }
                                }
                                e.at?.let { Text(whenText(it, zone, now.atZone(zone).toLocalDate()), style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StaffCard(m: StaffMember, busy: Boolean, zone: ZoneId, now: Instant, onReset: (StaffMember) -> Unit, onRename: (StaffMember) -> Unit, onActive: (StaffMember, Boolean) -> Unit) {
    HswCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Text(m.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = if (m.active) HswColor.ink else HswColor.muted)
            Text("ID ${m.code}", style = MaterialTheme.typography.labelLarge.tabular(), color = HswColor.ink2)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            if (!m.active) ToneChip("Turned off", Tone.Warn)
            m.lockedUntil?.takeIf { it.isAfter(now) }?.let { ToneChip("Locked until ${clockTime(it, zone)}", Tone.Bad) }
        }
        Muted(m.lastUnlockAt?.let { "Last unlocked ${whenText(it, zone, now.atZone(zone).toLocalDate())}" } ?: "Has not unlocked yet")
        // No primary here, so the things to do are a grouped list (DESIGN-ANDROID: secondary actions), not a wrapping stack of buttons.
        Column {
            Rule()
            ActionRow("Reset passcode", { onReset(m) }, enabled = !busy)
            Rule()
            ActionRow("Rename", { onRename(m) }, enabled = !busy)
            Rule()
            ActionRow(if (m.active) "Turn off" else "Turn back on", { onActive(m, !m.active) }, enabled = !busy)
        }
    }
}

/** Adding a staff member: name, a 4-digit staff ID and a 6-digit passcode typed twice, checked here with the database's own rules first. */
@Composable
private fun AddStaff(taken: Set<String>, busy: Boolean, onAdd: (String, String, String, () -> Unit) -> Unit) {
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var passcode by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var tried by remember { mutableStateOf(false) }
    val problem = staffNameProblem(name) ?: staffCodeProblem(code) ?: (if (code in taken) "That staff ID is already used in this store" else null) ?: passcodeProblem(passcode, again)
    SectionTitle("Add a staff member")
    HswCard {
        HswField("Name", name, { name = it.take(80) })
        HswField("Staff ID (4 digits)", code, { code = it.filter(Char::isDigit).take(STAFF_CODE_LENGTH) }, keyboard = KeyboardType.NumberPassword)
        HswField("Passcode (6 digits)", passcode, { passcode = it.filter(Char::isDigit).take(PASSCODE_LENGTH) }, keyboard = KeyboardType.NumberPassword, password = true)
        HswField("Passcode again", again, { again = it.filter(Char::isDigit).take(PASSCODE_LENGTH) }, keyboard = KeyboardType.NumberPassword, password = true, imeAction = ImeAction.Done)
        Muted("Give the passcode to the staff member only. Avoid one repeated digit and runs like 123456.")
        if (tried && problem != null) Text(problem, color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        HswButton("Add staff member", {
            tried = true
            if (problem == null) onAdd(name.trim(), code, passcode) { name = ""; code = ""; passcode = ""; again = ""; tried = false }
        }, Modifier.fillMaxWidth(), enabled = !busy, icon = ICON_PLUS)
    }
}

/** A new passcode for one staff member, typed twice. Ends anything they had open and clears a lock-out. */
@Composable
private fun PasscodeDialog(m: StaffMember, busy: Boolean, onClose: () -> Unit, onSave: (String) -> Unit) {
    var passcode by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var tried by remember { mutableStateOf(false) }
    val problem = passcodeProblem(passcode, again)
    HswDialog("New passcode for ${m.name}", onClose = { if (!busy) onClose() }) {
        Muted("Staff ID ${m.code}. The old passcode stops working at once, and a lock-out is cleared.")
        HswField("New passcode (6 digits)", passcode, { passcode = it.filter(Char::isDigit).take(PASSCODE_LENGTH) }, keyboard = KeyboardType.NumberPassword, password = true)
        HswField("New passcode again", again, { again = it.filter(Char::isDigit).take(PASSCODE_LENGTH) }, keyboard = KeyboardType.NumberPassword, password = true, imeAction = ImeAction.Done)
        if (tried && problem != null) Text(problem, color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        Actions {
            HswButton("Cancel", onClose, primary = false, enabled = !busy)
            HswButton(if (busy) "Saving…" else "Reset passcode", { tried = true; if (problem == null) onSave(passcode) }, enabled = !busy)
        }
    }
}

@Composable
private fun RenameDialog(m: StaffMember, busy: Boolean, onClose: () -> Unit, onSave: (String) -> Unit) {
    var name by remember { mutableStateOf(m.name) }
    val problem = staffNameProblem(name)
    HswDialog("Rename ${m.name}", onClose = { if (!busy) onClose() }) {
        HswField("Name", name, { name = it.take(80) }, imeAction = ImeAction.Done)
        problem?.let { Text(it, color = HswColor.error, style = MaterialTheme.typography.bodyMedium) }
        Actions {
            HswButton("Cancel", onClose, primary = false, enabled = !busy)
            HswButton(if (busy) "Saving…" else "Rename", { if (problem == null) onSave(name) }, enabled = !busy && problem == null && name.trim() != m.name)
        }
    }
}
