package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.ICON_PLUS
import androidx.compose.foundation.background
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.ADMIN_EMAIL
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.AdminStore
import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.Enrolment
import au.com.hsw.orders.data.Member
import au.com.hsw.orders.data.MfaInfo
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.MFA_MODE_LABEL
import au.com.hsw.orders.domain.ROLE_LABEL
import au.com.hsw.orders.domain.UserFilter
import au.com.hsw.orders.domain.UserLevel
import au.com.hsw.orders.domain.addUserBody
import au.com.hsw.orders.domain.addedText
import au.com.hsw.orders.domain.canChangePerson
import au.com.hsw.orders.domain.checkAddUser
import au.com.hsw.orders.domain.filterCount
import au.com.hsw.orders.domain.levelChange
import au.com.hsw.orders.domain.levelHelp
import au.com.hsw.orders.domain.levelOf
import au.com.hsw.orders.domain.noStoreText
import au.com.hsw.orders.domain.userList
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.launch

private val ROLE_OPTIONS = listOf("staff" to ROLE_LABEL.getValue("staff"), "manager" to ROLE_LABEL.getValue("manager"))

/** A person's stores, with the store rows (a membership of a store that is gone is left out). */
private fun storesOf(p: AppUser, members: List<Member>, stores: List<AdminStore>): List<Pair<Member, AdminStore>> =
    members.filter { it.userId == p.userId }.mapNotNull { m -> stores.firstOrNull { it.id == m.storeId }?.let { m to it } }

private fun levelTone(l: UserLevel) = when (l) { UserLevel.Admin -> Tone.Promo; UserLevel.Area -> Tone.Warn; UserLevel.Store -> Tone.Plain }

/** Admin only (web Users.tsx). Everyone who can sign in, what each can do, and where. Admins change everything; managers only read sales. */
@Composable
fun UsersScreen(access: Access, vm: AdminViewModel) {
    val s by vm.state.collectAsState()
    var q by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(UserFilter.All) }
    var adding by remember { mutableStateOf(false) }
    var openId by remember { mutableStateOf<String?>(null) }
    val d = s.data
    if (d == null) return if (s.failed) StateBlock("The people did not load", "Check your connection and try again.", error = true, onRetry = vm::load) else LoadingState()
    val rows = remember(d, q, filter) { userList(d.people, filter, q) }
    val open = openId?.let { id -> d.people.firstOrNull { it.userId == id && it.email.lowercase() != ADMIN_EMAIL } }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Everyone who can sign in.", detail = "Admins change everything. Managers read every store’s sales and nothing else. Store users work in their own stores.")
                HswButton("Add user", { adding = true }, Modifier.fillMaxWidth(), icon = ICON_PLUS)
            }
        }
        item(key = "twostep") { TwoStepCard(access.isOwner, vm) }
        item(key = "filters") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswField("Search people", q, { q = it }, placeholder = "Search by name or email", imeAction = ImeAction.Search)
                Segmented(UserFilter.entries.map { it to "${it.label} (${filterCount(d.people, it)})" }, filter, { filter = it })
            }
        }
        item(key = "main") {
            OrderCard {
                Text("Main admin", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Muted(ADMIN_EMAIL)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) { ToneChip("Admin", Tone.Promo); ToneChip("Active", Tone.Ok) }
                Text("All stores", style = MaterialTheme.typography.bodyMedium)
            }
        }
        animatedItems(rows, key = { it.userId }) { p -> PersonRow(p, storesOf(p, d.members, d.stores)) { openId = p.userId } }
        if (rows.isEmpty()) item(key = "none") { StateBlock("No one matches", "Try another name, or choose Everyone.", compact = true) }
    }

    if (adding) AddUserDialog(d.stores.filter { it.active }, d.people, access.isOwner, vm) { adding = false }
    if (open != null) PersonDialog(open, d.stores, d.members, access.isOwner, vm) { openId = null }
}

