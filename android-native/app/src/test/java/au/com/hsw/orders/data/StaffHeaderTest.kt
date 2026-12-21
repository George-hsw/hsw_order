package au.com.hsw.orders.data

import au.com.hsw.orders.domain.STAFF_ENDED_MESSAGE
import au.com.hsw.orders.domain.STAFF_IDLE_MESSAGE
import au.com.hsw.orders.domain.STAFF_NOT_ON
import au.com.hsw.orders.domain.STAFF_SESSION_HEADER
import au.com.hsw.orders.domain.UnlockResult
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandleScope
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.client.request.HttpResponseData
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.content.TextContent
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * x-staff-session on a fake Supabase: sent on PostgREST, RPC and edge-function requests while a staff member is unlocked, never while locked or
 * to another host; an ended session sends the device back to the keypad. The Supabase client is set up as SupabaseModule sets it up.
 */
class StaffHeaderTest {
    private val url = "https://proj.supabase.co"
    private val seen = mutableListOf<HttpRequestData>()
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun supabase(handler: suspend MockRequestHandleScope.(HttpRequestData) -> HttpResponseData): SupabaseClient =
        createSupabaseClient(url, "anon") {
            httpEngine = MockEngine { seen += it; handler(it) }
            sendStaffSession(url)
            install(Postgrest)
        }

    private fun MockRequestHandleScope.ok(body: String = "[]") = respond(body, HttpStatusCode.OK, json)
    private fun header(i: Int) = seen[i].headers[STAFF_SESSION_HEADER]
    private fun body(i: Int) = Json.parseToJsonElement((seen[i].body as TextContent).text) as JsonObject

    @After fun clear() { StaffHeader.unlocked = null; StaffHeader.onEnded = null }

    @Test fun sentOnTablesAndRpcsOnlyWhileUnlocked() = runTest {
        val db = supabase { ok() }
        db.from("documents").select()
        db.postgrest.rpc("next_doc_number", buildJsonObject { put("p_store", "s1") })
        StaffHeader.unlocked = StaffUnlocked("5f1c2d3e-0000-4000-8000-000000000001", "st1", "Ann Smith", "s1")
        db.from("documents").select()
        db.postgrest.rpc("next_doc_number", buildJsonObject { put("p_store", "s1") })
        db.from("quote_drafts").upsert(buildJsonObject { put("user_id", "u1") })
        StaffHeader.unlocked = null
        db.from("documents").select()
        assertNull(header(0)); assertNull(header(1))
        assertEquals("5f1c2d3e-0000-4000-8000-000000000001", header(2))
        assertEquals("5f1c2d3e-0000-4000-8000-000000000001", header(3))
        assertTrue(seen[3].url.encodedPath.endsWith("/rpc/next_doc_number"))
        assertEquals("5f1c2d3e-0000-4000-8000-000000000001", header(4))
        assertNull(header(5))
    }

    @Test fun sentOnEdgeFunctionsButNeverToAnotherHost() = runTest {
        val http = HttpClient(MockEngine { seen += it; respond("{}", HttpStatusCode.OK, json) }) { sendStaffSession(url) }
        http.post("$url/functions/v1/record-payment")
        StaffHeader.unlocked = StaffUnlocked("sess-9", "st1", "Ann Smith", "s1")
        http.post("$url/functions/v1/record-payment")
        http.post("$url/functions/v1/send-document")
        http.get("https://photon.komoot.io/api/?q=1+Smith+St")
        StaffHeader.unlocked = null
        http.post("$url/functions/v1/record-payment")
        assertNull(header(0))
        assertEquals("sess-9", header(1)); assertEquals("sess-9", header(2))
        assertNull(header(3)) // Photon never sees it
        assertNull(header(4))
    }

