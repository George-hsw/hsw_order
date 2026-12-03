package au.com.hsw.orders.domain

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.ZoneId

// Staff logins on a shared store device: the phone's side of migration 095 (web branch staff-logins, docs/staff-logins.md, src/lib/staff.ts).
// The database makes every decision; these mirror its rules so the app can say what is wrong before asking, and say it in plain words.

/** Sent on every request to Supabase (database and edge functions) while a staff member has the device unlocked. */
const val STAFF_SESSION_HEADER = "x-staff-session"

/** The two-hour sign-out is for personal logins only: a store device stays signed in, and its staff lock after 5 minutes instead. */
fun twoHourSignOut(storeAccount: Boolean): Boolean = !storeAccount

/** A staff session locks after this long without a touch, as the server ends it (staff_live_session: 5 minutes). */
const val STAFF_IDLE_MS = 5 * 60 * 1000L

/** staff_session_touch is called at most this often while the screen is in use (the contract: once a minute at most is enough). */
const val STAFF_TOUCH_EVERY_MS = 60_000L

const val STAFF_CODE_LENGTH = 4
const val PASSCODE_LENGTH = 6

private val CODE = Regex("^[0-9]{4}$")
private val PASSCODE = Regex("^[0-9]{6}$")
private val SAME_DIGIT = Regex("^([0-9])\\1{5}$")

fun isStaffCode(s: String): Boolean = CODE.matches(s)
fun isPasscode(s: String): Boolean = PASSCODE.matches(s)

/** Too easy to guess: one digit six times, or a straight run up or down (123456, 654321). The same rule as staff_passcode_weak. */
fun isWeakPasscode(s: String): Boolean = SAME_DIGIT.matches(s) || "0123456789".contains(s) || "9876543210".contains(s)

/** The four areas a store device may open; the database refuses everything else (HSW03). */
val STORE_DEVICE_AREAS: Set<AreaId> = setOf(AreaId.Quote, AreaId.Labels, AreaId.StockTake, AreaId.Price)

/**
 * A notification tap on a store device: followed only into the four areas, else nothing (the shell opens Home). A customer-order push names
 * `docs`, which is inside Customer order.
 */
fun storeDeviceTarget(t: Target, storeIds: Set<String>): Target? = allowedTarget(t, STORE_DEVICE_AREAS, storeIds)

// ---------- Unlocking ----------

