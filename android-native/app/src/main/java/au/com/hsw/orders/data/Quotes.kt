package au.com.hsw.orders.data

import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.domain.Computed
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.Fulfilment
import au.com.hsw.orders.domain.PaymentRow
import au.com.hsw.orders.domain.QuoteInput
import au.com.hsw.orders.domain.ReportDoc
import au.com.hsw.orders.domain.isoDate
import au.com.hsw.orders.domain.noPhotos
import au.com.hsw.orders.domain.normalise
import au.com.hsw.orders.domain.quoteJson
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

/** A store with the details printed on its quotes and invoices (the web's StoreRow). */
@Serializable
data class StoreDetails(
    val id: String, val name: String, val code: String = "", val address: String = "", val suburb: String = "", val phone: String = "",
    val email: String? = null, @SerialName("legal_name") val legalName: String = "", val abn: String = "",
    @SerialName("bank_name") val bankName: String = "", val bsb: String = "", val account: String = "", val active: Boolean = true,
)

/** A failure to show as it is: the message is already in the words the web uses. */
class QuoteError(message: String) : Exception(message)

/** What record-payment answered. */
data class PaymentResult(val balanceCents: Long, val emailedTo: String?, val warning: String)

/** What send-document answered. */
data class SendResult(val sentTo: String, val bcc: String?)

/** A change to the person's live draft, from another device (or the draft being finished there). */
sealed interface DraftEvent {
    data class Changed(val payload: QuoteInput, val source: String) : DraftEvent
    data object Removed : DraftEvent
    data object Joined : DraftEvent
}

/** The shared draft as it was read, with when it last changed. */
data class RemoteDraft(val payload: QuoteInput, val updatedAt: Instant?, val source: String)

/**
 * Quotes, customer orders, tax invoices and measurement records, with the same tables, functions and edge functions as the web app:
 * documents (with their payments), next_doc_number, the person's live draft (quote_drafts, shared by their devices), record-payment and
 * send-document.
 */
@Singleton
class QuoteRepository @Inject constructor(private val client: SupabaseClient) {
    private val http by lazy { HttpClient(OkHttp) { sendStaffSession() } } // the edge functions get x-staff-session; Photon never does

    /** The details of the stores this person works in, for the printed document. */
    suspend fun stores(ids: List<String>): List<StoreDetails> {
        if (ids.isEmpty()) return emptyList()
        return client.from("stores").select(Columns.raw("id,name,code,address,suburb,phone,email,legal_name,abn,bank_name,bsb,account,active")) {
            filter { isIn("id", ids) }
            order("name", Order.ASCENDING)
        }.rows<StoreDetails>().filter { it.active }
    }

    /** The store's next document number. Each call uses one up, as on the web. */
    suspend fun nextDocNumber(storeId: String): String {
        val r = client.postgrest.rpc("next_doc_number", buildJsonObject { put("p_store", storeId) })
        val n = (lenient.parseToJsonElement(r.data) as? JsonPrimitive)?.content?.takeIf { it != "null" }
        return n ?: throw QuoteError("Could not get the next number.")
    }

    /**
     * Saves the document: changes the saved one (id), or adds a new one. A new customer order starts at To order; an invoice made from a
     * quote names the quote, so the database moves its deposit across. Returns the id.
     */
    suspend fun save(id: String?, row: JsonObject, fulfilmentToOrder: Boolean, fromQuote: String?, docNumber: String, again: String = "Try saving again."): String {
        try {
            val r = if (id != null) client.from("documents").update(row) { select(Columns.raw("id")); filter { eq("id", id) } }
            else client.from("documents").insert(JsonObject(row + listOfNotNull(
                if (fulfilmentToOrder) "fulfilment" to JsonPrimitive(Fulfilment.ToOrder.key) else null,
                fromQuote?.let { "from_quote" to JsonPrimitive(it) },
            ))) { select(Columns.raw("id")) }
            val rows = lenient.parseToJsonElement(r.data) as? JsonArray
            // As the web's .single(): exactly one row back, or it did not save.
            if (rows?.size != 1) throw QuoteError("JSON object requested, multiple (or no) rows returned")
            return rows[0].jsonObject.str("id")!!
        } catch (e: PostgrestRestException) {
            throw QuoteError(if (e.code == "23505") "$docNumber already exists for this store. $again" else e.error)
        }
    }

