package au.com.hsw.orders.data

import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.domain.STAFF_ENDED_MESSAGE
import au.com.hsw.orders.domain.STAFF_IDLE_MESSAGE
import au.com.hsw.orders.domain.STAFF_SESSION_HEADER
import au.com.hsw.orders.domain.StaffError
import au.com.hsw.orders.domain.StaffEvent
import au.com.hsw.orders.domain.StaffMember
import au.com.hsw.orders.domain.UnlockResult
import au.com.hsw.orders.domain.endsStaffSession
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.staffError
import au.com.hsw.orders.domain.staffErrorMessage
import au.com.hsw.orders.domain.staffIdle
import au.com.hsw.orders.domain.touchDue
import au.com.hsw.orders.domain.unlockResult
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.SupabaseClientBuilder
import io.github.jan.supabase.annotations.SupabaseInternal
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.ktor.client.HttpClientConfig
import io.ktor.client.plugins.api.createClientPlugin
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Url
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

// Staff logins on a shared store device (docs/staff-logins.md on the web branch staff-logins). Nothing here does anything for a personal login:
// the header is only sent while a staff member has unlocked a store login, and a personal login never unlocks.

/** The staff member who has this store device unlocked. Held in memory only, never on disk, as the contract asks. */
data class StaffUnlocked(val sessionId: String, val staffId: String, val name: String, val storeId: String)

/**
 * What every request to Supabase reads: the session to send as `x-staff-session`, or none. [onEnded] is told when a request sent with a
 * session was refused because that session is over (HSW01, HSW02, or an edge function's 403).
 */
object StaffHeader {
    @Volatile var unlocked: StaffUnlocked? = null
    @Volatile var onEnded: ((sessionId: String) -> Unit)? = null
    val sessionId: String? get() = unlocked?.sessionId
}

class StaffHeaderConfig { var baseUrl: String = "" }

/**
 * Adds `x-staff-session` to every request to the Supabase project (PostgREST, RPCs, edge functions) while a staff member is unlocked, and to
 * nothing else (Photon, say, never sees it). Watches the answers for a session that has ended.
 */
val StaffSessionHeader = createClientPlugin("StaffSessionHeader", ::StaffHeaderConfig) {
    val host = runCatching { Url(pluginConfig.baseUrl).host }.getOrDefault("")
    onRequest { request, _ ->
        val id = StaffHeader.sessionId
        if (id != null && host.isNotEmpty() && request.url.host == host) request.headers[STAFF_SESSION_HEADER] = id
        else request.headers.remove(STAFF_SESSION_HEADER)
    }
    onResponse { response ->
        val sent = response.call.request.headers[STAFF_SESSION_HEADER] ?: return@onResponse
        val status = response.status.value
        if (status != 400 && status != 403) return@onResponse
        // The body is kept by Ktor, so reading it here leaves it for the caller (checked in StaffHeaderTest).
        val code = runCatching { (lenient.parseToJsonElement(response.bodyAsText()) as? JsonObject)?.str("code") }.getOrNull()
        if (endsStaffSession(status, code)) StaffHeader.onEnded?.invoke(sent)
    }
}

/** Sends the staff session on this HTTP client's requests to [baseUrl]'s host. */
fun HttpClientConfig<*>.sendStaffSession(baseUrl: String = BuildConfig.SUPABASE_URL) {
    install(StaffSessionHeader) { this.baseUrl = baseUrl }
}

/**
 * The same for the Supabase client's own HTTP client (PostgREST, RPCs, Auth, Realtime's handshake). supabase-kt marks httpConfig internal (it
 * may change between versions); StaffHeaderTest checks it still reaches PostgREST and RPC calls.
 */
@OptIn(SupabaseInternal::class)
fun SupabaseClientBuilder.sendStaffSession(baseUrl: String) = httpConfig { sendStaffSession(baseUrl) }

/** Where the store device is: a personal login ([Off]), the keypad ([Locked]), or a staff member using it ([Unlocked]). */
sealed interface StaffState {
    data object Off : StaffState
    data class Locked(val message: String? = null) : StaffState
    data class Unlocked(val staff: StaffUnlocked) : StaffState
}

