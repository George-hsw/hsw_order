package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ADMIN_EMAIL
import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.Member
import java.time.Instant
import java.time.ZoneId

// The rules behind the admin's Stores and Users screens (web src/Stores.tsx, StorePanel.tsx, Users.tsx, PasswordDialog.tsx, TwoStep.tsx), kept
// apart from the screens so they are unit-tested. The manage-user edge function and Row UserLevel Security make the same decisions on the server.

const val MAX_STORES = 25

/** A store permission as people read it: manager, or staff shown as "Store". */
val ROLE_LABEL = mapOf("admin" to "Admin", "manager" to "Store manager", "staff" to "Store staff")

/** The longer permission words in a store's "Add a person" form. */
val PERMISSION = mapOf("manager" to "Store manager: everything for the store, and gets its payment emails", "staff" to "Store staff: quotes, payments, stock take, price check and labels")

enum class UserLevel(val key: String, val label: String, val help: String) {
    Store("store", "Store user", "Works in the stores they are added to, as store manager or store staff."),
    Admin("admin", "Admin", "Sees and changes everything in every store: stores, people, sales and analytics."),
}

fun levelOf(p: AppUser): UserLevel = if (p.isAdmin) UserLevel.Admin else UserLevel.Store

/** Who the Users list shows: everyone, or one kind of access. */
enum class UserFilter(val label: String, val level: UserLevel?) { All("Everyone", null), Admins("Admins", UserLevel.Admin), StoreUsers("Store users", UserLevel.Store) }

/** Everyone but the main admin (shown on its own row), matching the filter and the search, by name. */
fun userList(people: List<AppUser>, filter: UserFilter, query: String): List<AppUser> {
    val term = query.trim().lowercase()
    return people.filter { it.email.lowercase() != ADMIN_EMAIL }
        .filter { (filter.level == null || levelOf(it) == filter.level) && (term.isEmpty() || it.fullName.lowercase().contains(term) || it.email.lowercase().contains(term)) }
        .sortedWith { a, b -> localeCompare(a.fullName, b.fullName) }
}

fun filterCount(people: List<AppUser>, f: UserFilter): Int = people.count { it.email.lowercase() != ADMIN_EMAIL && (f.level == null || levelOf(it) == f.level) }

/** The help line under the access buttons, with the owner-only note for everyone else. */
fun levelHelp(value: UserLevel, canAdmin: Boolean) = value.help + if (!canAdmin && value != UserLevel.Admin) " Only the main admin can make someone an admin." else ""

/** What the person's Stores cell says when they are in none. */
fun noStoreText(p: AppUser): String = when {
    levelOf(p) != UserLevel.Store -> "All stores"
    p.isOperations -> "No store of their own"
    else -> "No store yet"
}

/** What a person is added as: one choice. More stores, or operations on top, are given afterwards. */
enum class AddRole(val key: String, val label: String, val help: String) {
    Staff("staff", "Store staff", "Quotes, payments, stock take, price check and labels for the store."),
    Manager("manager", "Store manager", "Everything for the store: also orders, sales and stock transfers sent to it."),
    Operations("ops", "Operations", "Sends stock transfers to stores. No store of their own."),
    Admin("admin", "Admin", UserLevel.Admin.help);

    val inStore get() = this == Staff || this == Manager
}

fun roleHelp(role: AddRole, canAdmin: Boolean) = role.help + if (!canAdmin) " Only the main admin can make someone an admin." else ""

/**
 * What the Add user form asks the manage-user function to do. A known person gets the access with no new password; someone new goes to the
 * password dialog with their name added.
 */
fun addUserBody(role: AddRole, email: String, storeId: String): Map<String, Any> = when (role) {
    AddRole.Staff, AddRole.Manager -> mapOf("action" to "add", "store_id" to storeId, "email" to email, "role" to role.key)
    AddRole.Operations -> mapOf("action" to "set_operations", "email" to email, "enabled" to true)
    AddRole.Admin -> mapOf("action" to "set_admin", "email" to email, "admin" to true)
}

/** The call for a person who already has a login: operations is given by their id. */
fun knownUserBody(role: AddRole, p: AppUser, email: String, storeId: String): Map<String, Any> =
    if (role == AddRole.Operations) mapOf("action" to "set_operations", "user_id" to p.userId, "enabled" to true) else addUserBody(role, email, storeId)

/** The Add user form's state for an email: whether it is the main admin, already has this access, or already has a login. */
data class AddUserCheck(val clean: String, val known: AppUser?, val isMain: Boolean, val same: Boolean)

fun checkAddUser(email: String, role: AddRole, people: List<AppUser>): AddUserCheck {
    val clean = email.trim().lowercase()
    val known = people.firstOrNull { it.email.lowercase() == clean }
    val same = known != null && ((role == AddRole.Admin && known.isAdmin) || (role == AddRole.Operations && known.isOperations))
    return AddUserCheck(clean, known, clean == ADMIN_EMAIL, same)
}