    /** The payments recorded on a document. */
    suspend fun payments(documentId: String): List<PaymentRow> =
        (lenient.parseToJsonElement(client.from("payments").select(Columns.raw("amount_cents,kind,paid_on")) { filter { eq("document_id", documentId) } }.data) as JsonArray)
            .map { payment(it.jsonObject) }

    /**
     * The suppliers each customer order's items come from (the vendor at its store, else the item's own), by document id. For finding
     * customer orders by supplier.
     */
    suspend fun orderSuppliers(docs: List<DocRow>): Map<String, List<String>> {
        val codesOf = docs.associate { d -> d.id to (d.payload?.lines?.map { it.code.trim() }?.filter { it.isNotEmpty() }?.distinct() ?: emptyList()) }
        val codes = codesOf.values.flatten().distinct()
        val storeIds = docs.map { it.storeId }.distinct()
        val own = HashMap<String, String?>(); val at = HashMap<String, String?>()
        for (part in codes.chunked(150)) { // in batches, so a long list of items still fits in one request
            (lenient.parseToJsonElement(client.from("items").select(Columns.raw("code,vendor_no")) { filter { isIn("code", part) } }.data) as JsonArray)
                .forEach { e -> val o = e.jsonObject; own[o.str("code") ?: ""] = o.str("vendor_no") }
            (lenient.parseToJsonElement(client.from("store_stock").select(Columns.raw("store_id,item_code,vendor_no")) { filter { isIn("store_id", storeIds); isIn("item_code", part) } }.data) as JsonArray)
                .forEach { e -> val o = e.jsonObject; at[(o.str("store_id") ?: "") + "|" + (o.str("item_code") ?: "")] = o.str("vendor_no") }
        }
        return docs.associate { d -> d.id to au.com.hsw.orders.domain.suppliersOf(codesOf[d.id] ?: emptyList()) { code -> at[d.storeId + "|" + code] ?: own[code] } }
    }

    /** The latest 300 documents this person may see, newest first, with their store's name and payments. */
    suspend fun documents(): List<DocRow> = withContext(Dispatchers.Default) { // 300 payloads to decode: off the main thread
        (lenient.parseToJsonElement(client.from("documents").select(Columns.raw(
            "id,store_id,doc_type,doc_number,customer_name,total_cents,due_date,status,fulfilment,archived_at,created_by,created_at,payload,stores(name),payments(amount_cents,kind,paid_on)",
        )) { order("created_at", Order.DESCENDING); limit(300) }.data) as JsonArray).map { e ->
            val o = e.jsonObject
            DocRow(
                id = o.str("id")!!, storeId = o.str("store_id") ?: "", docType = o.str("doc_type") ?: DocType.QUOTE,
                fulfilment = Fulfilment.entries.firstOrNull { it.key == o.str("fulfilment") }, docNumber = o.str("doc_number") ?: "",
                customerName = o.str("customer_name") ?: "", totalCents = o.long("total_cents"), dueDate = o.str("due_date"),
                status = o.str("status") ?: "open", createdBy = o.str("created_by"), createdAt = o.str("created_at") ?: "",
                payload = (o["payload"] as? JsonObject)?.let { runCatching { normalise(quoteJson.decodeFromJsonElement(QuoteInput.serializer(), it)) }.getOrNull() },
                storeName = (o["stores"] as? JsonObject)?.str("name"),
                payments = (o["payments"] as? JsonArray)?.map { payment(it.jsonObject) } ?: emptyList(), archivedAt = o.str("archived_at"),
            )
        }
    }

    /** Deletes a document. Returns false when nothing was deleted (not allowed, or already gone). */
    suspend fun delete(id: String): Boolean =
        ((lenient.parseToJsonElement(client.from("documents").delete { select(Columns.raw("id")); filter { eq("id", id) } }.data) as? JsonArray)?.size ?: 0) > 0

