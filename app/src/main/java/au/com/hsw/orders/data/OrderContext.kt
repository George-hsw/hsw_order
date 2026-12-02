package au.com.hsw.orders.data

import au.com.hsw.orders.domain.CustomerOrderNeed
import au.com.hsw.orders.domain.DEFAULT_COVER
import au.com.hsw.orders.domain.Fulfilment
import au.com.hsw.orders.domain.HISTORY_WEEKS
import au.com.hsw.orders.domain.NeedLine
import au.com.hsw.orders.domain.RateRow
import au.com.hsw.orders.domain.Rates
import au.com.hsw.orders.domain.codeLines
import au.com.hsw.orders.domain.ratesFrom
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

/** Operations says a store must always have at least this many of an item. */
@Serializable
data class HoldRow(@SerialName("store_id") val storeId: String, @SerialName("item_code") val itemCode: String, @SerialName("min_qty") val minQty: Double = 0.0)

/** One week of one item's sales at one store, for the item details. */
@Serializable
data class ItemWeek(
    val fy: Int, val week: Int, val qty: Double = 0.0, @SerialName("net_sales") val netSales: Double = 0.0,
    @SerialName("store_rank") val storeRank: Int? = null, @SerialName("business_rank") val businessRank: Int? = null,
    @SerialName("group_qty") val groupQty: Double = 0.0, @SerialName("stores_stocking") val storesStocking: Int = 0,
    @SerialName("potential_loss") val potentialLoss: Double = 0.0,
)

/**
 * Everything around an order that is not the order itself: the store's cover target and blocked items, customer orders waiting, what
 * operations asks for (holds and pushed items), and the sales the suggestions are worked from. The same reads as the web app.
 */
@Singleton
class OrderContextRepository @Inject constructor(private val client: SupabaseClient, private val persist: Persist, private val orders: OrdersRepository) {
    private data class RatesHit(val at: Long, val tag: String, val rates: Rates)
    private val ratesCache = HashMap<String, RatesHit>()

    /** Weeks of stock the store aims to hold (its preference, or the default). */
    suspend fun coverTarget(storeId: String): Int = try {
        client.from("store_prefs").select(Columns.raw("cover_weeks")) { filter { eq("store_id", storeId) } }
            .rows<JsonObject>().firstOrNull()?.str("cover_weeks")?.toDoubleOrNull()?.toInt() ?: DEFAULT_COVER
    } catch (e: RestException) { DEFAULT_COVER } // before migration 015 there is no table: use the default

