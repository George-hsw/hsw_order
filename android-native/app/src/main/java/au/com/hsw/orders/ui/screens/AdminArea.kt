package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.rememberDone
import au.com.hsw.orders.ui.components.TabContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.AdminData
import au.com.hsw.orders.data.AdminRepository
import au.com.hsw.orders.data.AuthRepository
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.SyncRun
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.data.said
import au.com.hsw.orders.domain.ownPasswordOk
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import javax.inject.Inject

/** The Admin area's tabs (web sections.ts): Analytics, Stores and Users, each with the key the usage log records. */
enum class AdminTab(val key: String, val label: String) { Analytics("analytics", "Analytics"), Stores("stores", "Stores"), Users("users", "Users") }

data class AdminState(val data: AdminData? = null, val failed: Boolean = false, val syncRuns: List<SyncRun>? = null, val syncFailed: Boolean = false)

/**
 * Every store, everyone and who is in which, read once for the area and again after any change (the web shell's loadStores and loadPeople),
 * and the manage-user calls the Stores and Users screens make.
 */
@HiltViewModel
class AdminViewModel @Inject constructor(val repo: AdminRepository, val auth: AuthRepository, val sales: SalesRepository) : ViewModel() {
    private val _state = MutableStateFlow(AdminState())
    val state = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()

    init { load() }

    fun load() {
        viewModelScope.launch {
            try { val d = repo.load(); _state.update { it.copy(data = d, failed = false) } }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(failed = it.data == null) } }
        }
    }

    fun loadSync() {
        _state.update { it.copy(syncFailed = false) }
        viewModelScope.launch {
            try { val r = repo.syncRuns(); _state.update { it.copy(syncRuns = r) } }
            catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); _state.update { it.copy(syncFailed = true) } }
        }
    }

    fun say(m: String) { _messages.tryEmit(m) }

    /** One manage-user call: true when it worked, else its own message is shown. */
    suspend fun call(body: Map<String, Any?>): Boolean = try { repo.manageUser(body); true }
    catch (e: Exception) { e.unlessCancelled(); say(e.said("Could not save. Try again.")); false }

    /** A call, then the done message and a fresh list when it worked. */
    suspend fun run(body: Map<String, Any?>, done: String): Boolean = call(body).also { if (it) { say(done); load() } }
}

/** The Admin area: usage analytics (and the AI assistant's health and settings), the stores, and the people. Admins only; the database decides the same. */
@Composable
fun AdminArea(access: Access, onMessage: (String) -> Unit, start: String? = null, vm: AdminViewModel = hiltViewModel()) {
    var tab by rememberSaveable { mutableStateOf(AdminTab.entries.firstOrNull { it.key == start } ?: AdminTab.Analytics) } // start: from the bell or the tour
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    LaunchedEffect(tab) { Usage.track("tab_view", mapOf("tab" to tab.key)); GeorgeBridge.setPage(tab.key) }
    Column(Modifier.fillMaxSize()) {
        AreaTabs(AdminTab.entries.map { it to it.label }, tab, { tab = it }, modifier = Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm), shelf = true)
        Box(Modifier.weight(1f)) {
            TabContent(tab, AdminTab.entries) { t ->
                when (t) {
                    AdminTab.Analytics -> Scoped(t) { AnalyticsScreen(vm, onMessage) }
                    AdminTab.Stores -> Scoped(t) { StoresScreen(vm) }
                    AdminTab.Users -> Scoped(t) { UsersScreen(access, vm) }
                }
            }
        }
    }
}

// ---------- pieces the admin screens share ----------

/** A question before something that cannot be undone, waiting to be asked (the web's useConfirm). */
data class AdminAsk(val title: String, val body: String?, val label: String, val danger: Boolean = false, val onYes: () -> Unit)

@Composable
fun AskHost(ask: AdminAsk?, onDone: () -> Unit) {
    ask?.let { ConfirmDialog(it.title, it.body, it.label, it.onYes, onDone, it.danger) }
}

/** A heading inside a popup (the web's h3 in a .modalbox section). */
@Composable
fun PanelHead(title: String) = Text(title, Modifier.padding(top = HswSize.spaceSm), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)

/** Buttons in a row that wrap at phone width (the web .actions). */
@Composable
fun Actions(content: @Composable () -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) { content() }
}

/**
 * Sets a sign-in password for a person (the web PasswordDialog): generated and shown once to hand over, or one the admin chooses. `body` is
 * what manage-user needs besides the password: a new person's details, or which person to reset.
 */
@Composable
fun PasswordDialog(name: String, email: String, body: Map<String, Any?>, vm: AdminViewModel, onClose: () -> Unit, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var generate by remember { mutableStateOf(true) }
    var own by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf<String?>(null) }
    val ownOk = ownPasswordOk(own)

    fun submit() {
        if (busy || (!generate && !ownOk)) return
        busy = true
        scope.launch {
            try {
                val r = vm.repo.manageUser(body + mapOf("password" to if (generate) null else own), "Could not set the password.")
                if ((r["generated"] as? JsonPrimitive)?.booleanOrNull == true) shown = (r["password"] as? JsonPrimitive)?.content.orEmpty()
                else { vm.say("Password set for $name."); onDone(); onClose() }
            } catch (e: Exception) { e.unlessCancelled(); vm.say(e.said("Could not set the password.")) }
            busy = false
        }
    }

    HswDialog("Password for $name", onClose = { if (!busy && shown == null) onClose() }) {
        val s = shown
        if (s != null) {
            Text("Give this to the person who will sign in. It is shown only once and cannot be looked up later, only reset.", style = MaterialTheme.typography.bodyLarge)
            SelectionContainer {
                Text(s, Modifier.fillMaxWidth().background(HswColor.paper3, MaterialTheme.shapes.small).padding(HswSize.spaceSm).semantics { contentDescription = "The new password" },
                    style = MaterialTheme.typography.titleLarge)
            }
            Muted("They sign in with $email and this password.")
            Actions {
                val copiedCheck = rememberDone()
                HswButton("Copy password", {
                    val ok = copyText(context, "Password", s)
                    if (ok) copiedCheck.flash()
                    vm.say(if (ok) "Password copied." else "Could not copy. Select the password and copy it by hand.")
                }, primary = false, done = copiedCheck.shown)
                HswButton("I have saved it", { onDone(); onClose() })
            }
        } else {
            Muted("Login email: $email. Setting a new password replaces the old one straight away.")
            Segmented(listOf(true to "Generate a strong one", false to "Choose my own"), generate, { generate = it })
            if (!generate) HswField("New password (10 to 72 characters)", own, { own = it }, imeAction = ImeAction.Done, onDone = ::submit)
            if (!generate && own.isNotEmpty() && !ownOk) Text("Use 10 to 72 characters, with no spaces at the start or end.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            Actions {
                HswButton("Cancel", onClose, primary = false, enabled = !busy)
                HswButton(if (busy) "Setting…" else if (generate) "Generate and set" else "Set password", ::submit, enabled = (generate || ownOk), busy = busy)
            }
        }
    }
}
