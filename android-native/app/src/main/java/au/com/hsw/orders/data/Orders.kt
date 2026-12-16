package au.com.hsw.orders.data

import au.com.hsw.orders.domain.LineInput
import au.com.hsw.orders.domain.OrderNeed
import au.com.hsw.orders.domain.promoToday
import au.com.hsw.orders.domain.VendorOption
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.result.PostgrestResult
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

// ---------- Models (the web app's src/lib/supabase.ts) ----------

object OrderStatus {
    const val OPEN = "open"
    const val COPIED = "copied"
    const val ORDERED = "ordered"
    val LABEL = mapOf(OPEN to "Open", COPIED to "Copied", ORDERED to "Ordered in LS")
}

@Serializable
data class OrderRow(
    val id: String,
    @SerialName("store_id") val storeId: String,
    @SerialName("vendor_no") val vendorNo: String,
    val status: String = OrderStatus.OPEN,
    @SerialName("nav_ref") val navRef: String? = null,
    @SerialName("created_by") val createdBy: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("copied_at") val copiedAt: String? = null,
    @SerialName("ordered_at") val orderedAt: String? = null,
    @SerialName("received_at") val receivedAt: String? = null,
    @SerialName("received_by") val receivedBy: String? = null,
)

/** An order with its line totals and store name (the order_summaries view). */
@Serializable
data class OrderSummary(
    val id: String,
    @SerialName("store_id") val storeId: String,
    @SerialName("vendor_no") val vendorNo: String,
    val status: String = OrderStatus.OPEN,
    @SerialName("nav_ref") val navRef: String? = null,
    @SerialName("created_by") val createdBy: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("copied_at") val copiedAt: String? = null,
    @SerialName("received_at") val receivedAt: String? = null,
    @SerialName("received_by") val receivedBy: String? = null,
    @SerialName("store_name") val storeName: String = "",
    val lines: Int = 0,
    val units: Int = 0,
    val cost: Double = 0.0,
)

@Serializable
data class OrderLine(
    val id: String,
    @SerialName("order_id") val orderId: String,
    @SerialName("item_code") val itemCode: String,
    val qty: Int,
    @SerialName("unit_cost") val unitCost: Double = 0.0,
    @SerialName("vendor_no") val vendorNo: String? = null,
    val division: String? = null,
    @SerialName("vendor_item_no") val vendorItemNo: String? = null,
    val uom: String? = null,
    val description: String = "",
    @SerialName("qty_received") val qtyReceived: Int? = null,
    val revision: Int = 1,
    @SerialName("updated_by") val updatedBy: String? = null,
    @SerialName("updated_at") val updatedAt: String = "",
)

/** An item a store has chosen not to order. */
data class BlockedItem(val itemCode: String, val description: String, val vendorNo: String?, val reason: String, val blockedBy: String?, val blockedAt: String)

/** The vendors a store orders from. syncedAt: when its stock was last read from NAV (the last successful sync). */
data class VendorList(val options: List<VendorOption>, val syncedAt: String?)

data class OrderData(val order: OrderRow, val lines: List<OrderLine>)

/** Thrown when someone else changed the same line since this screen loaded it. `current` is their line, or null when they removed it. */
class ConflictException(val current: OrderLine?) : Exception("Someone else changed this line.")

/** Reads what the database returns, whatever extra columns it has, and numbers that come back as text. */
internal val lenient = Json { ignoreUnknownKeys = true; isLenient = true; coerceInputValues = true }

internal inline fun <reified T> PostgrestResult.rows(): List<T> = lenient.decodeFromString(data)

private const val PAGE = 1000L // Supabase returns at most 1,000 rows a request
private const val AT_ONCE = 5 // pages requested together

/**
 * Reads every row of a query, a page at a time (the web app's readAll). The first page also asks for the total, then the rest are read
 * a few at a time. The query must be ordered so pages never overlap.
 */
