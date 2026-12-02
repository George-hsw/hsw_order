package au.com.hsw.orders.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

// ---------- Models (the web app's src/lib/closures/api.ts) ----------

/**
 * A closure moves a closing store's stock (kind "closure"); a push sends chosen items to stores (kind "push"), from a sending store or from
 * none, when the stores are asked to order them. Status draft, sent or cancelled.
 */
@Serializable
data class ClosureRow(
    val id: String,
    @SerialName("closing_store_id") val closingStoreId: String? = null, // the closing store; for a push, the sending store, or none
    val kind: String = "closure",
    val name: String = "",
    val status: String = "draft",
    @SerialName("source_file") val sourceFile: String = "",
    @SerialName("created_by") val createdBy: String = "",
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("sent_at") val sentAt: String? = null,
)

@Serializable
data class ClosureLineRow(
    @SerialName("closure_id") val closureId: String = "",
    @SerialName("item_code") val itemCode: String,
    val qty: Int,
    val description: String = "",
    @SerialName("system_qty") val systemQty: Double? = null,
    @SerialName("unit_cost") val unitCost: Double = 0.0,
)

@Serializable
data class AllocRow(
    @SerialName("closure_id") val closureId: String = "",
    @SerialName("store_id") val storeId: String,
    @SerialName("item_code") val itemCode: String,
    val qty: Int = 0,
    @SerialName("suggested_qty") val suggestedQty: Int = 0,
)

/** One store's request: sent, then accepted (copied for NAV), received; or declined; or taken back (cancelled) by operations. */
@Serializable
data class RequestRow(
    val id: String,
    @SerialName("closure_id") val closureId: String = "",
    @SerialName("from_store_id") val fromStoreId: String? = null,
    @SerialName("from_store_name") val fromStoreName: String = "", // empty when there is no sending store: the store is asked to order the items
    @SerialName("to_store_id") val toStoreId: String = "",
    val round: Int = 1,
    val status: String = "sent",
    @SerialName("decline_reason") val declineReason: String = "",
    @SerialName("sent_at") val sentAt: String = "",
    @SerialName("sent_by") val sentBy: String = "",
    @SerialName("responded_at") val respondedAt: String? = null,
    @SerialName("responded_by") val respondedBy: String? = null,
    @SerialName("copied_at") val copiedAt: String? = null,
    @SerialName("received_at") val receivedAt: String? = null,
    @SerialName("received_by") val receivedBy: String? = null,
)

@Serializable
data class RequestLineRow(
    @SerialName("request_id") val requestId: String = "",
    @SerialName("item_code") val itemCode: String,
    val description: String = "",
    @SerialName("qty_requested") val qtyRequested: Int,
    @SerialName("qty_accepted") val qtyAccepted: Int? = null,
    @SerialName("unit_cost") val unitCost: Double = 0.0,
)

/** What a store could take of one item, worked out in the database. */
@Serializable
data class NeedRow(
    @SerialName("store_id") val storeId: String,
    @SerialName("item_code") val itemCode: String,
    val rate: Double = 0.0,
    val have: Double = 0.0,
    val wanted: Double = 0.0,
    val shortfall: Double = 0.0,
    val cost: Double = 0.0,
)

data class ClosureDetail(
    val closure: ClosureRow,
    val lines: List<ClosureLineRow>,
    val participants: List<String>, // store ids taking part
    val alloc: List<AllocRow>,
    val requests: List<RequestRow>,
    val requestLines: List<RequestLineRow>,
)

data class Incoming(val requests: List<RequestRow>, val lines: List<RequestLineRow>)

/** One row of a planner's quantities, as save_closure_alloc takes them. */
data class AllocSave(val storeId: String, val itemCode: String, val qty: Int, val suggestedQty: Int)

/** The database's own message is plain English (it was written for this), so it is shown as it is; anything else gets the screen's own words. */
fun Throwable.plain(fallback: String): String = (this as? PostgrestRestException)?.error?.takeIf { it.isNotBlank() } ?: fallback

private const val CHUNK = 1000 // lines saved per call
private const val NEED_CODES = 400 // item numbers asked about per call, so each stays well inside the database's time limit

private fun strings(list: List<String>) = JsonArray(list.map(::JsonPrimitive))

/** Stock transfers, pushes and holds, with the same tables and functions as the web app's supabaseClosures.ts. */
@Singleton
class ClosuresRepository @Inject constructor(private val client: SupabaseClient) {
    private suspend fun rpc(name: String, args: JsonObject) = client.postgrest.rpc(name, args)

    // ----- operations -----