    @Test fun anEndedSessionIsReportedAndTheCallerStillGetsTheError() = runTest {
        val ended = mutableListOf<String>()
        StaffHeader.onEnded = { ended += it }
        val db = supabase { respond("""{"code":"HSW01","message":"Staff session needed: unlock with your staff ID and passcode","details":null,"hint":null}""", HttpStatusCode.BadRequest, json) }
        StaffHeader.unlocked = StaffUnlocked("sess-1", "st1", "Ann Smith", "s1")
        try { db.postgrest.rpc("next_doc_number", buildJsonObject { put("p_store", "s1") }); fail("expected HSW01") }
        catch (e: PostgrestRestException) { assertEquals("HSW01", e.code) }
        assertEquals(listOf("sess-1"), ended)
    }

    @Test fun anEdgeFunctionRefusingTheSessionIsReportedToo() = runTest {
        val ended = mutableListOf<String>()
        StaffHeader.onEnded = { ended += it }
        val http = HttpClient(MockEngine { respond("""{"error":"Unlock first","code":"staff_session_required"}""", HttpStatusCode.Forbidden, json) }) { sendStaffSession(url) }
        StaffHeader.unlocked = StaffUnlocked("sess-2", "st1", "Ann Smith", "s1")
        http.post("$url/functions/v1/record-payment")
        assertEquals(listOf("sess-2"), ended)
    }

    @Test fun otherErrorsAndPersonalLoginsNeverLock() = runTest {
        val ended = mutableListOf<String>()
        StaffHeader.onEnded = { ended += it }
        val db = supabase { respond("""{"code":"23505","message":"duplicate key","details":null,"hint":null}""", HttpStatusCode.Conflict, json) }
        runCatching { db.from("documents").insert(buildJsonObject { put("a", 1) }) } // a personal login: no header
        StaffHeader.unlocked = StaffUnlocked("sess-3", "st1", "Ann Smith", "s1")
        runCatching { db.from("documents").insert(buildJsonObject { put("a", 1) }) } // unlocked, but not a session error
        val personal = supabase { respond("""{"code":"HSW01","message":"x"}""", HttpStatusCode.BadRequest, json) }
        StaffHeader.unlocked = null
        runCatching { personal.postgrest.rpc("next_doc_number") }
        assertTrue(ended.isEmpty())
    }

    // ---------- The session itself (StaffSession) ----------

    private fun session(handler: suspend MockRequestHandleScope.(HttpRequestData) -> HttpResponseData) = StaffSession(supabase(handler))

    private val unlocked = """{"ok":true,"session_id":"sess-7","staff_id":"st7","name":"Ann Smith","store_id":"s1","idle_expires_at":"2026-12-03T10:05:00+11:00","expires_at":"2026-12-03T22:00:00+11:00"}"""

    @Test fun personalLoginsStayOffAndStoreLoginsStartLocked() {
        val s = session { ok() }
        s.begin(storeDevice = false)
        assertEquals(StaffState.Off, s.state.value)
        s.begin(storeDevice = true)
        assertEquals(StaffState.Locked(), s.state.value)
    }

    @Test fun unlockingSendsTheIdAndPasscodeThenTheHeaderGoesOnEveryCall() = runTest {
        val s = session { r -> if (r.url.encodedPath.endsWith("staff_unlock")) ok(unlocked) else ok() }
        s.begin(true)
        assertEquals(UnlockOutcome.Ok, s.unlock("s1", "1001", "482913", now = 0L))
        assertEquals("1001", body(0)["p_code"]!!.jsonPrimitive.content)
        assertEquals("482913", body(0)["p_passcode"]!!.jsonPrimitive.content)
        assertNull(header(0)) // unlocking itself needs no session
        assertEquals(StaffState.Unlocked(StaffUnlocked("sess-7", "st7", "Ann Smith", "s1")), s.state.value)
        assertEquals("sess-7", StaffHeader.sessionId)
    }

    @Test fun aRefusedUnlockLeavesTheDeviceLocked() = runTest {
        val s = session { ok("""{"ok":false,"error":"locked","locked_until":"2026-12-03T10:20:00+11:00"}""") }
        s.begin(true)
        val out = s.unlock("s1", "1001", "000001")
        assertTrue(out is UnlockOutcome.Refused && out.result is UnlockResult.Locked)
        assertNull(StaffHeader.sessionId)
        assertEquals(StaffState.Locked(), s.state.value)
    }

