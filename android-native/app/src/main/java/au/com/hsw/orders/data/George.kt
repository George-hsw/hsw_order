package au.com.hsw.orders.data

import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.domain.ChatSummary
import au.com.hsw.orders.domain.Computed
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.DraftDeps
import au.com.hsw.orders.domain.ExistingLine
import au.com.hsw.orders.domain.GeorgeEvent
import au.com.hsw.orders.domain.GeorgeStart
import au.com.hsw.orders.domain.LineInput
import au.com.hsw.orders.domain.MAX_CHATS
import au.com.hsw.orders.domain.Measured
import au.com.hsw.orders.domain.QUOTE_PRICE_LIST
import au.com.hsw.orders.domain.QuoteContext
import au.com.hsw.orders.domain.QuoteInput
import au.com.hsw.orders.domain.QuoteStore
import au.com.hsw.orders.domain.DEFAULT_SETTINGS
import au.com.hsw.orders.domain.StoredTurn
import au.com.hsw.orders.domain.checkReminder
import au.com.hsw.orders.domain.georgeJson
import au.com.hsw.orders.domain.measuredOf
import au.com.hsw.orders.domain.parseSse
import au.com.hsw.orders.domain.reminderText
import au.com.hsw.orders.domain.startOf
import au.com.hsw.orders.domain.storedTurns
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.preparePost
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsChannel
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import io.ktor.utils.io.readAvailable
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** A recording of a spoken question, as base64, with the name the speech service knows its format by. */
data class Audio(val data: String, val format: String)
/** What is chosen on the screen behind George: the store, and on Order the vendor. Only a hint: the server checks it. */
data class ScreenContext(val storeId: String? = null, val vendor: String? = null)

private const val FAILED = "George could not answer. Please try again."

/**
 * The ai-chat edge function, as the web's src/lib/ai/chat.ts calls it: the person's own token, the same request bodies, the same plain messages
 * for each refusal, and the answer read as server-sent events while it streams. Kept apart from Supabase so it can be tested with a fake server.
 */
class GeorgeApi(private val http: HttpClient, private val url: String, private val anonKey: String, private val token: suspend () -> String?) {
    private fun HttpRequestBuilder.common(t: String, body: JsonObject) {
        header("authorization", "Bearer $t")
        if (anonKey.isNotEmpty()) header("apikey", anonKey)
        contentType(ContentType.Application.Json); setBody(body.toString())
    }

    private suspend fun errorOf(r: HttpResponse): String =
        runCatching { (georgeJson.parseToJsonElement(r.bodyAsText()) as? JsonObject)?.get("error")?.let { (it as? JsonPrimitive)?.content } }.getOrNull() ?: FAILED

    private suspend fun json(r: HttpResponse): JsonObject? = runCatching { georgeJson.parseToJsonElement(r.bodyAsText()) as? JsonObject }.getOrNull()

    /** null means George is not switched on for this person (or they are signed out, or it cannot be reached): the launcher stays hidden. */
    suspend fun loadChips(page: String?): GeorgeStart? {
        val t = token() ?: return null
        return try {
            val r = http.post(url) { common(t, buildJsonObject { put("suggestions", true); if (page != null) put("page", page) }) }
            if (!r.status.isSuccess()) null else json(r)?.let(::startOf)
        } catch (e: Exception) { if (e is CancellationException) throw e; null }
    }

