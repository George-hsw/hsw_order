package au.com.hsw.orders.data

import au.com.hsw.orders.domain.Chip
import au.com.hsw.orders.domain.GeorgeEvent
import au.com.hsw.orders.domain.GeorgeStart
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandleScope
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.client.request.HttpResponseData
import io.ktor.content.TextContent
import io.ktor.http.HttpStatusCode
import io.ktor.utils.io.ByteChannel
import io.ktor.utils.io.ByteReadChannel
import io.ktor.utils.io.writeFully
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The web app's chat.test.ts (loadChips, ask, measurePhoto) against a fake ai-chat server. */
class GeorgeApiTest {
    private val seen = mutableListOf<HttpRequestData>()
    private fun api(token: String? = "tok", handler: suspend MockRequestHandleScope.(HttpRequestData) -> HttpResponseData) =
        GeorgeApi(HttpClient(MockEngine { seen += it; handler(it) }), "http://x/ai-chat", "") { token }
    private fun body(i: Int = 0) = Json.parseToJsonElement((seen[i].body as TextContent).text) as JsonObject
    private fun sse(vararg json: String) = json.joinToString("") { "event: x\ndata: $it\n\n" }
    private suspend fun failsWith(text: String, block: suspend () -> Unit) {
        try { block(); fail("expected: $text") } catch (e: FunctionError) { assertTrue("${e.message} should contain $text", e.message!!.contains(text)) }
    }

    @Test fun loadChipsIsNullWhenSignedOutSwitchedOffOrUnreachable() = runTest {
        assertNull(api(null) { respond("{}") }.loadChips(null)); assertTrue(seen.isEmpty())
        assertNull(api { respond("{}", HttpStatusCode.Forbidden) }.loadChips(null))
        assertNull(api { throw java.io.IOException("down") }.loadChips(null))
    }

    @Test fun loadChipsSendsTheOwnTokenAndReturnsTheChips() = runTest {
        val got = api { respond("""{"suggestions":[{"id":"a","label":"A","question":"q","agent":"sales"}]}""") }.loadChips(null)
        assertEquals(GeorgeStart(listOf(Chip("a", "A", "q", "sales")), false), got)
        assertEquals("Bearer tok", seen[0].headers["authorization"])
    }

    @Test fun manyStoresIsToldWithTheSuggestionsAndNoStoreIsSent() = runTest {
        assertEquals(GeorgeStart(emptyList(), photo = false, many = true), api { respond("""{"many":true,"suggestions":[],"photo":false}""") }.loadChips("sales"))
        assertFalse(body().containsKey("store_id")); assertEquals("\"sales\"", body()["page"].toString())
    }

    @Test fun askStreamsEventsEvenWhenAChunkSplitsAnEventOrACharacter() = runTest {
        val bytes = sse("""{"type":"token","text":"Sales — up"}""", """{"type":"end","degraded":false,"model":"m"}""").toByteArray()
        val dash = String(bytes).indexOf('—').let { String(bytes).substring(0, it).toByteArray().size + 1 } // in the middle of the dash's three bytes
        val got = mutableListOf<GeorgeEvent>()
        api {
            val ch = ByteChannel(autoFlush = true)
            @Suppress("OPT_IN_USAGE") GlobalScope.launch { ch.writeFully(bytes, 0, dash); ch.flush(); ch.writeFully(bytes, dash, bytes.size); ch.flushAndClose() }
            respond(ch, HttpStatusCode.OK)
        }.ask("hi", null, null, null, null, false) { got += it }
        assertEquals(listOf(GeorgeEvent.Token("Sales — up"), GeorgeEvent.End(false, "m")), got)
    }

    @Test fun askGivesPlainMessagesForARefusalOrAFailure() = runTest {
        failsWith("not switched on") { api { respond("", HttpStatusCode.Forbidden) }.ask("hi", null, null, null, null, false) {} }
        failsWith("try again") { api { respond("", HttpStatusCode.InternalServerError) }.ask("hi", null, null, null, null, false) {} }
        failsWith("Too many") { api { respond("", HttpStatusCode.TooManyRequests) }.ask("hi", null, null, null, null, false) {} }
        failsWith("try again") { api { throw java.io.IOException("down") }.ask("hi", null, null, null, null, false) {} }
    }

    @Test fun askSendsThePhotoOnlyWhenThereIsOneAndShowsTheServersReason() = runTest {
        val ok = api { respond(ByteReadChannel(""), HttpStatusCode.OK) }
        ok.ask("what is this", "data:image/jpeg;base64,AAAA", null, null, null, false) {}
        ok.ask("no photo", null, null, null, null, false) {}
        assertEquals(Json.parseToJsonElement("""{"message":"what is this","image":"data:image/jpeg;base64,AAAA"}"""), body(0))
        assertEquals(Json.parseToJsonElement("""{"message":"no photo"}"""), body(1))
        failsWith("Photo search is not available") { api { respond("""{"error":"Photo search is not available right now."}""", HttpStatusCode.ServiceUnavailable) }.ask("x", "data:image/jpeg;base64,AAAA", null, null, null, false) {} }
    }

    @Test fun askSendsTheChatScreenAndChoices() = runTest {
        api { respond(ByteReadChannel(""), HttpStatusCode.OK) }.ask("hi", null, "c1", "order", ScreenContext("s1", "V1"), true) {}
        assertEquals(Json.parseToJsonElement("""{"message":"hi","chat_id":"c1","page":"order","store_id":"s1","screen_changed":true,"vendor_no":"V1"}"""), body())
    }

    private val measured = """{"measure":{"subject":"shelf","width_mm":910,"height_mm":1800,"depth_mm":null,"confidence":"medium","uncertainty_pct":15,"reference":"a door","warnings":[]}}"""

    @Test fun measureSendsThePhotoAndReturnsTheMeasurement() = runTest {
        val m = api { respond(measured) }.measure("data:image/jpeg;base64,AAAA")
        assertEquals(listOf("shelf", 910.0, 1800.0, null, "medium", 15.0, "a door"), listOf(m.subject, m.widthMm, m.heightMm, m.depthMm, m.confidence, m.uncertaintyPct, m.reference))
        assertEquals(Json.parseToJsonElement("""{"measure":true,"image":"data:image/jpeg;base64,AAAA"}"""), body())
    }

    @Test fun measureRepliesBecomePlainMessages() = runTest {
        val err = """{"error":"Measuring is not available right now. Use a tape measure."}"""
        failsWith("Too many") { api { respond(err, HttpStatusCode.TooManyRequests) }.measure("x") }
        failsWith("not switched on") { api { respond(err, HttpStatusCode.Forbidden) }.measure("x") }
        failsWith("Use a tape measure") { api { respond(err, HttpStatusCode.ServiceUnavailable) }.measure("x") }
        failsWith("needs a connection") { api { throw java.io.IOException("boom") }.measure("x") }
        failsWith("could not be measured") { api { respond("{}") }.measure("x") }
    }

    @Test fun signedOutAsksToSignInWithoutAnyRequest() = runTest {
        failsWith("sign in") { api(null) { respond("{}") }.measure("x") }
        assertTrue(seen.isEmpty())
    }

    @Test fun transcribeReturnsTheWordsOrAPlainMessage() = runTest {
        assertEquals("What were sales?", api { respond("""{"text":"What were sales?"}""") }.transcribe(Audio("AAAA", "m4a")))
        assertEquals(Json.parseToJsonElement("""{"audio":{"data":"AAAA","format":"m4a"}}"""), body())
        failsWith("did not catch that") { api { respond("""{"text":""}""") }.transcribe(Audio("AAAA", "m4a")) }
    }
}