@Composable
private fun PersonRow(p: AppUser, mine: List<Pair<Member, AdminStore>>, onOpen: () -> Unit) {
    val level = levelOf(p)
    OrderCard {
        Text(p.fullName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = if (p.active) HswColor.ink else HswColor.muted)
        Muted(p.email)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            ToneChip(level.label, levelTone(level))
            if (p.isOperations) ToneChip("Operations")
            if (p.aiEnabled || level == UserLevel.Admin) ToneChip("George")
            if (p.active) ToneChip("Active", Tone.Ok) else ToneChip("Cannot sign in", Tone.Warn)
        }
        when {
            mine.isNotEmpty() -> mine.forEach { (m, st) -> Text("${st.name}  ·  ${ROLE_LABEL[m.role] ?: m.role}", style = MaterialTheme.typography.bodyMedium) }
            level == UserLevel.Store && !p.isOperations -> ToneChip(noStoreText(p), Tone.Warn)
            level == UserLevel.Store -> Muted(noStoreText(p))
            else -> Text(noStoreText(p), style = MaterialTheme.typography.bodyMedium)
        }
        HswButton("Open", onOpen, primary = false)
    }
}

/** The three kinds of access, the chosen one pressed, and a line saying what it means. Admin is only for the main admin to give. */
@Composable
private fun LevelPick(value: UserLevel, onPick: (UserLevel) -> Unit, canAdmin: Boolean, disabled: Boolean = false) {
    Row(Modifier.fillMaxWidth().border(1.dp, HswColor.field, MaterialTheme.shapes.small).background(HswColor.paper2, MaterialTheme.shapes.small).padding(HswSize.space3xs), horizontalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
        listOf(UserLevel.Store, UserLevel.Area, UserLevel.Admin).forEach { l ->
            val on = l == value
            val enabled = !disabled && !(l == UserLevel.Admin && !canAdmin)
            Text(
                l.label,
                Modifier.weight(1f).heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small)
                    .background(if (on) HswColor.paper3 else HswColor.paper2)
                    .border(if (on) 1.dp else 0.dp, if (on) HswColor.ink else HswColor.paper2, MaterialTheme.shapes.small)
                    .clickable(enabled = enabled, role = Role.Tab) { onPick(l) }.padding(vertical = HswSize.spaceSm),
                color = if (!enabled) HswColor.muted else if (on) HswColor.ink else HswColor.ink2, style = MaterialTheme.typography.labelLarge,
                textAlign = TextAlign.Center,
            )
        }
    }
    Muted(levelHelp(value, canAdmin))
}

@Composable
private fun AddUserDialog(stores: List<AdminStore>, people: List<AppUser>, isOwner: Boolean, vm: AdminViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var level by remember { mutableStateOf(UserLevel.Store) }
    var storeId by remember { mutableStateOf(stores.firstOrNull()?.id.orEmpty()) }
    var role by remember { mutableStateOf("staff") }
    var busy by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf<Map<String, Any?>?>(null) }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    val c = checkAddUser(email, level, people)
    val known = c.known
    val suggestions = remember(email, people) {
        val t = email.trim().lowercase()
        if (t.isEmpty() || known != null) emptyList() else people.filter { it.email.lowercase().contains(t) || it.fullName.lowercase().contains(t) }.take(5)
    }
    val canSubmit = !busy && !c.isMain && !c.same && !(level == UserLevel.Store && storeId.isEmpty()) && c.clean.isNotEmpty() && (known != null || name.trim().isNotEmpty())

    fun give(body: Map<String, Any?>, who: AppUser) {
        busy = true
        scope.launch {
            val ok = vm.call(body)
            busy = false
            if (ok) { vm.say(addedText(who.fullName, level)); vm.load(); onClose() }
        }
    }
    fun submit() {
        if (!canSubmit) return
        val body = addUserBody(level, c.clean, storeId, role)
        if (known == null) { creating = body + ("full_name" to name.trim()); return }
        if (level == UserLevel.Admin) ask = AdminAsk("Make ${known.fullName} an admin?", "They will see and change everything in every store. They keep their password.", "Make admin") { give(body, known) }
        else give(body, known)
    }

    HswDialog("Add a user", onClose = { if (!busy) onClose() }) {
        HswField("Email (their login)", email, { email = it }, keyboard = KeyboardType.Email)
        if (suggestions.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium)) {
            suggestions.forEachIndexed { i, p ->
                if (i > 0) Rule()
                Column(Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable { email = p.email }.padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs)) {
                    Text(p.email, style = MaterialTheme.typography.bodyMedium); Muted(p.fullName)
                }
            }
        }
        if (known != null) FactRow("Name", known.fullName) else HswField("Name", name, { name = it })
        LevelPick(level, { level = it }, isOwner)
        if (level == UserLevel.Store) {
            Picker("Store", stores.map { it.id to it.name }, storeId, { storeId = it })
            Picker("Permission", ROLE_OPTIONS, role, { role = it })
        }
        if (c.isMain) Text("That is the main admin address.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        if (c.same && known != null) Text("${known.fullName} is already ${if (level == UserLevel.Admin) "an admin" else "a manager"}.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        if (known != null && !c.same && !c.isMain) Muted("${known.fullName} already has a login, so no new password is needed.")
        Actions {
            HswButton("Cancel", onClose, primary = false, enabled = !busy)
            HswButton(if (known != null) "Add" else "Next: set a password", ::submit, enabled = canSubmit)
        }
    }
    AskHost(ask) { ask = null }
    creating?.let { body ->
        PasswordDialog(body["full_name"].toString(), c.clean, body, vm, onClose = { creating = null }, onDone = { vm.load(); onClose() })
    }
}