internal suspend fun readAll(page: suspend (from: Long, to: Long, count: Boolean) -> PostgrestResult): List<JsonElement> = coroutineScope {
    val first = page(0, PAGE - 1, true)
    val rows = (lenient.parseToJsonElement(first.data) as JsonArray).toMutableList()
    val total = first.countOrNull() ?: rows.size.toLong()
    if (rows.size < PAGE || total <= PAGE) return@coroutineScope rows
    val starts = generateSequence(PAGE) { it + PAGE }.takeWhile { it < total }.toList()
    for (batch in starts.chunked(AT_ONCE)) {
        batch.map { from -> async { page(from, from + PAGE - 1, false) } }.awaitAll()
            .forEach { rows.addAll(lenient.parseToJsonElement(it.data) as JsonArray) }
    }
    rows
}

internal const val ITEM_COLUMNS_FULL = "code,description,vendor_no,vendor_item_no,barcode,division,category,status,price,sales_uom,base_uom,blocked,exclude_from_replen,promotion"
internal const val STOCK_COLUMNS_FULL = "store_id,item_code,inventory,qty_on_po,transfer_in,unavailable,qty_sold_not_posted,moq,store_cost,cost_promo_until,normal_cost,sales_qty,vendor_no,po_blocked,synced_at"
private const val LINE_COLUMNS = "id,order_id,item_code,qty,unit_cost,vendor_no,division,vendor_item_no,uom,description,qty_received,revision,updated_by,updated_at"
private const val SUMMARY_COLUMNS = "id,store_id,vendor_no,status,nav_ref,created_by,created_at,copied_at,received_at,received_by,store_name,lines,units,cost"

/** Orders, their lines and the vendor lists, with the same tables and functions as the web app's supabaseApi.ts. */
@Singleton
class OrdersRepository @Inject constructor(private val client: SupabaseClient, private val persist: Persist) {
    // A vendor's range changes only when the nightly sync runs. So it is kept in memory for a few minutes, and on the device for as long as
    // the store's last sync is the one it was read after.
    private data class RangeHit(val at: Long, val sync: String?, val products: List<Product>)
    private val rangeCache = HashMap<String, RangeHit>()
    private val lastSync = HashMap<String, String>() // each store's latest sync time, learned when the vendor list loads
    private val products = ListSerializer(Product.serializer())

    suspend fun orderLines(orderId: String): List<OrderLine> = readAll { from, to, count ->
        client.from("order_lines").select(Columns.raw(LINE_COLUMNS)) {
            if (count) count(Count.EXACT)
            filter { eq("order_id", orderId) }
            order("updated_at", Order.DESCENDING); order("id", Order.ASCENDING)
            range(from, to)
        }
    }.map { lenient.decodeFromJsonElement(it) }

    /** The vendor list for ordering: counts only items with a status that can be ordered, and when the store last synced. */
    suspend fun orderVendors(storeId: String): VendorList = vendorList("order_vendors", storeId)

    /** Every vendor the store holds items from, with its item counts (a rolling stock count chooses from these). */
    suspend fun vendors(storeId: String): VendorList = vendorList("store_vendors", storeId)

    private suspend fun vendorList(fn: String, storeId: String): VendorList = coroutineScope {
        val vendors = async { client.postgrest.rpc(fn, buildJsonObject { put("p_store", storeId) }).data }
        val sync = async {
            client.from("sync_runs").select(Columns.raw("finished_at")) {
                filter { eq("store_id", storeId); eq("ok", true); filterNot("finished_at", FilterOperator.IS, "null") }
                order("finished_at", Order.DESCENDING)
                limit(1)
            }.rows<JsonObject>()
        }
        val options = (lenient.parseToJsonElement(vendors.await()) as JsonArray).map {
            val o = it.jsonObject
            VendorOption(o.str("vendor_no").orEmpty(), o.num("items").toInt())
        }
        val syncedAt = sync.await().firstOrNull()?.str("finished_at")
        if (syncedAt != null) lastSync[storeId] = syncedAt
        VendorList(options, syncedAt)
    }

