package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.ICON_PLUS
import androidx.compose.foundation.clickable
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import au.com.hsw.orders.data.AdminStore
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.StaffLogins
import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.Member
import au.com.hsw.orders.data.said
import au.com.hsw.orders.domain.MAX_STORES
import au.com.hsw.orders.domain.PERMISSION
import au.com.hsw.orders.domain.ROLE_LABEL
import au.com.hsw.orders.domain.StoreForm
import au.com.hsw.orders.domain.SyncState
import au.com.hsw.orders.domain.change
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.storeFormProblem
import au.com.hsw.orders.domain.storePeople
import au.com.hsw.orders.domain.syncProblems
import au.com.hsw.orders.domain.syncState
import au.com.hsw.orders.domain.syncTime
import au.com.hsw.orders.domain.weekLabel
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.launch

/** The newest week's sales across the trading stores, for the Stores tiles. */
private data class Chain(val label: String, val ty: Double, val ly: Double, val stores: Int)

/** Admin only (web Stores.tsx). Pick a store to see and change who is in it; the last NAV sync for each store shows beside it. */
@Composable
fun StoresScreen(vm: AdminViewModel) {
    val s by vm.state.collectAsState()
    var openId by remember { mutableStateOf<String?>(null) } // "new" for a new store
    LaunchedEffect(Unit) { vm.loadSync() }
    val chain by produceState<Chain?>(null) {
        // The tiles that need sales simply stay out when they cannot be read.
        runCatching {
            val newest = vm.sales.weeks().firstOrNull() ?: return@runCatching null
            val rows = vm.sales.league(newest).filter { it.coFran != "Closed" && it.coFran != "eShop" && it.tySales > 0 }
            Chain(weekLabel(newest), rows.sumOf { it.tySales }, rows.sumOf { it.lySales }, rows.size)
        }.getOrNull()?.let { value = it }
    }
    val d = s.data
    if (d == null) return if (s.failed) StateBlock("The stores did not load", "Check your connection and try again.", error = true, onRetry = vm::load) else LoadingBlock()
    val active = d.stores.filter { it.active }
    val inStore = { id: String -> d.members.filter { it.storeId == id } }
    val managersOf = { id: String -> inStore(id).filter { it.role == "manager" }.mapNotNull { m -> d.people.firstOrNull { it.userId == m.userId } }.filter { it.active } }
    val runs = s.syncRuns
    val open = openId?.let { id -> d.stores.firstOrNull { it.id == id } }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Using ${active.size} of $MAX_STORES active stores.", detail = "Open a store to see who is in it and edit its details. Add and manage people under Users. The last NAV sync shows for each store.")
                HswButton("Add store", { openId = "new" }, Modifier.fillMaxWidth(), enabled = active.size < MAX_STORES, icon = ICON_PLUS)
            }
        }
        item(key = "kpis") {
            Kpis {
                StatTile("Active stores", active.size.toString(), "of $MAX_STORES allowed", Modifier.weight(1f))
                StatTile("NAV sync needs a look", runs?.let { syncProblems(active.map { it.id }, it).toString() } ?: "…", "failed, late or never synced", Modifier.weight(1f))
                StatTile("Without a manager", active.count { managersOf(it.id).isEmpty() }.toString(), "active stores", Modifier.weight(1f))
                chain?.let { c -> StatTile("Sales, ${c.label}", money2(c.ty), "${c.stores} stores trading", Modifier.weight(1f)) { Delta(change(c.ty, c.ly)) } }
            }
        }
        animatedItems(d.stores, key = { it.id }) { st ->
            val mgrs = managersOf(st.id)
            OrderCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text(st.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = if (st.active) HswColor.ink else HswColor.muted)
                    Text(st.code, style = MaterialTheme.typography.labelLarge.tabular(), color = HswColor.muted)
                }
                if (!st.active) Muted("(inactive)")
                if (mgrs.isEmpty()) ToneChip("No manager yet", Tone.Warn) else mgrs.forEach { m -> Text("${m.fullName}  ·  ${m.email}", style = MaterialTheme.typography.bodyMedium) }
                FactRow("People", inStore(st.id).size.toString())
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text("ABN", Modifier.weight(1f), color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
                    if (st.abn.isNotEmpty()) Text(st.abn, style = MaterialTheme.typography.bodyMedium.tabular()) else ToneChip("Not set", Tone.Warn)
                }
                SyncCell(st.id, runs, s.syncFailed)
                HswButton("Open", { openId = st.id }, Modifier.fillMaxWidth(), primary = false)
            }
        }
    }

    if (openId == "new" || open != null) StorePanel(open, d.stores, d.people, d.members, vm) { openId = null }
}