@Composable
private fun PersonDialog(p: AppUser, stores: List<AdminStore>, members: List<Member>, isOwner: Boolean, vm: AdminViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var resetting by remember { mutableStateOf(false) }
    var addStore by remember { mutableStateOf("") }
    var addRole by remember { mutableStateOf("staff") }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    val level = levelOf(p)
    val canChange = canChangePerson(isOwner, p)
    val mine = storesOf(p, members, stores)
    val free = stores.filter { s -> s.active && mine.none { it.second.id == s.id } }

    fun go(block: suspend () -> Unit) { busy = true; scope.launch { try { block() } finally { busy = false } } }
    fun run(body: Map<String, Any?>, done: String, after: () -> Unit = {}) = go { if (vm.run(body, done)) after() }

    fun pickLevel(next: UserLevel) {
        if (next == level || !canChange) return
        val change = levelChange(p, next)
        val apply = {
            go {
                // Take away what they had, then give the new access; a store user needs nothing given.
                val ok = change.dropLast(if (next == UserLevel.Store) 0 else 1).all { vm.call(it) }
                if (ok) {
                    if (next == UserLevel.Store) { vm.say("${p.fullName} is now a store user."); vm.load() }
                    else vm.run(change.last(), "${p.fullName} is now ${if (next == UserLevel.Admin) "an admin" else "a manager"}.")
                }
            }
        }
        when {
            next == UserLevel.Admin -> ask = AdminAsk("Make ${p.fullName} an admin?", "They will see and change everything in every store, including people, stores, sales and analytics.", "Make admin") { apply() }
            level == UserLevel.Admin -> ask = AdminAsk("Remove ${p.fullName} as an admin?",
                "They keep their login. They go back to ${if (next == UserLevel.Area) "reading every store’s sales" else "only the stores they belong to"}.", "Remove admin") { apply() }
            else -> apply()
        }
    }

    HswDialog(p.fullName, onClose = { if (!busy) onClose() }) {
        Muted(p.email + if (!p.active) ". Cannot sign in at the moment." else "")

        PanelHead("Access")
        LevelPick(level, ::pickLevel, isOwner, disabled = busy || !canChange)
        if (!canChange) Muted("Only the main admin can change another admin.")

        if (level != UserLevel.Admin) {
            PanelHead("Stores")
            if (level == UserLevel.Area) Muted("A manager reads every store’s sales. A store added here also lets them work in it.")
            if (mine.isEmpty()) Muted(if (level == UserLevel.Store && !p.isOperations) "Not in any store yet, so they cannot use the app until you add one." else "Not in a store of their own.")
            mine.forEach { (m, st) ->
                OrderCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(st.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        if (!st.active) ToneChip("Inactive", Tone.Warn)
                    }
                    Picker("Permission in ${st.name}", listOf("manager" to ROLE_LABEL.getValue("manager"), "staff" to ROLE_LABEL.getValue("staff")), m.role,
                        { r -> if (r != m.role) run(mapOf("action" to "set_role", "user_id" to p.userId, "store_id" to st.id, "role" to r), "Permission changed.") }, enabled = !busy && canChange)
                    HswButton("Remove from store", { run(mapOf("action" to "remove", "user_id" to p.userId, "store_id" to st.id), "${p.fullName} removed from ${st.name}.") }, primary = false, enabled = !busy && canChange)
                }
            }
            if (free.isNotEmpty() && canChange) {
                Text("Add to a store", style = MaterialTheme.typography.titleSmall)
                Picker("Store", free.map { it.id to it.name }, addStore, { addStore = it }, placeholder = "Choose a store")
                Picker("Permission", ROLE_OPTIONS, addRole, { addRole = it })
                HswButton("Add to store", {
                    if (addStore.isNotEmpty()) run(mapOf("action" to "add", "store_id" to addStore, "email" to p.email, "role" to addRole), "${p.fullName} added.") { addStore = "" }
                }, primary = false, enabled = !busy && addStore.isNotEmpty())
            }
        }

        PanelHead("Operations")
        Muted(if (p.isOperations) "Can run store transfers: upload a closing store’s stock, choose which stores take it, and send them the requests."
            else "Turn this on for the person who runs store transfers. It sits on top of their access above, and they can have it with no store of their own.")
        HswButton(if (p.isOperations) "Remove operations access" else "Give operations access", {
            val next = !p.isOperations
            val body = mapOf("action" to "set_operations", "user_id" to p.userId, "enabled" to next)
            val done = if (next) "${p.fullName} can now run store transfers." else "${p.fullName} no longer has operations access."
            if (!next) ask = AdminAsk("Remove operations access from ${p.fullName}?", "They will no longer see Transfers or be able to send stock to stores. Requests already sent stay.", "Remove access") { run(body, done) }
            else run(body, done)
        }, primary = false, enabled = !busy)

        PanelHead("George assistant")
        Muted(when {
            level == UserLevel.Admin -> "Admins always have George."
            p.aiEnabled -> "George is on: they see the star in the corner and can ask it about the stores they can already see."
            else -> "George is off. Turn it on for the people you want to try it first."
        })
        if (level != UserLevel.Admin) HswButton(if (p.aiEnabled) "Switch George off" else "Switch George on", {
            val next = !p.aiEnabled
            val body = mapOf("action" to "set_ai", "user_id" to p.userId, "enabled" to next)
            val done = if (next) "George is on for ${p.fullName}." else "George is off for ${p.fullName}."
            if (!next) ask = AdminAsk("Switch George off for ${p.fullName}?", "The star disappears for them on their next page load. Nothing they asked is deleted.", "Switch off") { run(body, done) }
            else run(body, done)
        }, primary = false, enabled = !busy)

        PanelHead("Login")
        val can = !busy && canChange
        Actions {
            HswButton("Reset password", { resetting = true }, primary = false, enabled = can)
            HswButton("Reset two-step sign-in", {
                ask = AdminAsk("Reset two-step sign-in for ${p.fullName}?",
                    "Their authenticator app is removed. If two-step sign-in is on, they set it up again at their next sign-in, and until then they only have their ordinary store access. Do this for a lost or replaced phone, once you are sure it is really them asking.",
                    "Reset it") { run(mapOf("action" to "reset_mfa", "user_id" to p.userId), "Two-step sign-in reset for ${p.fullName}.") }
            }, primary = false, enabled = can)
            HswButton(if (p.active) "Turn off" else "Turn on", {
                val next = !p.active
                val body = mapOf("action" to "update", "user_id" to p.userId, "active" to next)
                val done = if (next) "${p.fullName} can sign in again." else "${p.fullName} can no longer sign in."
                if (!next) ask = AdminAsk("Turn off ${p.fullName}?", "They won’t be able to sign in. What they made stays, and you can turn them back on later.", "Turn off") { run(body, done) }
                else run(body, done)
            }, primary = false, enabled = can)
            HswButton("Delete user", {
                ask = AdminAsk("Delete ${p.fullName}?", "Their login is removed and they leave every store. The quotes, invoices and orders they made stay. This cannot be undone.", "Delete user", danger = true) {
                    run(mapOf("action" to "delete", "user_id" to p.userId), "${p.fullName} deleted.") { onClose() }
                }
            }, danger = true, enabled = can)
        }
    }
    AskHost(ask) { ask = null }
    if (resetting) PasswordDialog(p.fullName, p.email, mapOf("action" to "reset_password", "user_id" to p.userId), vm, onClose = { resetting = false }, onDone = vm::load)
}