    /** Moves a customer order on to its next step, marks an invoice ordered, or (null) takes an invoice back to not ordered. */
    suspend fun setFulfilment(id: String, to: Fulfilment?) {
        client.from("documents").update(buildJsonObject { put("fulfilment", to?.key?.let { JsonPrimitive(it) } ?: JsonNull) }) { filter { eq("id", id) } }
    }

    /** Puts an unpaid invoice away (or brings it back). It stays on record, out of the list and the reports. The database refuses a paid one. */
    suspend fun setArchived(id: String, archivedAt: String?) {
        client.from("documents").update(buildJsonObject { put("archived_at", archivedAt?.let { JsonPrimitive(it) } ?: JsonNull) }) { filter { eq("id", id) } }
    }

    /** Every document for the reports (the latest 5000), with its store and payments. */
    suspend fun reportDocs(): List<Pair<String, ReportDoc>> = withContext(Dispatchers.Default) { // up to 5000 rows: off the main thread
        (lenient.parseToJsonElement(client.from("documents").select(Columns.raw("store_id,created_by,doc_type,total_cents,status,created_at,payments(amount_cents)")) {
            filter { exact("archived_at", null) } // archived invoices are left out of every total
            order("created_at", Order.DESCENDING); limit(5000)
        }.data) as JsonArray).map { e ->
            val o = e.jsonObject
            (o.str("store_id") ?: "") to ReportDoc(
                o.str("created_by"), o.str("doc_type") ?: "", o.long("total_cents"), o.str("status") ?: "", o.str("created_at") ?: "",
                (o["payments"] as? JsonArray)?.map { it.jsonObject.long("amount_cents") } ?: emptyList(),
            )
        }
    }

    // ---------- The live draft, shared by the person's devices (migration 015_quote_drafts.sql) ----------

    /** This phone, so it can ignore its own changes coming back. */
    val source: String = UUID.randomUUID().toString()
    @Volatile private var quietUntil = 0L

    private fun uid() = client.auth.currentUserOrNull()?.id

    suspend fun readDraft(): RemoteDraft? {
        val id = uid() ?: return null
        val rows = lenient.parseToJsonElement(client.from("quote_drafts").select(Columns.raw("payload,updated_at,source")) { filter { eq("user_id", id) } }.data) as JsonArray
        val o = rows.firstOrNull()?.jsonObject ?: return null
        return RemoteDraft(draftPayload(o["payload"]), o.str("updated_at")?.let { runCatching { Instant.parse(it) }.getOrNull() ?: au.com.hsw.orders.domain.parseInstant(it) }, o.str("source") ?: "")
    }

    /** Sends this phone's draft (without photos, which stay on the device they were added on). */
    suspend fun pushDraft(q: QuoteInput) {
        val id = uid() ?: return
        client.from("quote_drafts").upsert(buildJsonObject {
            put("user_id", id); put("payload", quoteJson.encodeToJsonElement(QuoteInput.serializer(), noPhotos(q))); put("source", source)
            put("updated_at", Instant.now().toString())
        }) // The primary key decides the match, as the web's draftSync does: user_id today, (user_id, staff_key) once staff logins exist.
    }

    /** The draft is finished (saved as a document, or cleared on purpose): remove it for every device. */
    suspend fun clearDraft() {
        quietUntil = System.currentTimeMillis() + 4000
        val id = uid() ?: return
        client.from("quote_drafts").delete { filter { eq("user_id", id) } }
    }