    @Test fun twoStepAndAMissingFunctionAreSaidPlainly() = runTest {
        val twoStep = session { respond("""{"code":"HSW06","message":"Two-step sign-in needed"}""", HttpStatusCode.BadRequest, json) }
        assertEquals(UnlockOutcome.NeedsTwoStep, twoStep.unlock("s1", "1001", "482913"))
        val missing = session { respond("""{"code":"PGRST202","message":"Could not find the function public.staff_unlock"}""", HttpStatusCode.NotFound, json) }
        assertEquals(UnlockOutcome.Failed(STAFF_NOT_ON), missing.unlock("s1", "1001", "482913"))
    }

    @Test fun staffLoginsAreOfferedOnlyWhenTheServerHasThem() = runTest {
        assertTrue(StaffRepository(supabase { ok("[]") }).available("s1"))
        val missing = StaffRepository(supabase { respond("""{"code":"PGRST202","message":"Could not find the function public.staff_list"}""", HttpStatusCode.NotFound, json) })
        assertFalse(missing.available("s1"))
        assertFalse(StaffRepository(supabase { respond("""{"code":"XX000","message":"boom"}""", HttpStatusCode.InternalServerError, json) }).available("s1"))
        assertTrue(seen.first().url.encodedPath.endsWith("/rpc/staff_list"))
    }

    @Test fun lockingStopsTheHeaderAtOnceAndSigningOutEndsTheSessionOnTheServer() = runTest {
        val s = session { r -> if (r.url.encodedPath.endsWith("staff_unlock")) ok(unlocked) else ok("true") }
        s.begin(true)
        s.unlock("s1", "1001", "482913")
        s.lock()
        assertNull(StaffHeader.sessionId)
        assertEquals(StaffState.Locked(), s.state.value)
        s.unlock("s1", "1001", "482913")
        seen.clear()
        s.signOut()
        assertEquals(StaffState.Off, s.state.value)
        // lock()'s own staff_lock runs in the background and may land after the clear; signOut's is awaited, so it is the last one.
        val last = seen.lastIndex
        assertTrue(seen[last].url.encodedPath.endsWith("/rpc/staff_lock"))
        assertEquals("sess-7", body(last)["p_session"]!!.jsonPrimitive.content)
        assertNull(header(last))
    }

    @Test fun fiveMinutesWithoutUseLocks() = runTest {
        val s = session { r -> if (r.url.encodedPath.endsWith("staff_unlock")) ok(unlocked) else ok("true") }
        s.begin(true)
        s.unlock("s1", "1001", "482913", now = 0L)
        s.checkIdle(now = 4 * 60_000L)
        assertEquals("sess-7", StaffHeader.sessionId)
        s.checkIdle(now = 5 * 60_000L)
        assertEquals(StaffState.Locked(STAFF_IDLE_MESSAGE), s.state.value)
        assertNull(StaffHeader.sessionId)
    }

    @Test fun anExpiredTouchOrAnHsw01GoesBackToTheKeypad() = runTest {
        var touch = """{"ok":true}"""
        val s = session { r -> when { r.url.encodedPath.endsWith("staff_unlock") -> ok(unlocked); r.url.encodedPath.endsWith("staff_session_touch") -> ok(touch)
            else -> respond("""{"code":"HSW01","message":"x"}""", HttpStatusCode.BadRequest, json) } }
        s.begin(true)
        s.unlock("s1", "1001", "482913")
        s.touch("sess-7")
        assertEquals("sess-7", StaffHeader.sessionId)
        touch = """{"ok":false,"error":"expired"}"""
        s.touch("sess-7")
        assertEquals(StaffState.Locked(STAFF_ENDED_MESSAGE), s.state.value)
        s.unlock("s1", "1001", "482913")
        val db = supabase { respond("""{"code":"HSW01","message":"x"}""", HttpStatusCode.BadRequest, json) }
        runCatching { db.postgrest.rpc("save_count_line") }
        assertEquals(StaffState.Locked(STAFF_ENDED_MESSAGE), s.state.value)
    }
}