/**
 * Two-step sign-in for the people who see everything (web TwoStep.tsx). Anyone can set up their own authenticator here; only the main admin
 * turns the rule on or off, and only after passing the second step themselves, so they cannot lock themselves out.
 */
@Composable
private fun TwoStepCard(isOwner: Boolean, vm: AdminViewModel) {
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<MfaInfo?>(null) }
    var failed by remember { mutableStateOf(false) }
    var reload by remember { mutableStateOf(0) }
    var setting by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<AdminAsk?>(null) }
    LaunchedEffect(reload) {
        failed = false; info = null
        try { info = vm.repo.mfa() } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }

    fun change(mode: String) {
        val d = info ?: return
        if (busy) return
        val set = {
            busy = true
            scope.launch {
                val ok = vm.repo.setMfaMode(mode)
                busy = false
                if (!ok) vm.say("Not changed. To turn it on you must have set up your own authenticator and signed in with its code just now.")
                else { vm.say(if (mode == "off") "Two-step sign-in is off." else "Two-step sign-in is on."); reload++ }
            }
            Unit
        }
        if (mode != "off" && !d.rows.all { it.third }) {
            val missing = d.rows.count { !it.third }
            ask = AdminAsk("Some people have not set it up yet",
                "$missing of ${d.rows.size} have not set up their authenticator. Until they do, they lose the extra rights (admin, operations or area manager) and keep only their own store access. They are asked to set it up the next time they sign in.",
                "Turn it on anyway") { set() }
        } else set()
    }

    OrderCard {
        SectionHead("Two-step sign-in", "A six-digit code from an authenticator app, on top of the password, for admins, operations and area managers. Nothing changes for anyone until it is turned on.")
        val d = info
        when {
            failed -> Note("Could not load this. Has migration 073 been applied?", bad = true)
            d == null -> LoadingState()
            else -> {
                Text("Right now: ${MFA_MODE_LABEL[d.mode] ?: d.mode}. Your own authenticator: ${if (d.mine) "set up" else "not set up"}.", style = MaterialTheme.typography.bodyLarge)
                if (!d.mine && !setting) HswButton("Set up my authenticator", { setting = true }, primary = false)
                if (setting) EnrolStep(vm) { setting = false; reload++ }
                d.rows.forEach { (email, role, enrolled) ->
                    Rule()
                    Text(email, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Muted("$role  ·  ${if (enrolled) "Set up" else "Not yet"}")
                }
                if (isOwner) Actions {
                    if (d.mode == "off") HswButton("Turn on", { change("on") }, enabled = !busy && d.mine && d.aal2)
                    if (d.mode == "on") HswButton("Include the main admin too", { change("strict") }, primary = false, enabled = !busy && d.mine && d.aal2)
                    if (d.mode != "off") HswButton("Turn off", { change("off") }, primary = false, enabled = !busy && d.aal2)
                }
                if (isOwner && d.mode == "off" && (!d.mine || !d.aal2)) Muted("Set up your own authenticator and sign in with its code first.")
            }
        }
    }
    AskHost(ask) { ask = null }
}