    /** Changes to the draft made on the person's other devices, live. Joined is sent each time the channel (re)joins. */
    fun watchDraft(): Flow<DraftEvent> = channelFlow {
        val id = uid() ?: return@channelFlow
        val channel = client.channel("draft-$id-${Random.nextInt(1_000_000)}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "quote_drafts"
            filter("user_id", FilterOperator.EQ, id)
        }
        launch {
            changes.collect { a ->
                when (a) {
                    is PostgresAction.Delete -> if (System.currentTimeMillis() >= quietUntil) send(DraftEvent.Removed) // not our own delete
                    is PostgresAction.Insert -> if (a.record.str("source") != source) send(DraftEvent.Changed(draftPayload(a.record["payload"]), a.record.str("source") ?: ""))
                    is PostgresAction.Update -> if (a.record.str("source") != source) send(DraftEvent.Changed(draftPayload(a.record["payload"]), a.record.str("source") ?: ""))
                    else -> Unit
                }
            }
        }
        launch { channel.status.collect { if (it == RealtimeChannel.Status.SUBSCRIBED) send(DraftEvent.Joined) } }
        try {
            channel.subscribe()
            awaitCancellation()
        } finally {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    private fun draftPayload(e: JsonElement?): QuoteInput =
        normalise((e as? JsonObject)?.let { runCatching { quoteJson.decodeFromJsonElement(QuoteInput.serializer(), it) }.getOrNull() })

    // ---------- Edge functions ----------

    /** Records a deposit or payment (record-payment), which emails the store's managers. */
    suspend fun recordPayment(documentId: String, kind: String, amountCents: Long, paidOn: String, reference: String): PaymentResult {
        val o = invoke("record-payment", buildJsonObject {
            put("document_id", documentId); put("kind", kind); put("amount", amountCents / 100.0); put("paid_on", paidOn); put("reference", reference)
        }, "Could not record the payment.")
        return PaymentResult(o.long("balance_cents"), o.str("emailed_to"), o.str("warning") ?: "")
    }

    /** Emails the document with its PDF (send-document): to the customer with a copy to the store, or to the store only. */
    suspend fun sendDocument(documentId: String, to: String, toEmail: String, message: String, pdfBase64: String): SendResult {
        val o = invoke("send-document", buildJsonObject {
            put("document_id", documentId); put("to", to); put("to_email", toEmail); put("message", message); put("pdf_base64", pdfBase64)
        }, "The email could not be sent.")
        return SendResult(o.str("sent_to") ?: toEmail, o.str("bcc"))
    }

    /** supabase.functions.invoke: the function's own error message when it gives one, else the fallback. */
    private suspend fun invoke(name: String, body: JsonObject, fallback: String): JsonObject {
        val token = client.auth.currentSessionOrNull()?.accessToken ?: throw QuoteError(fallback)
        val res = try {
            http.post("${BuildConfig.SUPABASE_URL}/functions/v1/$name") {
                header("Authorization", "Bearer $token"); header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json); setBody(body.toString())
            }
        } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; throw QuoteError(fallback) }
        val o = runCatching { lenient.parseToJsonElement(res.bodyAsText()) as? JsonObject }.getOrNull()
        val err = o?.str("error")
        if (!res.status.isSuccess() || err != null || o == null) throw QuoteError(err ?: fallback)
        return o
    }

    // ---------- Address suggestions (Photon) ----------

    /** Photon's answer for an address search, as each result's properties. Empty when offline or it fails. */
    suspend fun photon(url: String): List<Map<String, String?>> = runCatching {
        val res = http.get(url)
        if (!res.status.isSuccess()) return@runCatching emptyList()
        ((lenient.parseToJsonElement(res.bodyAsText()) as JsonObject)["features"] as? JsonArray ?: JsonArray(emptyList())).mapNotNull { f ->
            (f.jsonObject["properties"] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content }
        }
    }.getOrElse { if (it is kotlinx.coroutines.CancellationException) throw it; emptyList() }

    private companion object {
        fun payment(o: JsonObject) = PaymentRow(o.long("amount_cents"), o.str("kind") ?: "payment", o.str("paid_on") ?: "")
        fun JsonObject.long(key: String): Long = (this[key] as? JsonPrimitive)?.let { it.longOrNull ?: it.content.toDoubleOrNull()?.toLong() } ?: 0L
    }
}

/** The row a quote, invoice or customer order is saved as (the web's documentRow in quoteSave.ts). */
fun documentRow(q: QuoteInput, c: Computed, number: String, storeId: String, email: String): JsonObject = buildJsonObject {
    put("store_id", storeId); put("doc_type", q.docType); put("doc_number", c.docNumber)
    put("customer_name", q.customer.name.trim())
    put("customer_email", q.customer.email.trim().ifEmpty { null })
    put("total_cents", c.totalCents)
    put("due_date", if (q.docType == DocType.INVOICE) isoDate(c.secondDate) else null)
    put("payload", quoteJson.encodeToJsonElement(QuoteInput.serializer(), q.copy(number = number)))
    put("created_by", email)
}