@Composable
private fun SyncCell(id: String, runs: List<au.com.hsw.orders.domain.SyncRun>?, failed: Boolean) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
        Text("Last sync", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        when {
            failed -> Muted("Unknown")
            runs == null -> Muted("…")
            else -> {
                val r = runs.firstOrNull { it.storeId == id }
                val time = r?.let { syncTime(it.finishedAt) }.orEmpty()
                when (syncState(r)) {
                    SyncState.Never -> ToneChip("Never synced", Tone.Warn)
                    SyncState.Failed -> { ToneChip("Failed", Tone.Bad); Text(time, style = MaterialTheme.typography.bodySmall); r?.message?.let { Text(it, style = MaterialTheme.typography.bodySmall) } }
                    SyncState.Late -> { ToneChip("Out of date", Tone.Warn); Text(time, style = MaterialTheme.typography.bodySmall) }
                    SyncState.Synced -> { ToneChip("Synced", Tone.Ok); Text(time, style = MaterialTheme.typography.bodySmall) }
                }
            }
        }
    }
}

/** One store, in a popup (web StorePanel.tsx): who is in it and with what permission, and the store's details. */
@Composable
private fun StorePanel(store: AdminStore?, stores: List<AdminStore>, people: List<AppUser>, members: List<Member>, vm: AdminViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var current by remember { mutableStateOf(store) } // becomes the saved row once a new store is saved
    var draft by remember { mutableStateOf(store?.form() ?: StoreForm()) }
    var busy by remember { mutableStateOf(false) }
    var newEmail by remember { mutableStateOf("") }
    var newName by remember { mutableStateOf("") }
    var newRole by remember { mutableStateOf("staff") }
    var creating by remember { mutableStateOf<Triple<String, String, String>?>(null) } // email, name, role: goes to the password dialog
    var resetFor by remember { mutableStateOf<AppUser?>(null) }
    var staffLogins by remember { mutableStateOf(false) }
    val staffOn by StaffLogins.available.collectAsState() // shown only once the server has staff logins
    var details by remember { mutableStateOf(store == null) }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    val cur = current

    val here = if (cur != null) members.filter { it.storeId == cur.id } else emptyList()
    val rows = if (cur != null) storePeople(members, cur.id, people, { it.userId }, { it.fullName }) else emptyList()
    val storesOf = { userId: String -> members.count { it.userId == userId } }
    val clean = newEmail.trim().lowercase()
    val known = people.firstOrNull { it.email.lowercase() == clean }
    val alreadyHere = known != null && here.any { it.userId == known.userId }
    val joinable = people.filter { p -> here.none { it.userId == p.userId } }
    val suggestions = if (clean.isEmpty() || known != null) emptyList() else joinable.filter { it.email.lowercase().contains(clean) || it.fullName.lowercase().contains(clean) }.take(5)
    val activeCount = stores.count { it.active }

    fun go(block: suspend () -> Unit) { busy = true; scope.launch { try { block() } finally { busy = false } } }

    fun addPerson() {
        val c = cur ?: return
        if (alreadyHere || clean.isEmpty() || busy) return
        if (known != null) go { // already has a login: give them this store, no new password
            if (vm.call(mapOf("action" to "add", "store_id" to c.id, "email" to clean, "role" to newRole))) { vm.say("${known.fullName} added to ${c.name}."); newEmail = ""; newName = ""; vm.load() }
        } else if (newName.trim().isNotEmpty()) creating = Triple(clean, newName.trim(), newRole) // a new person: the password dialog creates them
    }

    fun saveStore() {
        storeFormProblem(draft)?.let { return vm.say(it) }
        go {
            try {
                val saved = vm.repo.saveStore(cur?.id, draft, cur?.ownerEmail)
                vm.say("${draft.name} saved.")
                current = saved; draft = saved.form(); vm.load()
            } catch (e: Exception) { e.unlessCancelled(); vm.say(e.said("Could not save. Try again.")) }
        }
    }

    HswDialog(cur?.name ?: "New store", onClose = { if (!busy) onClose() }) {
        if (cur != null) {
            PanelHead("People")
            if (rows.isEmpty()) Muted("No one yet. Add a manager first, so the store has someone to receive payment notices.")
            rows.forEach { (m, p) ->
                OrderCard {
                    Text(p.fullName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = if (p.active) HswColor.ink else HswColor.muted)
                    Muted(p.email)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                        if (!p.active) ToneChip("Cannot sign in", Tone.Warn)
                        if (storesOf(p.userId) > 1) ToneChip("${storesOf(p.userId)} stores")
                    }
                    Picker("Permission for ${p.fullName}", listOf("manager" to ROLE_LABEL.getValue("manager"), "staff" to ROLE_LABEL.getValue("staff")), m.role, { r ->
                        if (r != m.role) go { if (vm.call(mapOf("action" to "set_role", "user_id" to m.userId, "store_id" to m.storeId, "role" to r))) { vm.say("Permission changed."); vm.load() } }
                    })
                    Actions {
                        HswButton("Reset password", { resetFor = p }, primary = false)
                        HswButton(if (p.active) "Turn off" else "Turn on", {
                            val next = !p.active
                            val act = { go { if (vm.call(mapOf("action" to "update", "user_id" to p.userId, "active" to next))) { vm.say(if (next) "${p.fullName} can sign in again." else "${p.fullName} can no longer sign in."); vm.load() } } }
                            if (!next) ask = AdminAsk("Turn off ${p.fullName}?", "They won’t be able to sign in to any store. The quotes, invoices and orders they made stay, and you can turn them back on later.", "Turn off") { act() } else act()
                        }, primary = false)
                        HswButton("Remove from store", {
                            ask = AdminAsk("Remove ${p.fullName} from ${cur.name}?", "They keep their login and any other stores. They just lose access to this one.", "Remove from store") {
                                go { if (vm.call(mapOf("action" to "remove", "user_id" to m.userId, "store_id" to m.storeId))) { vm.say("${p.fullName} removed from ${cur.name}."); vm.load() } }
                            }
                        }, primary = false)
                        HswButton("Delete user", {
                            val n = storesOf(p.userId)
                            ask = AdminAsk("Delete ${p.fullName}?", "Their login is removed${if (n > 1) " and they leave all $n stores" else ""}. The quotes, invoices and orders they made stay. This cannot be undone.", "Delete user", danger = true) {
                                go { if (vm.call(mapOf("action" to "delete", "user_id" to p.userId))) { vm.say("${p.fullName} deleted."); vm.load() } }
                            }
                        }, danger = true)
                    }
                }
            }

            Text("Add a person", style = MaterialTheme.typography.titleSmall)
            HswField("Email (their login)", newEmail, { newEmail = it }, keyboard = KeyboardType.Email)
            if (suggestions.isNotEmpty()) Column(Modifier.fillMaxWidth()) {
                suggestions.forEachIndexed { i, p ->
                    if (i > 0) Rule()
                    Column(Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.Button) { newEmail = p.email }) { Text(p.email, style = MaterialTheme.typography.bodyMedium); Muted(p.fullName) }
                }
            }
            if (known != null) FactRow("Name", known.fullName) else HswField("Name", newName, { newName = it })
            Picker("Permission", listOf("staff" to PERMISSION.getValue("staff"), "manager" to PERMISSION.getValue("manager")), newRole, { newRole = it })
            if (alreadyHere) Text("${known?.fullName} is already in this store.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            if (known != null && !alreadyHere) Muted("${known.fullName} already has a login. They get this store as well, with no new password.")
            HswButton(if (known != null) "Add to this store" else "Next: set a password", ::addPerson,
                enabled = !busy && !alreadyHere && clean.isNotEmpty() && (known != null || newName.trim().isNotEmpty()))
        }

        if (cur != null && staffOn) {
            PanelHead("Staff logins")
            Muted("Staff IDs and passcodes for this store’s shared device: add staff, reset a passcode, turn someone off.")
            HswButton("Manage staff logins", { staffLogins = true }, primary = false)
        }

        Disclosure("Store details", details, { details = !details }, aside = false)
        if (details) {
            HswField("Store name", draft.name, { draft = draft.copy(name = it) })
            HswField("Store code, 2 to 6 letters or digits", draft.code, { draft = draft.copy(code = it.take(6)) })
            HswField("Store email", draft.email, { draft = draft.copy(email = it) }, keyboard = KeyboardType.Email)
            HswField("Phone", draft.phone, { draft = draft.copy(phone = it) }, keyboard = KeyboardType.Phone)
            HswField("Address line", draft.address, { draft = draft.copy(address = it) })
            HswField("Suburb STATE Postcode", draft.suburb, { draft = draft.copy(suburb = it) })
            HswField("Legal entity name", draft.legalName, { draft = draft.copy(legalName = it) })
            HswField("ABN", draft.abn, { draft = draft.copy(abn = it) })
            HswField("Bank account name", draft.bankName, { draft = draft.copy(bankName = it) })
            HswField("BSB", draft.bsb, { draft = draft.copy(bsb = it) })
            HswField("Account number", draft.account, { draft = draft.copy(account = it) })
            TickRow("Active", draft.active) { draft = draft.copy(active = it) }
            if (cur == null && activeCount >= MAX_STORES) Text("Limit reached: only $MAX_STORES active stores are allowed.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            Actions {
                if (cur != null) HswButton("Delete store", {
                    ask = AdminAsk("Delete ${cur.name}?", "The store and its list of people are removed. This cannot be undone. A store that has quotes, invoices or orders can’t be deleted: turn it off instead by unticking Active.", "Delete store", danger = true) {
                        go {
                            try { vm.repo.deleteStore(cur.id, cur.name); vm.say("${cur.name} deleted."); vm.load(); onClose() }
                            catch (e: Exception) { e.unlessCancelled(); vm.say(e.said("Could not delete. Try again.")) }
                        }
                    }
                }, danger = true)
                HswButton(if (busy) "Saving…" else "Save store", ::saveStore, enabled = !busy)
            }
        }
    }
    AskHost(ask) { ask = null }
    creating?.let { (email, name, role) ->
        val c = cur
        if (c != null) PasswordDialog(name, email, mapOf("action" to "add", "store_id" to c.id, "email" to email, "full_name" to name, "role" to role), vm,
            onClose = { creating = null }, onDone = { newEmail = ""; newName = ""; vm.load() })
    }
    if (staffLogins && cur != null) StaffDialog(listOf(StoreRow(cur.id, cur.name, cur.code, cur.active)), onClose = { staffLogins = false }, onMessage = vm::say, initial = cur.id)
    resetFor?.let { p -> PasswordDialog(p.fullName, p.email, mapOf("action" to "reset_password", "user_id" to p.userId), vm, onClose = { resetFor = null }, onDone = vm::load) }
}