/** Sets up this person's own authenticator inside the card (the web MfaStep with need "enrol", not standalone). */
@Composable
private fun EnrolStep(vm: AdminViewModel, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    val uris = LocalUriHandler.current
    var enrolment by remember { mutableStateOf<Enrolment?>(null) }
    var failed by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { val e = vm.auth.startEnrolment(); if (e == null) failed = true else enrolment = e }

    fun verify() {
        val e = enrolment ?: return
        if (busy || code.length != 6) return
        busy = true
        scope.launch {
            val ok = vm.auth.verifyCode(code, e.factorId)
            busy = false
            if (!ok) { code = ""; vm.say("That code is not right. Codes change every 30 seconds: wait for a new one and try again.") }
            else { vm.say("Two-step sign-in is set up."); onDone() }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        Text("Set up two-step sign-in", style = MaterialTheme.typography.titleMedium)
        Muted("Your access needs a second step. Add this login to an authenticator app (Microsoft Authenticator, Google Authenticator or 1Password), then type the six-digit code it shows.")
        val e = enrolment
        when {
            failed -> Note("Could not start the set-up. Sign out and try again, or contact an admin.", bad = true)
            e == null -> Muted("Getting your code ready…")
            else -> {
                HswButton("Open in my authenticator app", { runCatching { uris.openUri(e.uri) } }, Modifier.fillMaxWidth())
                Muted("Or add it by hand with this key:")
                SelectionContainer { Text(e.secret, style = MaterialTheme.typography.titleMedium) }
                HswField("Six-digit code", code, { code = it.filter(Char::isDigit).take(6) }, keyboard = KeyboardType.NumberPassword, placeholder = "123456", imeAction = ImeAction.Done, onDone = ::verify)
                HswButton(if (busy) "Checking…" else "Turn on", ::verify, Modifier.fillMaxWidth(), enabled = code.length == 6, busy = busy)
            }
        }
    }
}