    /** Streams one answer. Throws only for a failed request; guardrail and error events arrive as events. */
    /** speakTurn: talk mode. The answer is also said aloud in this same reply (Speech events after the answer), so no second request is made for the voice. */
    suspend fun ask(message: String, image: String?, chatId: String?, page: String?, screen: ScreenContext?, changed: Boolean, speakTurn: Int? = null, onEvent: suspend (GeorgeEvent) -> Unit) {
        val t = token() ?: throw FunctionError("Please sign in again.")
        // Only the chat's id travels: the server reads the earlier questions itself, from the person's own stored chat.
        val body = buildJsonObject {
            put("message", message)
            image?.let { put("image", it) }
            chatId?.let { put("chat_id", it) }
            page?.let { put("page", it) }
            screen?.storeId?.takeIf { it.isNotEmpty() }?.let { put("store_id", it); if (changed) put("screen_changed", true) }
            screen?.vendor?.takeIf { it.isNotEmpty() }?.let { put("vendor_no", it) }
            speakTurn?.let { put("speak", buildJsonObject { put("voice", "george"); put("turn", it) }) }
        }
        val call = try { http.preparePost(url) { common(t, body) } } catch (e: Exception) { if (e is CancellationException) throw e; throw FunctionError(FAILED) }
        try {
            call.execute { r ->
                if (!r.status.isSuccess()) throw FunctionError(when (r.status.value) {
                    429 -> "Too many questions. Wait a moment."
                    503 -> errorOf(r)
                    403 -> "George is not switched on for you."
                    else -> FAILED
                })
                val ch = r.bodyAsChannel()
                val decoder = Charsets.UTF_8.newDecoder()
                val bytes = ByteBuffer.allocate(16_384); val chars = CharBuffer.allocate(16_384); val chunk = ByteArray(8_192)
                var buf = ""
                while (true) {
                    val n = ch.readAvailable(chunk, 0, chunk.size)
                    if (n < 0) break
                    if (n == 0) continue
                    bytes.put(chunk, 0, n); bytes.flip()
                    decoder.decode(bytes, chars, false); chars.flip()
                    buf += chars.toString(); chars.clear(); bytes.compact() // a character split between two reads waits for the rest
                    val (events, rest) = parseSse(buf); buf = rest
                    events.forEach { onEvent(it) }
                }
            }
        } catch (e: FunctionError) { throw e } catch (e: Exception) { if (e is CancellationException) throw e; throw FunctionError(FAILED) }
    }

    /** A spoken question as words, for the person to check before sending. Throws with a plain message. */
    suspend fun transcribe(audio: Audio): String {
        val t = token() ?: throw FunctionError("Please sign in again.")
        val r = try { http.post(url) { common(t, buildJsonObject { put("audio", buildJsonObject { put("data", audio.data); put("format", audio.format) }) }) } }
        catch (e: Exception) { if (e is CancellationException) throw e; throw FunctionError("Voice needs a connection. Check it, or type your question.") }
        if (r.status.value == 429) throw FunctionError("Too many requests. Wait a moment.")
        if (r.status.value == 403) throw FunctionError("George is not switched on for you.")
        if (!r.status.isSuccess()) throw FunctionError(errorOf(r))
        val text = (json(r)?.get("text") as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (text.isNullOrEmpty()) throw FunctionError("I did not catch that. Try again, or type your question.")
        return text
    }

    /** An answer as a recording (mp3, base64). Throws when no natural voice can be had; the caller then uses the phone's own voice. */
    suspend fun speech(text: String, voice: String): String {
        val t = token() ?: throw FunctionError("Please sign in again.")
        val r = http.post(url) { common(t, buildJsonObject { put("speech", buildJsonObject { put("text", text); put("voice", voice) }) }) }
        val audio = if (r.status.isSuccess()) (json(r)?.get("audio") as? JsonPrimitive)?.takeIf { it.isString }?.content else null
        if (audio.isNullOrEmpty()) throw FunctionError("The voice is not available right now.")
        return audio
    }

    /** Sends one photo to be measured. The photo is shrunk on the phone first and is not kept by the server. Throws with a plain message. */
    suspend fun measure(image: String): Measured {
        val t = token() ?: throw FunctionError("Please sign in again.")
        val r = try { http.post(url) { common(t, buildJsonObject { put("measure", true); put("image", image) }) } }
        catch (e: Exception) { if (e is CancellationException) throw e; throw FunctionError("Measuring needs a connection. Check it and try again.") }
        if (r.status.value == 429) throw FunctionError("Too many requests. Wait a moment.")
        if (r.status.value == 403) throw FunctionError("George is not switched on for you.")
        if (!r.status.isSuccess()) throw FunctionError(errorOf(r))
        val m = json(r)?.get("measure") as? JsonObject ?: throw FunctionError("That could not be measured. Try again, or use a tape measure.")
        return measuredOf(m)
    }
}

/** A choice the person asked George to remember (ai_memory): how to group their sales reports and the period they cover. */
data class MemoryRow(val key: String, val value: String)
/** An open reminder, to be shown as a notification when it is due. */
data class OpenReminder(val id: String, val text: String, val dueAt: Instant)

/**
 * Everything George reads and writes as the signed-in person, with the same tables, functions and edge function as the web app: ai_ok,
 * ai-chat, ai_sessions (earlier chats), ai_feedback, ai_memory, ai_reminders, ai_drafts, and, only when the person taps Add or Save, the Order
 * screen's open_order and save_line and the Quote screen's next_doc_number and documents. Row Level Security limits each to the person's own.
 */
@Singleton
class GeorgeRepository @Inject constructor(private val client: SupabaseClient, private val orders: OrdersRepository, private val quotes: QuoteRepository, private val items: ItemsRepository) {
    // An answer can take a while between steps (the model is thinking), so the read limit is long; the web's fetch has none.
    private val http by lazy { HttpClient(OkHttp) { engine { config { readTimeout(120, TimeUnit.SECONDS); writeTimeout(60, TimeUnit.SECONDS) } }; sendStaffSession() } }
    val api by lazy { GeorgeApi(http, "${BuildConfig.SUPABASE_URL}/functions/v1/ai-chat", BuildConfig.SUPABASE_ANON_KEY) { client.auth.currentSessionOrNull()?.accessToken } }