/** The toast after a known person is given access. */
fun addedText(name: String, role: AddRole) = "$name is now ${when (role) { AddRole.Admin -> "an admin"; AddRole.Operations -> "in operations"; else -> "in this store" }}."

/**
 * The calls that move a person from one kind of access to another, in order (the web's pickLevel): first take away what they had, then give the
 * new one. A store user needs nothing given.
 */
fun levelChange(p: AppUser, next: UserLevel): List<Map<String, Any>> = buildList {
    val now = levelOf(p)
    if (now == UserLevel.Admin) add(mapOf("action" to "set_admin", "user_id" to p.userId, "admin" to false))
    when (next) {
        UserLevel.Admin -> add(mapOf("action" to "set_admin", "email" to p.email, "admin" to true))
        UserLevel.Store -> Unit
    }
}

/** Only the main admin changes another admin. */
fun canChangePerson(isOwner: Boolean, p: AppUser) = isOwner || levelOf(p) != UserLevel.Admin

/** A password the admin chose: 10 to 72 characters, no spaces at the start or end (checked again by the server). */
fun ownPasswordOk(own: String) = own.length in 10..72 && own == own.trim()

/** A store's people, managers first, then by name. */
fun <P> storePeople(members: List<Member>, storeId: String, people: List<P>, idOf: (P) -> String, nameOf: (P) -> String): List<Pair<Member, P>> =
    members.filter { it.storeId == storeId }.mapNotNull { m -> people.firstOrNull { idOf(it) == m.userId }?.let { m to it } }
        .sortedWith { a, b -> if (a.first.role == b.first.role) localeCompare(nameOf(a.second), nameOf(b.second)) else if (a.first.role == "manager") -1 else 1 }

// ---------- a store's details ----------

/** The store form as typed. */
data class StoreForm(
    val name: String = "", val code: String = "", val email: String = "", val phone: String = "", val address: String = "", val suburb: String = "",
    val legalName: String = "", val abn: String = "", val bankName: String = "", val bsb: String = "", val account: String = "", val active: Boolean = true,
)

/** What the browser checks before the form is sent (required, the code's pattern, an email address). Null when it can be saved. */
fun storeFormProblem(f: StoreForm): String? = when {
    f.name.isEmpty() -> "Enter the store name."
    f.code.isEmpty() -> "Enter the store code."
    !Regex("^[A-Za-z0-9]{2,6}$").matches(f.code) -> "The store code is 2 to 6 letters or digits."
    f.email.isNotEmpty() && !Regex("^[^@\\s]+@[^@\\s]+$").matches(f.email.trim()) -> "Enter a valid store email."
    else -> null
}

/** The code in capitals and the email trimmed and in lower case (or none), as the web saves them. */
fun cleanStoreCode(code: String) = code.trim().uppercase()
fun cleanStoreEmail(email: String) = email.trim().lowercase().ifEmpty { null }

/** The message for a store that could not be saved: a name, code or email already used, the cap, or the database's own words. */
fun storeSaveMessage(code: String?, message: String): String = when {
    code == "23505" -> "That name, code or email is already used by another store."
    message.contains("Store limit") -> "Limit reached: only $MAX_STORES active stores are allowed."
    else -> message
}

/** The message for a store that could not be deleted: one with documents or orders, or the database's own words. */
fun storeDeleteMessage(code: String?, message: String, name: String): String =
    if (code == "23503") "$name has quotes, invoices or orders, so it cannot be deleted. Untick Active to turn it off." else message

// ---------- the last NAV sync ----------

data class SyncRun(val storeId: String, val finishedAt: String, val ok: Boolean, val message: String?)

enum class SyncState { Never, Failed, Late, Synced }

fun syncState(r: SyncRun?, now: Instant = Instant.now()): SyncState = when {
    r == null -> SyncState.Never
    !r.ok -> SyncState.Failed
    isStale(r.finishedAt, now) -> SyncState.Late
    else -> SyncState.Synced
}

/** The newest run for each store from a newest-first list (the web's syncRuns). */
fun latestSyncRuns(newestFirst: List<SyncRun>): List<SyncRun> = newestFirst.distinctBy { it.storeId }

/** Active stores whose sync failed, is late, or never happened. */
fun syncProblems(activeStoreIds: List<String>, runs: List<SyncRun>, now: Instant = Instant.now()): Int =
    activeStoreIds.count { id -> syncState(runs.firstOrNull { it.storeId == id }, now) != SyncState.Synced }

private val WEEKDAY = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

/** "Tue 6:05 pm": the web's toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }). */
fun syncTime(iso: String, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = parseInstant(iso)?.atZone(zone) ?: return ""
    val h = d.hour % 12
    return "${WEEKDAY[d.dayOfWeek.value - 1]} ${if (h == 0) 12 else h}:${d.minute.toString().padStart(2, '0')} ${if (d.hour < 12) "am" else "pm"}"
}

// ---------- two-step sign-in ----------

val MFA_MODE_LABEL = mapOf("off" to "Off", "on" to "On", "strict" to "On, including the main admin")