    /** One vendor's whole range at one store, with the store's stock: loaded when the vendor is chosen. */
    suspend fun range(storeId: String, vendor: String): List<Product> {
        val key = "$storeId|$vendor"
        val sync = lastSync[storeId]
        val hit = synchronized(rangeCache) { rangeCache[key] }
        if (hit != null && (System.currentTimeMillis() - hit.at < RANGE_TTL || (sync != null && hit.sync == sync))) return hit.products
        if (sync != null) {
            persist.get("range|$key", sync, products)?.let { saved -> synchronized(rangeCache) { rangeCache[key] = RangeHit(System.currentTimeMillis(), sync, saved) }; return saved }
        }
        val rows = readAll { from, to, count ->
            client.from("store_stock").select(Columns.raw("$STOCK_COLUMNS_FULL,items!inner($ITEM_COLUMNS_FULL)")) {
                if (count) count(Count.EXACT)
                filter { eq("store_id", storeId); eq("vendor_no", vendor) }
                order("item_code", Order.ASCENDING)
                range(from, to)
            }
        }
        val list = rows.map { r ->
            val o = r.jsonObject
            Product(lenient.decodeFromJsonElement<ItemRow>(o.getValue("items")), lenient.decodeFromJsonElement<StockRow>(JsonObject(o - "items")))
        }
        synchronized(rangeCache) { rangeCache[key] = RangeHit(System.currentTimeMillis(), sync, list) }
        if (sync != null) persist.set("range|$key", sync, products, list)
        return list
    }

    /** Every item at the store whose purchase cost is a promotion still running today (the Promo tab). Read live, never kept. */
    suspend fun promoItems(storeId: String): List<Product> {
        val today = promoToday()
        val rows = readAll { from, to, count ->
            client.from("store_stock").select(Columns.raw("$STOCK_COLUMNS_FULL,items!inner($ITEM_COLUMNS_FULL)")) {
                if (count) count(Count.EXACT)
                filter {
                    eq("store_id", storeId); gte("cost_promo_until", today); gt("store_cost", 0); filterNot("vendor_no", FilterOperator.IS, "null")
                }
                order("vendor_no", Order.ASCENDING); order("item_code", Order.ASCENDING)
                range(from, to)
            }
        }
        return rows.map { r ->
            val o = r.jsonObject
            Product(lenient.decodeFromJsonElement<ItemRow>(o.getValue("items")), lenient.decodeFromJsonElement<StockRow>(JsonObject(o - "items")))
        }
    }

    /** Blocking or unblocking changes what the order lists show. */
    fun forgetRanges() = synchronized(rangeCache) { rangeCache.clear() }

    /** The store's current order for one vendor if one has been started (open or copied). Reading it never creates one. */
    suspend fun findOrder(storeId: String, vendor: String): OrderData? {
        val order = client.from("orders").select(Columns.raw("id,store_id,vendor_no,status,nav_ref,created_by,created_at,copied_at,ordered_at,received_at,received_by")) {
            filter { eq("store_id", storeId); eq("vendor_no", vendor); neq("status", OrderStatus.ORDERED) }
        }.rows<OrderRow>().firstOrNull() ?: return null
        return OrderData(order, orderLines(order.id))
    }

    /** Starts the store's order for one vendor, or returns the one already there. Called when the first line is saved. */
    suspend fun openOrder(storeId: String, vendor: String): OrderData {
        val r = client.postgrest.rpc("open_order", buildJsonObject { put("p_store", storeId); put("p_vendor", vendor) })
        val order = lenient.decodeFromString<OrderRow>(r.data)
        return OrderData(order, orderLines(order.id))
    }

    /** Every unfinished order for the store with at least one line, one per vendor: what is on hold. */
    suspend fun drafts(storeId: String): List<OrderSummary> = client.from("order_summaries").select(Columns.raw(SUMMARY_COLUMNS)) {
        filter { eq("store_id", storeId); neq("status", OrderStatus.ORDERED) }
        order("vendor_no", Order.ASCENDING)
    }.rows<OrderSummary>().filter { it.lines > 0 } // an order with no lines is not an order yet, so it is not listed