    /** Asks the database first (a cheap call): only people the assistant is switched on for wake the assistant function at all. */
    suspend fun aiOk(): Boolean = try { client.postgrest.rpc("ai_ok").decodeAs<Boolean>() } catch (e: Exception) { if (e is CancellationException) throw e; false }

    // ---------- Earlier chats (history.ts) ----------

    suspend fun listChats(): List<ChatSummary> = try {
        val r = client.from("ai_sessions").select(Columns.raw("id,title,updated_at")) { order("updated_at", Order.DESCENDING); limit(MAX_CHATS.toLong()) }
        (lenient.parseToJsonElement(r.data) as? JsonArray)?.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            val id = (o["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
            ChatSummary(id, o.str("title") ?: "", o.str("updated_at") ?: "")
        } ?: emptyList()
    } catch (e: Exception) { if (e is CancellationException) throw e; emptyList() }

    /** The turns of one chat, or null when it could not be opened (gone, or not theirs). */
    suspend fun openChat(id: String): List<StoredTurn>? = try {
        val r = client.from("ai_sessions").select(Columns.raw("turns")) { filter { eq("id", id) } }
        storedTurns((lenient.parseToJsonElement(r.data) as? JsonArray)?.firstOrNull()?.jsonObject?.get("turns"))
    } catch (e: Exception) { if (e is CancellationException) throw e; null }

    suspend fun deleteChat(id: String): Boolean = try { client.from("ai_sessions").delete { filter { eq("id", id) } }; true } catch (e: Exception) { if (e is CancellationException) throw e; false }

    /** A thumbs-down also sends the question and answer to be reviewed; a thumbs-up sends only the rating. False when it could not be saved. */
    suspend fun feedback(trace: String, rating: Int, question: String? = null, answer: String? = null): Boolean = try {
        client.from("ai_feedback").insert(buildJsonObject {
            put("trace_id", trace); put("rating", rating)
            if (question != null && answer != null) { put("question", question.take(500)); put("answer", answer.take(2000)) }
        })
        true
    } catch (e: Exception) { if (e is CancellationException) throw e; false }

    // ---------- What George remembers (GeorgeMemory) ----------

    suspend fun memory(): List<MemoryRow> = try {
        client.from("ai_memory").select(Columns.raw("key,value")) { order("key", Order.ASCENDING) }.let { r ->
            (lenient.parseToJsonElement(r.data) as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let { o -> MemoryRow(o.str("key") ?: return@mapNotNull null, o.str("value") ?: "") } } ?: emptyList()
        }
    } catch (e: Exception) { if (e is CancellationException) throw e; emptyList() }

    suspend fun changeMemory(key: String, value: String): Boolean = try {
        client.from("ai_memory").update(buildJsonObject { put("value", value); put("updated_at", Instant.now().toString()) }) { filter { eq("key", key) } }; true
    } catch (e: Exception) { if (e is CancellationException) throw e; false }

    suspend fun forgetMemory(key: String): Boolean = try { client.from("ai_memory").delete { filter { eq("key", key) } }; true } catch (e: Exception) { if (e is CancellationException) throw e; false }

    // ---------- Reminders (reminders.ts) ----------

    /** Saves as the person: only the words and the moment are sent, the user comes from sign-in. Returns "" when saved, else why not. */
    suspend fun saveReminder(text: String, due: Instant): String {
        val why = checkReminder(text, due.toEpochMilli())
        if (why.isNotEmpty()) return why
        return try {
            client.from("ai_reminders").insert(buildJsonObject { put("text", reminderText(text)); put("due_at", due.toString()) }); ""
        } catch (e: PostgrestRestException) { e.error.ifBlank { "Could not save the reminder. Try again." } } catch (e: Exception) { if (e is CancellationException) throw e; "Could not save the reminder. Try again." }
    }

    /** The person's open reminders, earliest first, to show each as a notification when it falls due. */
    suspend fun openReminders(): List<OpenReminder>? = try {
        val r = client.from("ai_reminders").select(Columns.raw("id,text,due_at")) { filter { exact("done_at", null) }; order("due_at", Order.ASCENDING); limit(100) }
        (lenient.parseToJsonElement(r.data) as? JsonArray)?.mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            OpenReminder(o.str("id") ?: return@mapNotNull null, o.str("text") ?: "", au.com.hsw.orders.domain.parseInstant(o.str("due_at")) ?: return@mapNotNull null)
        }
    } catch (e: Exception) { if (e is CancellationException) throw e; null }