/** What staff_unlock returned. */
sealed interface UnlockResult {
    data class Ok(val sessionId: String, val staffId: String, val name: String, val storeId: String) : UnlockResult
    data object Invalid : UnlockResult
    data object Inactive : UnlockResult
    data class Locked(val until: Instant?) : UnlockResult
    data class TooMany(val retryAfter: Instant?) : UnlockResult
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content

/** Reads staff_unlock's jsonb. Anything it does not recognise is treated as a refusal ([UnlockResult.Invalid]), never as unlocked. */
fun unlockResult(o: JsonObject?): UnlockResult {
    if (o == null) return UnlockResult.Invalid
    if (o.text("ok") == "true") {
        val id = o.text("session_id"); val staff = o.text("staff_id"); val store = o.text("store_id")
        if (id.isNullOrBlank() || staff.isNullOrBlank() || store.isNullOrBlank()) return UnlockResult.Invalid
        return UnlockResult.Ok(id, staff, o.text("name").orEmpty(), store)
    }
    return when (o.text("error")) {
        "inactive" -> UnlockResult.Inactive
        "locked" -> UnlockResult.Locked(parseInstant(o.text("locked_until")))
        "too_many_attempts" -> UnlockResult.TooMany(parseInstant(o.text("retry_after")))
        else -> UnlockResult.Invalid
    }
}

/** A time of day as the store reads it: "3:45 pm". */
fun clockTime(at: Instant, zone: ZoneId): String {
    val t = at.atZone(zone).toLocalTime()
    val h = if (t.hour % 12 == 0) 12 else t.hour % 12
    return "$h:${t.minute.toString().padStart(2, '0')} ${if (t.hour < 12) "am" else "pm"}"
}

/** What the keypad says after a refused unlock (the contract's words). An unknown ID and a wrong passcode read the same. */
fun unlockMessage(r: UnlockResult, zone: ZoneId): String? = when (r) {
    is UnlockResult.Ok -> null
    UnlockResult.Invalid -> "Staff ID or passcode is not right"
    UnlockResult.Inactive -> "This staff ID is turned off. Ask a manager."
    is UnlockResult.Locked -> r.until?.let { "Locked until ${clockTime(it, zone)}. Ask a manager to reset the passcode." }
        ?: "This staff ID is locked for 15 minutes. Ask a manager to reset the passcode."
    is UnlockResult.TooMany -> r.retryAfter?.let { "Too many tries. Wait until ${clockTime(it, zone)}." } ?: "Too many tries. Wait 15 minutes."
}

// ---------- Errors ----------

/** The database's staff error codes (docs/staff-logins.md 3.5) and the edge functions' 403 codes, as what the app does about them. */
enum class StaffError { SessionEnded, WrongStore, NotOnDevice, BadInput, IdTaken, TwoStep, StoreIsManager, NoAccess, NotSwitchedOn, Other }

fun staffError(code: String?, status: Int? = null): StaffError = when (code) {
    "HSW01", "staff_session_required" -> StaffError.SessionEnded
    "HSW02", "staff_wrong_store" -> StaffError.WrongStore
    "HSW03" -> StaffError.NotOnDevice
    "HSW04" -> StaffError.BadInput
    "HSW05" -> StaffError.IdTaken
    "HSW06" -> StaffError.TwoStep
    "HSW07" -> StaffError.StoreIsManager
    "42501" -> StaffError.NoAccess
    // The function or table is not in this database yet (095 not applied): PostgREST 404 / PGRST202 for a function, PGRST205 or 42P01 for a table.
    "PGRST202", "PGRST205", "42P01", "42883" -> StaffError.NotSwitchedOn
    else -> if (status == 404) StaffError.NotSwitchedOn else StaffError.Other
}

const val STAFF_NOT_ON = "Staff logins are not switched on yet."

/** The words for an error. [said] is the database's own message: HSW04, HSW05 and 42501 say which thing is wrong, so it is shown as it is. */
fun staffErrorMessage(e: StaffError, said: String?): String = when (e) {
    StaffError.SessionEnded -> "Your staff session has ended. Enter your staff ID to carry on."
    StaffError.WrongStore -> "This staff session is for another store. Unlock again for this store."
    StaffError.NotOnDevice -> "This is not available on a store device."
    StaffError.BadInput, StaffError.IdTaken -> said?.takeIf { it.isNotBlank() } ?: "Check the staff ID, name and passcode."
    StaffError.TwoStep -> "Two-step sign-in is needed first."
    StaffError.StoreIsManager -> "Ask the admin to set this store login to Store."
    StaffError.NoAccess -> said?.takeIf { it.isNotBlank() } ?: "Only an admin or this store’s manager can do that."
    StaffError.NotSwitchedOn -> STAFF_NOT_ON
    StaffError.Other -> said?.takeIf { it.isNotBlank() } ?: "Something went wrong. Try again."
}

/** A refused request that means this device's staff session is over: back to the keypad (HSW01, HSW02, or an edge function's 403). */
fun endsStaffSession(status: Int, code: String?): Boolean =
    (status == 400 || status == 403) && staffError(code) in setOf(StaffError.SessionEnded, StaffError.WrongStore)

/** A missing column (095 not applied): PostgREST answers 42703 for a select, PGRST204 for a body. Profile loading then carries on without it. */
fun missingColumn(code: String?): Boolean = code == "42703" || code == "PGRST204"

// ---------- Keeping the session, and locking ----------

/** Locked after [STAFF_IDLE_MS] without a touch (the idle sign-out's rule, with the staff limit). */
fun staffIdle(lastUse: Long, now: Long): Boolean = idleStatus(lastUse, now, STAFF_IDLE_MS, 0) == IdleStatus.Expired

/** Whether a touch should be sent now: at most once a minute. */
fun touchDue(lastTouch: Long, now: Long): Boolean = now - lastTouch >= STAFF_TOUCH_EVERY_MS

const val STAFF_IDLE_MESSAGE = "Locked after 5 minutes without use. Enter your staff ID to carry on."
const val STAFF_ENDED_MESSAGE = "Your staff session has ended. Enter your staff ID to carry on."

/**
 * Whose draft this phone keeps: the person's (by email), or on a store device the unlocked staff member's, so one staff member's quote is never
 * offered to the next.
 */
fun draftOwner(email: String, staffId: String?): String = if (staffId == null) email else "$email#staff:$staffId"

// ---------- Managing staff (an admin, or that store's manager) ----------

fun staffCodeProblem(code: String): String? = if (isStaffCode(code)) null else "The staff ID must be 4 digits"

fun staffNameProblem(name: String): String? = if (name.trim().length in 1..80) null else "Enter the staff member’s name (up to 80 characters)"

/** The passcode and its second entry: the database's own wording for its rules, then whether the two match. */
fun passcodeProblem(passcode: String, again: String): String? = when {
    !isPasscode(passcode) -> "The passcode must be 6 digits"
    isWeakPasscode(passcode) -> "That passcode is too easy to guess. Avoid one repeated digit and runs like 123456"
    passcode != again -> "The two passcodes are not the same"
    else -> null
}

/** A staff member as staff_list returns them (never the passcode). */
data class StaffMember(
    val id: String, val code: String, val name: String, val active: Boolean, val lockedUntil: Instant?, val passcodeSetAt: Instant?,
    val lastUnlockAt: Instant?,
)

/** One line of the store's staff log (staff_events). */
data class StaffEvent(val at: Instant?, val staffId: String?, val kind: String, val reason: String?, val code: String?)

/** The log's words for an event. */
fun staffEventText(e: StaffEvent): String = when (e.kind) {
    "unlock_ok" -> "Unlocked"
    "unlock_failed" -> when (e.reason) {
        "wrong_passcode" -> "Wrong passcode"
        "unknown_id" -> "Tried an unknown staff ID${e.code?.let { " ($it)" } ?: ""}"
        "locked" -> "Tried while locked"
        "inactive" -> "Tried while turned off"
        else -> "Could not unlock"
    }
    "locked_out" -> "Locked for 15 minutes after 5 wrong passcodes"
    "lock" -> "Locked"
    "passcode_reset" -> "Passcode reset"
    "added" -> "Added"
    "renamed" -> "Renamed"
    "deactivated" -> "Turned off"
    "reactivated" -> "Turned back on"
    "row_deleted" -> "Deleted a record"
    else -> e.kind
}