    /** Every store by name and code, including one that has closed: the closing store is one of them. */
    suspend fun opsStores(): List<StoreRow> = client.from("stores_basic").select(Columns.raw("id,name,code,active")) { order("name", Order.ASCENDING) }.rows()

    /** Which of these item numbers are in the item list. */
    suspend fun knownCodes(codes: List<String>): Set<String> {
        val known = HashSet<String>()
        for (part in codes.distinct().chunked(200)) {
            client.from("items").select(Columns.raw("code")) { filter { isIn("code", part) } }.rows<JsonObject>().forEach { it.str("code")?.let(known::add) }
        }
        return known
    }

    /** The closing store's stock for these item numbers, to warn when the sheet holds more than the system says. */
    suspend fun opsStock(storeId: String, codes: List<String>): Map<String, Double> {
        val out = HashMap<String, Double>()
        for (part in codes.distinct().chunked(NEED_CODES)) {
            rpc("ops_store_stock", buildJsonObject { put("p_store", storeId); put("p_codes", strings(part)) }).rows<JsonObject>()
                .forEach { out[it.str("item_code").orEmpty()] = it.num("inventory") }
        }
        return out
    }

    /** Every request, newest first, so operations hears of each store's answer (the bell). */
    suspend fun opsRequests(): List<RequestRow> = readAll { from, to, count ->
        client.from("transfer_requests").select {
            if (count) count(Count.EXACT)
            order("sent_at", Order.DESCENDING); order("id", Order.ASCENDING)
            range(from, to)
        }
    }.map { lenient.decodeFromJsonElement(it) }

    suspend fun list(): List<ClosureRow> = client.from("closures").select { order("created_at", Order.DESCENDING) }.rows()

    /** The status of every request, to show how far each closure has got: (closure id, status). */
    suspend fun requestStatuses(): List<Pair<String, String>> = readAll { from, to, count ->
        client.from("transfer_requests").select(Columns.raw("id,closure_id,status")) {
            if (count) count(Count.EXACT)
            order("id", Order.ASCENDING)
            range(from, to)
        }
    }.map { val o = it.jsonObject; o.str("closure_id").orEmpty() to o.str("status").orEmpty() }

    suspend fun get(id: String): ClosureDetail = coroutineScope {
        val c = async { client.from("closures").select { filter { eq("id", id) } }.decodeSingle<ClosureRow>() }
        val lines = async {
            readAll { from, to, count ->
                client.from("closure_lines").select { if (count) count(Count.EXACT); filter { eq("closure_id", id) }; order("item_code", Order.ASCENDING); range(from, to) }
            }.map { lenient.decodeFromJsonElement<ClosureLineRow>(it) }
        }
        val stores = async { client.from("closure_stores").select(Columns.raw("store_id")) { filter { eq("closure_id", id) } }.rows<JsonObject>().map { it.str("store_id").orEmpty() } }
        val alloc = async {
            readAll { from, to, count ->
                client.from("closure_alloc").select {
                    if (count) count(Count.EXACT)
                    filter { eq("closure_id", id) }
                    order("store_id", Order.ASCENDING); order("item_code", Order.ASCENDING)
                    range(from, to)
                }
            }.map { lenient.decodeFromJsonElement<AllocRow>(it) }
        }
        val reqs = async { client.from("transfer_requests").select { filter { eq("closure_id", id) }; order("sent_at", Order.ASCENDING) }.rows<RequestRow>() }
        val requests = reqs.await()
        val requestLines = if (requests.isEmpty()) emptyList() else requestLines(requests.map { it.id })
        ClosureDetail(c.await(), lines.await(), stores.await(), alloc.await(), requests, requestLines)
    }

    private suspend fun requestLines(ids: List<String>): List<RequestLineRow> = readAll { from, to, count ->
        client.from("transfer_request_lines").select {
            if (count) count(Count.EXACT)
            filter { isIn("request_id", ids) }
            order("request_id", Order.ASCENDING); order("item_code", Order.ASCENDING)
            range(from, to)
        }
    }.map { lenient.decodeFromJsonElement(it) }

    suspend fun create(storeId: String?, name: String, file: String, kind: String): ClosureRow =
        lenient.decodeFromString(rpc("create_closure", buildJsonObject { put("p_store", storeId); put("p_name", name); put("p_file", file); put("p_kind", kind) }).data)

    /** Add, change or remove (quantity 0) one line of a draft by hand. */
    suspend fun setLine(id: String, code: String, qty: Int, description: String = "") {
        rpc("set_closure_line", buildJsonObject { put("p_closure", id); put("p_code", code); put("p_qty", qty); put("p_description", description) })
    }