    /** Weeks of cover head office set for this vendor (its lead time), or null when none is set. */
    suspend fun vendorCover(vendorNo: String): Int? = try {
        client.from("vendor_cover").select(Columns.raw("cover_weeks")) { filter { eq("vendor_no", vendorNo) } }
            .rows<JsonObject>().firstOrNull()?.str("cover_weeks")?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }?.toInt()
    } catch (e: RestException) { null } // before migration 065 there is no table: the store's own target applies

    /** Safety stock: how sure to be of not running out (0 = no buffer), one setting for the whole chain. */
    suspend fun safetyZ(): Double = try {
        client.from("order_settings").select(Columns.raw("value")) { filter { eq("key", "safety_z") } }
            .rows<JsonObject>().firstOrNull()?.str("value")?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 } ?: 0.0
    } catch (e: RestException) { 0.0 } // before migration 074 there is no table: no buffer

    suspend fun setCoverTarget(storeId: String, weeks: Int, email: String) {
        client.from("store_prefs").upsert(buildJsonObject {
            put("store_id", storeId); put("cover_weeks", weeks); put("updated_by", email); put("updated_at", Instant.now().toString())
        }) { onConflict = "store_id" }
    }

    /** Items this store has chosen not to order, newest first. */
    suspend fun blockedItems(storeId: String): List<BlockedItem> =
        client.from("store_blocked_items").select(Columns.raw("item_code,reason,blocked_by,blocked_at,items(description,vendor_no)")) {
            filter { eq("store_id", storeId) }
            order("blocked_at", Order.DESCENDING)
        }.rows<JsonObject>().map { r ->
            val it = when (val i = r["items"]) { is JsonObject -> i; is kotlinx.serialization.json.JsonArray -> i.firstOrNull() as? JsonObject; else -> null }
            val code = r.str("item_code").orEmpty()
            BlockedItem(code, it?.str("description") ?: code, it?.str("vendor_no"), r.str("reason").orEmpty(), r.str("blocked_by"), r.str("blocked_at").orEmpty())
        }

    /** Block or unblock an item at one store. Only the store's manager (or the admin) may; the database enforces it. */
    suspend fun setBlocked(storeId: String, itemCode: String, blocked: Boolean, reason: String = "") {
        if (blocked) {
            try {
                // blocked_by is filled in by the database from the login
                client.from("store_blocked_items").insert(buildJsonObject { put("store_id", storeId); put("item_code", itemCode); put("reason", reason.trim().take(200)) })
            } catch (e: PostgrestRestException) {
                if (e.code != "23505") throw e // 23505: already blocked, which is what was asked
            }
        } else {
            client.from("store_blocked_items").delete { filter { eq("store_id", storeId); eq("item_code", itemCode) } }
        }
        orders.forgetRanges() // what the order screens list has changed
    }

    /** Customer orders still to be ordered from the vendor, for these stores, with each item's vendor at its store. */
    suspend fun customerOrders(storeIds: List<String>): List<CustomerOrderNeed> = coroutineScope {
        if (storeIds.isEmpty()) return@coroutineScope emptyList()
        val docs = client.from("documents").select(Columns.raw("id,store_id,doc_number,customer_name,created_at,payload")) {
            filter { eq("doc_type", "Customer Order"); eq("fulfilment", "to_order"); isIn("store_id", storeIds) }
            order("created_at", Order.ASCENDING)
            limit(500)
        }.rows<JsonObject>()
        val wanted = docs.map { it to codeLines(it["payload"]) }.filter { it.second.isNotEmpty() }
        val codes = wanted.flatMap { (_, w) -> w.map { it.first } }.distinct()
        if (codes.isEmpty()) return@coroutineScope emptyList()
        val items = async { client.from("items").select(Columns.raw("code,description,vendor_no")) { filter { isIn("code", codes) } }.rows<JsonObject>() }
        val stock = async { client.from("store_stock").select(Columns.raw("store_id,item_code,vendor_no")) { filter { isIn("store_id", storeIds); isIn("item_code", codes) } }.rows<JsonObject>() }
        val item = items.await().associateBy { it.str("code").orEmpty() }
        val vendorAt = stock.await().associate { "${it.str("store_id")}|${it.str("item_code")}" to it.str("vendor_no") }
        wanted.map { (d, want) ->
            val storeId = d.str("store_id").orEmpty()
            CustomerOrderNeed(
                d.str("id").orEmpty(), storeId, d.str("doc_number").orEmpty(), d.str("customer_name").orEmpty(), d.str("created_at").orEmpty(),
                want.map { (code, qty) ->
                    NeedLine(code, qty, item[code]?.str("description") ?: code, vendorAt["$storeId|$code"] ?: item[code]?.str("vendor_no"))
                },
            )
        }
    }

    /** Move a customer order on (ordered, arrived, collected). */
    suspend fun setFulfilment(docId: String, to: Fulfilment) {
        client.from("documents").update(buildJsonObject { put("fulfilment", to.key) }) { filter { eq("id", docId) } }
    }

    /** Items operations wants these stores to always have in stock. */
    suspend fun holds(storeIds: List<String>): List<HoldRow> {
        if (storeIds.isEmpty()) return emptyList()
        return readAll { from, to, count ->
            client.from("store_holds").select(Columns.raw("store_id,item_code,min_qty")) {
                if (count) count(Count.EXACT)
                filter { isIn("store_id", storeIds) }
                order("store_id", Order.ASCENDING); order("item_code", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement(it) }
    }

    /**
     * Units operations has asked these stores to order, per item: open requests with no sending store (sent or accepted), counting the
     * accepted quantity once a store has accepted.
     */
    suspend fun pushed(storeIds: List<String>): Map<String, Double> {
        if (storeIds.isEmpty()) return emptyMap()
        val reqs = readAll { from, to, count ->
            client.from("transfer_requests").select(Columns.raw("id,from_store_name,status,sent_at")) {
                if (count) count(Count.EXACT)
                filter { isIn("to_store_id", storeIds) }
                order("sent_at", Order.DESCENDING); order("id", Order.ASCENDING)
                range(from, to)
            }
        }.map { it.jsonObject }
        if (reqs.isEmpty()) return emptyMap()
        val lines = readAll { from, to, count ->
            client.from("transfer_request_lines").select(Columns.raw("request_id,item_code,qty_requested,qty_accepted")) {
                if (count) count(Count.EXACT)
                filter { isIn("request_id", reqs.mapNotNull { it.str("id") }) }
                order("request_id", Order.ASCENDING); order("item_code", Order.ASCENDING)
                range(from, to)
            }
        }.map { it.jsonObject }
        val open = reqs.filter { it.str("from_store_name") == "" && (it.str("status") == "sent" || it.str("status") == "accepted") }
            .associate { it.str("id").orEmpty() to it.str("status").orEmpty() }
        val m = LinkedHashMap<String, Double>()
        for (l in lines) {
            val st = open[l.str("request_id")] ?: continue
            val accepted = l.str("qty_accepted")?.toDoubleOrNull()
            val q = if (st == "accepted") accepted ?: l.num("qty_requested") else l.num("qty_requested")
            val code = l.str("item_code").orEmpty()
            m[code] = (m[code] ?: 0.0) + q
        }
        return m
    }

    /** A signal whenever any transfer request changes, and when the channel (re)joins. */
    fun watchTransfers(): Flow<Unit> = channelFlow {
        val channel = client.channel("transfer-requests-${Random.nextInt(1_000_000)}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") { table = "transfer_requests" }
        launch { changes.collect { send(Unit) } }
        launch { channel.status.collect { if (it == RealtimeChannel.Status.SUBSCRIBED) send(Unit) } }
        try {
            channel.subscribe()
            awaitCancellation()
        } finally {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    /** Weekly sales per item at this store over the latest weeks loaded in Sales (the web app's salesApi.itemRates). */
    suspend fun itemRates(storeId: String): Rates {
        val weeks = client.from("sales_weeks").select(Columns.raw("fy,week")) {
            order("fy", Order.DESCENDING); order("week", Order.DESCENDING)
        }.rows<JsonObject>().take(HISTORY_WEEKS).map { it.num("fy").toInt() to it.num("week").toInt() }
        if (weeks.isEmpty()) return Rates(0, emptyMap())
        // The item rows are uploaded apart from the week list, so what is stored for this store goes into the tag: a new upload is picked up at once.
        val probe = client.from("sales_item_week").select(Columns.raw("wk")) {
            count(Count.EXACT)
            filter { eq("store_id", storeId) }
            order("wk", Order.DESCENDING)
            limit(1)
        }
        val topWk = probe.rows<JsonObject>().firstOrNull()?.num("wk")?.toLong() ?: 0L
        val tag = weeks.joinToString(",") { (fy, w) -> (fy * 100 + w).toString() } + "|$topWk|${probe.countOrNull() ?: 0}"
        synchronized(ratesCache) { ratesCache[storeId] }?.let { if (it.tag == tag && System.currentTimeMillis() - it.at < RATES_TTL) return it.rates }
        persist.get("rates|$storeId", tag, Rates.serializer())?.let { saved -> synchronized(ratesCache) { ratesCache[storeId] = RatesHit(System.currentTimeMillis(), tag, saved) }; return saved }
        val (oldFy, oldWeek) = weeks.last()
        val rows = readAll { from, to, count ->
            client.from("sales_item_week").select(Columns.raw("item_code,qty,wk")) {
                if (count) count(Count.EXACT)
                filter { eq("store_id", storeId); gte("wk", oldFy * 100 + oldWeek) }
                order("wk", Order.ASCENDING); order("item_code", Order.ASCENDING)
                range(from, to)
            }
        }.map { val o = it.jsonObject; RateRow(o.str("item_code").orEmpty(), o.num("qty"), o.num("wk").toInt()) }
        val rates = ratesFrom(rows)
        synchronized(ratesCache) { ratesCache[storeId] = RatesHit(System.currentTimeMillis(), tag, rates) }
        persist.set("rates|$storeId", tag, Rates.serializer(), rates)
        return rates
    }

    /** One item's weekly sales at one store, newest first (at most 26 weeks). */
    suspend fun itemHistory(storeId: String, itemCode: String): List<ItemWeek> =
        client.from("sales_item_week").select(Columns.raw("fy,week,qty,net_sales,store_rank,business_rank,group_qty,stores_stocking,potential_loss")) {
            filter { eq("store_id", storeId); eq("item_code", itemCode) }
            order("fy", Order.DESCENDING); order("week", Order.DESCENDING)
            limit(26)
        }.rows()

    private companion object { const val RATES_TTL = 60 * 60 * 1000L }
}