/** How an unlock went. */
sealed interface UnlockOutcome {
    data object Ok : UnlockOutcome
    /** Refused: wrong ID or passcode, locked, turned off, too many tries. */
    data class Refused(val result: UnlockResult) : UnlockOutcome
    /** The token has not passed two-step (HSW06): the sign-in steps run again. */
    data object NeedsTwoStep : UnlockOutcome
    data class Failed(val message: String) : UnlockOutcome
}

/**
 * The staff session on a store device: unlocking, keeping it alive while the screen is used, and locking (Switch staff, 5 minutes without use,
 * signing out, or the server ending it). Dormant ([StaffState.Off]) for every personal login.
 */
@Singleton
class StaffSession @Inject constructor(private val client: SupabaseClient) {
    private val _state = MutableStateFlow<StaffState>(StaffState.Off)
    val state: StateFlow<StaffState> = _state.asStateFlow()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile private var lastUse = 0L
    @Volatile private var lastTouch = 0L

    init {
        // A request refused because its session is over: back to the keypad, unless someone else has unlocked since it was sent.
        StaffHeader.onEnded = { id -> if (StaffHeader.sessionId == id) lock(STAFF_ENDED_MESSAGE, tellServer = false) }
    }

    /** After sign-in: a store login starts at the keypad; anyone else is unaffected. */
    fun begin(storeDevice: Boolean) {
        if (!storeDevice) { StaffHeader.unlocked = null; _state.value = StaffState.Off; return }
        if (_state.value == StaffState.Off) _state.value = StaffState.Locked()
    }

    suspend fun unlock(storeId: String, code: String, passcode: String, now: Long = System.currentTimeMillis()): UnlockOutcome {
        return try {
            val r = client.postgrest.rpc("staff_unlock", buildJsonObject { put("p_store", storeId); put("p_code", code); put("p_passcode", passcode) })
            when (val result = unlockResult(lenient.parseToJsonElement(r.data) as? JsonObject)) {
                is UnlockResult.Ok -> {
                    val staff = StaffUnlocked(result.sessionId, result.staffId, result.name, result.storeId)
                    lastUse = now; lastTouch = now
                    StaffHeader.unlocked = staff
                    _state.value = StaffState.Unlocked(staff)
                    UnlockOutcome.Ok
                }
                else -> UnlockOutcome.Refused(result)
            }
        } catch (e: PostgrestRestException) {
            val err = staffError(e.code, e.statusCode)
            if (err == StaffError.TwoStep) UnlockOutcome.NeedsTwoStep
            else UnlockOutcome.Failed(if (err == StaffError.Other) "Could not unlock. Try again." else staffErrorMessage(err, e.error))
        } catch (e: RestException) {
            UnlockOutcome.Failed(if (e.statusCode == 404) staffErrorMessage(StaffError.NotSwitchedOn, null) else "Could not unlock. Try again.")
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            UnlockOutcome.Failed("Could not check. Check your connection and try again.")
        }
    }

    /** A touch or key on the app. Keeps the session alive on the server, at most once a minute. */
    fun used(now: Long = System.currentTimeMillis()) {
        lastUse = now
        val id = StaffHeader.sessionId ?: return
        if (!touchDue(lastTouch, now)) return
        lastTouch = now
        scope.launch { touch(id) }
    }

    /** staff_session_touch: an expired session goes back to the keypad. A network failure changes nothing (the next touch tries again). */
    suspend fun touch(id: String) {
        val r = try { client.postgrest.rpc("staff_session_touch", buildJsonObject { put("p_session", id) }).data } catch (e: Exception) {
            if (e is CancellationException) throw e
            return
        }
        val o = runCatching { lenient.parseToJsonElement(r) as? JsonObject }.getOrNull() ?: return
        if ((o["ok"] as? JsonPrimitive)?.booleanOrNull == false && StaffHeader.sessionId == id) lock(STAFF_ENDED_MESSAGE, tellServer = false)
    }

    /** Five minutes since the last touch (also after coming back from the background): lock. */
    fun checkIdle(now: Long = System.currentTimeMillis()) {
        if (StaffHeader.sessionId != null && staffIdle(lastUse, now)) lock(STAFF_IDLE_MESSAGE)
    }

    /**
     * Back to the keypad: the header stops at once, so nothing after this is sent as the staff member, then the server is told (staff_lock needs
     * no staff session). [message] is shown on the keypad.
     */
    fun lock(message: String? = null, tellServer: Boolean = true) {
        val id = StaffHeader.sessionId
        StaffHeader.unlocked = null
        if (_state.value != StaffState.Off) _state.value = StaffState.Locked(message)
        if (id != null && tellServer) scope.launch { endOnServer(id) }
    }