    suspend fun addLines(id: String, lines: List<au.com.hsw.orders.domain.ClosureLine>, onProgress: (Int) -> Unit) {
        var done = 0
        for (part in lines.chunked(CHUNK)) {
            rpc("add_closure_lines", buildJsonObject {
                put("p_closure", id)
                put("p_lines", buildJsonArray { part.forEach { l -> add(buildJsonObject { put("code", l.code); put("qty", l.qty); put("description", l.description) }) } })
            })
            done += part.size
            onProgress(done)
        }
    }

    suspend fun setStores(id: String, stores: List<String>) {
        rpc("set_closure_stores", buildJsonObject { put("p_closure", id); put("p_stores", strings(stores)) })
    }

    suspend fun need(stores: List<String>, codes: List<String>, excludeClosure: String?): List<NeedRow> {
        val out = ArrayList<NeedRow>()
        for (part in codes.distinct().chunked(NEED_CODES)) {
            out += rpc("closure_need", buildJsonObject {
                put("p_stores", strings(stores)); put("p_items", strings(part))
                if (excludeClosure == null) put("p_exclude_closure", JsonNull) else put("p_exclude_closure", excludeClosure)
            }).rows<NeedRow>()
        }
        return out
    }

    suspend fun saveAlloc(id: String, rows: List<AllocSave>) {
        for (part in rows.chunked(CHUNK)) {
            rpc("save_closure_alloc", buildJsonObject {
                put("p_closure", id)
                put("p_rows", buildJsonArray { part.forEach { r -> add(buildJsonObject { put("store_id", r.storeId); put("item_code", r.itemCode); put("qty", r.qty); put("suggested_qty", r.suggestedQty) }) } })
            })
        }
    }

    suspend fun send(id: String) { rpc("send_closure", buildJsonObject { put("p_closure", id) }) }
    suspend fun cancelRequest(requestId: String) { rpc("cancel_request", buildJsonObject { put("p_request", requestId) }) }
    suspend fun deleteClosure(id: String) { rpc("delete_closure", buildJsonObject { put("p_closure", id) }) }

    /** Offers what is left over again, as new requests (the next round). Rows: (store id, item code, quantity). */
    suspend fun reoffer(id: String, rows: List<Triple<String, String, Int>>) {
        rpc("reoffer_lines", buildJsonObject {
            put("p_closure", id)
            put("p_rows", buildJsonArray { rows.forEach { (s, c, q) -> add(buildJsonObject { put("store_id", s); put("item_code", c); put("qty", q) }) } })
        })
    }

    // ----- holds: items a store must always have in stock -----

    /** Every hold at every store (operations). */
    suspend fun holds(): List<HoldRow> = readAll { from, to, count ->
        client.from("store_holds").select(Columns.raw("store_id,item_code,min_qty")) {
            if (count) count(Count.EXACT)
            order("store_id", Order.ASCENDING); order("item_code", Order.ASCENDING)
            range(from, to)
        }
    }.map { lenient.decodeFromJsonElement(it) }

    suspend fun setHold(stores: List<String>, code: String, minQty: Int) {
        rpc("set_store_holds", buildJsonObject { put("p_stores", strings(stores)); put("p_code", code); put("p_qty", minQty) })
    }

    suspend fun removeHold(storeId: String, code: String) {
        rpc("remove_store_hold", buildJsonObject { put("p_store", storeId); put("p_code", code) })
    }

    // ----- the receiving store -----

    suspend fun incoming(storeIds: List<String>): Incoming {
        if (storeIds.isEmpty()) return Incoming(emptyList(), emptyList())
        val reqs = readAll { from, to, count ->
            client.from("transfer_requests").select {
                if (count) count(Count.EXACT)
                filter { isIn("to_store_id", storeIds) }
                order("sent_at", Order.DESCENDING); order("id", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement<RequestRow>(it) }
        if (reqs.isEmpty()) return Incoming(emptyList(), emptyList())
        return Incoming(reqs, requestLines(reqs.map { it.id }))
    }

    /** A store's answer. `lines` null takes everything asked for. */
    suspend fun respond(requestId: String, accept: Boolean, reason: String) {
        rpc("respond_request", buildJsonObject { put("p_request", requestId); put("p_accept", accept); put("p_lines", JsonNull); put("p_reason", reason) })
    }

    suspend fun markCopied(requestId: String) { rpc("mark_request_copied", buildJsonObject { put("p_request", requestId) }) }
    suspend fun markReceived(requestId: String) { rpc("mark_request_received", buildJsonObject { put("p_request", requestId) }) }
}