    /** Set an item's line to an absolute quantity (0 removes it). baseRevision is the revision this screen last saw (0 = no line yet). */
    suspend fun saveLine(orderId: String, input: LineInput, baseRevision: Int): List<OrderLine> {
        val item = input.item
        val r = client.postgrest.rpc("save_line", buildJsonObject {
            put("p_order", orderId); put("p_item", item.code); put("p_qty", input.qty); put("p_base", baseRevision); put("p_unit_cost", input.unitCost)
            put("p_division", item.division); put("p_description", item.description) // the line's vendor is its order's vendor, set in the database
            put("p_vendor_item", item.vendorItemNo); put("p_uom", item.baseUom ?: item.salesUom)
        })
        val result = lenient.parseToJsonElement(r.data).jsonObject
        if (result.str("status") == "conflict") {
            val current = result["current"]?.takeIf { it !is JsonNull }?.let { lenient.decodeFromJsonElement<OrderLine>(it) }
            throw ConflictException(current)
        }
        return orderLines(orderId)
    }

    /**
     * The order's lines whenever any device changes them. Any change reloads the whole set, so the screen never shows a half-applied state,
     * and so does the channel joining again after a dropped connection.
     */
    fun watchLines(orderId: String): Flow<List<OrderLine>> = channelFlow {
        val channel = client.channel("order-lines-$orderId-${Random.nextInt(1_000_000)}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "order_lines"
            filter("order_id", FilterOperator.EQ, orderId)
        }
        fun reload() = launch { runCatching { orderLines(orderId) }.onSuccess { send(it) } } // the next change or reconnect tries again
        launch { changes.collect { reload() } }
        launch { channel.status.collect { if (it == RealtimeChannel.Status.SUBSCRIBED) reload() } }
        try {
            channel.subscribe()
            awaitCancellation()
        } finally {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    suspend fun setStatus(orderId: String, status: String, navRef: String? = null): OrderRow {
        val r = client.postgrest.rpc("set_order_status", buildJsonObject { put("p_order", orderId); put("p_status", status); put("p_nav_ref", navRef) })
        return lenient.decodeFromString(r.data)
    }

    /** Deletes an order that has not been ordered in NAV (open or copied). Its lines go with it. */
    suspend fun deleteOrder(orderId: String) { client.postgrest.rpc("delete_order", buildJsonObject { put("p_order", orderId) }) }

    /** Marks an ordered order as received. With no lines given, every line counts as fully received. */
    suspend fun receiveOrder(orderId: String, note: String = "") {
        client.postgrest.rpc("receive_order", buildJsonObject { put("p_order", orderId); put("p_lines", buildJsonArray { }); put("p_note", note) })
    }

    /** Every order for these stores, newest first. An open order with no lines is not listed. */
    suspend fun listOrders(storeIds: List<String>): List<OrderSummary> {
        if (storeIds.isEmpty()) return emptyList()
        return readAll { from, to, count ->
            client.from("order_summaries").select(Columns.raw(SUMMARY_COLUMNS)) {
                if (count) count(Count.EXACT)
                filter { isIn("store_id", storeIds) }
                order("created_at", Order.DESCENDING); order("id", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement<OrderSummary>(it) }.filter { it.status != OrderStatus.OPEN || it.lines > 0 }
    }

    /** What each vendor needs ordering at these stores, by the suggested-order rules. */
    suspend fun orderNeeds(storeIds: List<String>): List<OrderNeed> {
        if (storeIds.isEmpty()) return emptyList()
        val r = client.postgrest.rpc("order_needs", buildJsonObject { put("p_stores", buildJsonArray { storeIds.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) } }) })
        return r.rows()
    }

    private companion object { const val RANGE_TTL = 10 * 60 * 1000L }
}

internal fun JsonObject.str(key: String): String? = (this[key] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it !is JsonNull }?.content
internal fun JsonObject.num(key: String): Double = str(key)?.toDoubleOrNull() ?: 0.0