    /** Signing out: the session is ended on the server while the login can still say so, then the device is a personal one again. */
    suspend fun signOut() {
        val id = StaffHeader.sessionId
        StaffHeader.unlocked = null
        _state.value = StaffState.Off
        if (id != null) endOnServer(id)
    }

    private suspend fun endOnServer(id: String) {
        try { client.postgrest.rpc("staff_lock", buildJsonObject { put("p_session", id) }) } catch (e: Exception) { if (e is CancellationException) throw e }
    }
}

/** A failure the staff screens show as it is: the database's own words (HSW04, HSW05, 42501) or a plain one. */
class StaffProblem(message: String, val kind: StaffError) : Exception(message)

/** Whether the server has staff logins (migration 095), asked once after sign-in. Until it says yes, the ways to manage staff stay hidden. */
object StaffLogins { val available = MutableStateFlow(false) }

/**
 * Managing a store's staff (an admin, or that store's manager): staff_list, staff_add, staff_reset_passcode, staff_rename, staff_set_active and
 * the store's log (staff_events). Until migration 095 is in the database every call fails with [StaffError.NotSwitchedOn].
 */
@Singleton
class StaffRepository @Inject constructor(private val client: SupabaseClient) {
    /** True when staff_list answers for [storeId]. Not there yet (404/PGRST202), no connection or any other failure: false, quietly. */
    suspend fun available(storeId: String): Boolean = try { list(storeId); true } catch (e: CancellationException) { throw e } catch (e: Exception) { false }

    suspend fun list(storeId: String): List<StaffMember> = call {
        (lenient.parseToJsonElement(client.postgrest.rpc("staff_list", buildJsonObject { put("p_store", storeId) }).data) as JsonArray).map { e ->
            val o = e.jsonObject
            StaffMember(
                o.str("id")!!, o.str("code").orEmpty(), o.str("name").orEmpty(), (o["active"] as? JsonPrimitive)?.booleanOrNull ?: true,
                parseInstant(o.str("locked_until")), parseInstant(o.str("passcode_set_at")), parseInstant(o.str("last_unlock_at")),
            )
        }
    }

    suspend fun add(storeId: String, name: String, code: String, passcode: String) = call {
        client.postgrest.rpc("staff_add", buildJsonObject { put("p_store", storeId); put("p_name", name.trim()); put("p_code", code); put("p_passcode", passcode) }); Unit
    }

    suspend fun resetPasscode(staffId: String, passcode: String) = call {
        client.postgrest.rpc("staff_reset_passcode", buildJsonObject { put("p_staff", staffId); put("p_passcode", passcode) }); Unit
    }

    suspend fun rename(staffId: String, name: String) = call {
        client.postgrest.rpc("staff_rename", buildJsonObject { put("p_staff", staffId); put("p_name", name.trim()) }); Unit
    }

    suspend fun setActive(staffId: String, active: Boolean) = call {
        client.postgrest.rpc("staff_set_active", buildJsonObject { put("p_staff", staffId); put("p_active", active) }); Unit
    }

    /** The store's latest 30 staff events, newest first. */
    suspend fun events(storeId: String): List<StaffEvent> = call {
        client.from("staff_events").select(Columns.raw("at,staff_id,kind,detail")) {
            filter { eq("store_id", storeId) }
            order("at", Order.DESCENDING)
            limit(30)
        }.rows<JsonObject>().map { o ->
            val d = o["detail"] as? JsonObject
            StaffEvent(parseInstant(o.str("at")), o.str("staff_id"), o.str("kind").orEmpty(), d?.str("reason"), d?.str("code"))
        }
    }

    private suspend fun <T> call(block: suspend () -> T): T = try { block() } catch (e: PostgrestRestException) {
        val kind = staffError(e.code, e.statusCode)
        throw StaffProblem(staffErrorMessage(kind, e.error), kind)
    } catch (e: RestException) {
        val kind = if (e.statusCode == 404) StaffError.NotSwitchedOn else StaffError.Other
        throw StaffProblem(staffErrorMessage(kind, null), kind)
    } catch (e: Exception) {
        if (e is CancellationException || e is StaffProblem) throw e
        throw StaffProblem("Could not reach the server. Check your connection and try again.", StaffError.Other)
    }
}