    suspend fun finishReminder(id: String): Boolean = try {
        client.from("ai_reminders").update(buildJsonObject { put("done_at", Instant.now().toString()) }) { filter { eq("id", id) } }; true
    } catch (e: Exception) { if (e is CancellationException) throw e; false }

    // ---------- A draft order (GeorgeDraft) ----------

    /** Marks the draft as used or discarded. Never lets a failure here undo what the person did. */
    suspend fun markDraft(id: String, status: String) {
        try { client.from("ai_drafts").update(buildJsonObject { put("status", status); put("decided_at", Instant.now().toString()) }) { filter { eq("id", id) } } }
        catch (e: Exception) { if (e is CancellationException) throw e }
    }

    val draftDeps = object : DraftDeps {
        override suspend fun openOrder(storeId: String, vendor: String): Pair<String, List<ExistingLine>> =
            orders.openOrder(storeId, vendor).let { d -> d.order.id to d.lines.map { ExistingLine(it.itemCode, it.qty, it.revision) } }
        override suspend fun saveLine(orderId: String, item: ItemRow, qty: Int, unitCost: Double, baseRevision: Int) {
            try { orders.saveLine(orderId, LineInput(item, qty, unitCost), baseRevision) }
            catch (e: ConflictException) { throw e } catch (e: Exception) { if (e is CancellationException) throw e; throw Exception(e.plain("could not be saved")) }
        }
        override suspend fun items(codes: List<String>): List<ItemRow> = client.from("items").select { filter { isIn("code", codes) } }.rows()
        override suspend fun costs(storeId: String, codes: List<String>): Map<String, Double> =
            client.from("store_stock").select(Columns.raw("item_code,store_cost")) { filter { eq("store_id", storeId); isIn("item_code", codes) } }
                .let { r -> (lenient.parseToJsonElement(r.data) as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let { o -> (o.str("item_code") ?: return@mapNotNull null) to o.num("store_cost") } }?.toMap() ?: emptyMap() }
        override fun isConflict(e: Exception) = e is ConflictException
    }

    // ---------- A quote or customer order made by chatting (quoteContext.ts, quoteSave.ts) ----------

    /** The stores this person may use (Row Level Security decides) and the published price list, as the Quote screen gets them. */
    suspend fun quoteContext(): Pair<QuoteContext, Map<String, String>> {
        val rows = client.from("stores").select { filter { eq("active", true) }; order("name", Order.ASCENDING) }.rows<StoreDetails>()
        val offers = items.liveOffers() // today's LS offers, as the Quote screen prices with
        val ctx = QuoteContext(QUOTE_PRICE_LIST.map { p -> offers[p.code]?.let { p.copy(offers = it) } ?: p }, rows.map { QuoteStore(it.name, it.address, it.suburb, it.phone, it.code, it.email ?: "") }) { name ->
            val r = rows.firstOrNull { it.name == name }
            DEFAULT_SETTINGS.copy(legalName = r?.legalName ?: "", abn = r?.abn ?: "", bankName = r?.bankName ?: "", bsb = r?.bsb ?: "", account = r?.account ?: "")
        }
        return ctx to rows.associate { it.name to it.id }
    }

    /** Saves a NEW document: takes the store's next number, works the totals out again with it, and writes it as the signed-in person. Returns its number. */
    suspend fun saveNewDocument(quote: QuoteInput, storeId: String, compute: (QuoteInput) -> Computed): String {
        val who = client.auth.currentUserOrNull()?.email ?: throw QuoteError("Sign in again, then save.")
        val number = try { quotes.nextDocNumber(storeId) } catch (e: QuoteError) { throw e } catch (e: Exception) { if (e is CancellationException) throw e; throw QuoteError(e.plain("Could not get the next number.")) }
        val numbered = quote.copy(number = number)
        val c = compute(numbered)
        if (c.problems.isNotEmpty()) throw QuoteError(c.problems.joinToString(". "))
        quotes.save(null, documentRow(numbered, c, number, storeId, who), quote.docType == DocType.ORDER, null, c.docNumber, again = "Tap Save again.")
        return c.docNumber
    }
}
