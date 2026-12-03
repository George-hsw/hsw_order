package au.com.hsw.orders.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import io.github.jan.supabase.realtime.PostgresAction
import io.github.jan.supabase.realtime.RealtimeChannel
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.postgresChangeFlow
import io.github.jan.supabase.realtime.realtime
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

// ---------- Models (the web app's src/lib/supabase.ts) ----------

/**
 * A stock take: a full count of a store (kind "full"), or a rolling count of one vendor or category ("rolling"). Status open: counting.
 * saved: finished, waiting for NAV. posted: both journals entered. The Counts list (stock_count_summaries) adds the store name and line
 * totals; a row from a function has them at their defaults.
 */
@Serializable
data class CountRow(
    val id: String,
    @SerialName("store_id") val storeId: String,
    val kind: String,
    val name: String = "",
    @SerialName("scope_type") val scopeType: String = "none",
    @SerialName("scope_value") val scopeValue: String? = null,
    val status: String = "open",
    @SerialName("nav_pos_ref") val navPosRef: String? = null,
    @SerialName("nav_neg_ref") val navNegRef: String? = null,
    @SerialName("created_by") val createdBy: String? = null,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("saved_at") val savedAt: String? = null,
    @SerialName("posted_at") val postedAt: String? = null,
    @SerialName("store_name") val storeName: String = "",
    val lines: Int = 0,
    val differ: Int = 0,
    @SerialName("gain_value") val gainValue: Double = 0.0,
    @SerialName("loss_value") val lossValue: Double = 0.0,
)

/** One counted item. system_qty is the store's stock when it was counted, so the adjustment stays the same whenever it is copied. */
@Serializable
data class CountLine(
    val id: String,
    @SerialName("count_id") val countId: String,
    @SerialName("item_code") val itemCode: String,
    val counted: Int,
    @SerialName("system_qty") val systemQty: Double = 0.0,
    @SerialName("unit_cost") val unitCost: Double = 0.0,
    val description: String = "",
    val division: String? = null,
    val category: String? = null,
    @SerialName("vendor_no") val vendorNo: String? = null,
    @SerialName("vendor_item_no") val vendorItemNo: String? = null,
    val uom: String? = null,
    val revision: Int = 1,
    @SerialName("updated_by") val updatedBy: String? = null,
    @SerialName("updated_at") val updatedAt: String = "",
)

/** A full-count item with stock on the system that nobody has scanned yet. */
@Serializable
data class UncountedItem(
    @SerialName("item_code") val itemCode: String,
    val description: String = "",
    val division: String? = null,
    val category: String? = null,
    val inventory: Double = 0.0,
    @SerialName("store_cost") val storeCost: Double = 0.0,
)

data class Uncounted(val items: List<UncountedItem>, val total: Int)

/** A category the store stocks, with its division and item count: a choice for a rolling count. */
data class CategoryOption(val category: String, val division: String?, val items: Int)

/** Thrown when someone else counted the same item since this screen saw it. `current` is their line, or null when they removed it. */
class CountConflictException(val current: CountLine?) : Exception("Someone else counted this item.")

private const val COUNT_COLUMNS = "id,store_id,kind,name,scope_type,scope_value,status,nav_pos_ref,nav_neg_ref,created_by,created_at,saved_at,posted_at"
private const val SUMMARY_COLUMNS = "$COUNT_COLUMNS,store_name,lines,differ,gain_value,loss_value"
private const val LINE_COLUMNS = "id,count_id,item_code,counted,system_qty,unit_cost,description,division,category,vendor_no,vendor_item_no,uom,revision,updated_by,updated_at"

/** Stock takes, with the same tables and functions as the web app's supabaseApi.ts. Everything that changes a count goes through a database function. */
@Singleton
class StockCountsRepository @Inject constructor(private val client: SupabaseClient) {

    /** Every count for these stores, newest first, with its line totals. */
    suspend fun listCounts(storeIds: List<String>): List<CountRow> {
        if (storeIds.isEmpty()) return emptyList()
        return readAll { from, to, count ->
            client.from("stock_count_summaries").select(Columns.raw(SUMMARY_COLUMNS)) {
                if (count) count(Count.EXACT)
                filter { isIn("store_id", storeIds) }
                order("created_at", Order.DESCENDING); order("id", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement<CountRow>(it) }
    }

    /** Starts a count. A store has one open full count, so asking for another returns it. */
    suspend fun openCount(storeId: String, kind: String, name: String, scopeType: String, scopeValue: String?): CountRow {
        val r = client.postgrest.rpc("open_count", buildJsonObject {
            put("p_store", storeId); put("p_kind", kind); put("p_name", name); put("p_scope_type", scopeType); put("p_scope_value", scopeValue)
        })
        return lenient.decodeFromString(r.data)
    }

    suspend fun countLines(countId: String): List<CountLine> = readAll { from, to, count ->
        client.from("stock_count_lines").select(Columns.raw(LINE_COLUMNS)) {
            if (count) count(Count.EXACT)
            filter { eq("count_id", countId) }
            order("updated_at", Order.DESCENDING); order("id", Order.ASCENDING)
            range(from, to)
        }
    }.map { lenient.decodeFromJsonElement(it) }

    /**
     * Set an item's counted quantity (null removes it). baseRevision is the revision this screen last saw (0 = not counted yet). The database
     * takes the system quantity and cost from the store's stock.
     */
    suspend fun saveCountLine(countId: String, item: ItemRow, stock: StockRow?, counted: Int?, baseRevision: Int): List<CountLine> {
        val r = client.postgrest.rpc("save_count_line", buildJsonObject {
            put("p_count", countId); put("p_item", item.code); put("p_counted", counted); put("p_base", baseRevision)
            put("p_description", item.description); put("p_division", item.division); put("p_category", item.category)
            put("p_vendor", stock?.vendorNo ?: item.vendorNo); put("p_vendor_item", item.vendorItemNo); put("p_uom", item.baseUom ?: item.salesUom)
        })
        val result = lenient.parseToJsonElement(r.data).jsonObject
        if (result.str("status") == "conflict") {
            throw CountConflictException(result["current"]?.takeIf { it !is JsonNull }?.let { lenient.decodeFromJsonElement<CountLine>(it) })
        }
        return countLines(countId)
    }

    /** The count's lines whenever any device changes them: any change reloads the whole set, as the order screen does, and so does joining again. */
    fun watchCount(countId: String): Flow<List<CountLine>> = channelFlow {
        val channel = client.channel("count-lines-$countId-${Random.nextInt(1_000_000)}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            table = "stock_count_lines"
            filter("count_id", FilterOperator.EQ, countId)
        }
        fun reload() = launch { runCatching { countLines(countId) }.onSuccess { send(it) } } // the next change or reconnect tries again
        launch { changes.collect { reload() } }
        launch { channel.status.collect { if (it == RealtimeChannel.Status.SUBSCRIBED) reload() } }
        try {
            channel.subscribe()
            awaitCancellation()
        } finally {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    /** Finish a count (saved), or take a saved one back to counting while nothing has been entered in NAV. */
    suspend fun setCountStatus(countId: String, status: String): CountRow =
        lenient.decodeFromString(client.postgrest.rpc("set_count_status", buildJsonObject { put("p_count", countId); put("p_status", status) }).data)

    /** Record that one side's journal is entered in NAV. When every side is entered the count is posted. */
    suspend fun postCountSide(countId: String, side: String, ref: String): CountRow =
        lenient.decodeFromString(client.postgrest.rpc("post_count_side", buildJsonObject { put("p_count", countId); put("p_side", side); put("p_ref", ref) }).data)

    /** Deletes a count that has not been posted in NAV, with its lines. */
    suspend fun deleteCount(countId: String) { client.postgrest.rpc("delete_count", buildJsonObject { put("p_count", countId) }) }

    /** Full count: items with stock on the system that nobody has scanned, the highest value first, and how many there are in all. */
    suspend fun uncounted(countId: String, limit: Int): Uncounted {
        val rows = lenient.parseToJsonElement(client.postgrest.rpc("count_uncounted", buildJsonObject { put("p_count", countId); put("p_limit", limit) }).data) as JsonArray
        return Uncounted(rows.map { lenient.decodeFromJsonElement<UncountedItem>(it) }, rows.firstOrNull()?.jsonObject?.num("total")?.toInt() ?: 0)
    }

    /** Full count, managers only: counts every unscanned item as zero. Returns how many lines were added. */
    suspend fun zeroUncounted(countId: String): Int =
        client.postgrest.rpc("count_zero_uncounted", buildJsonObject { put("p_count", countId) }).data.trim().toDoubleOrNull()?.toInt() ?: 0

    /** The categories this store stocks, for a rolling count. */
    suspend fun categories(storeId: String): List<CategoryOption> =
        (lenient.parseToJsonElement(client.postgrest.rpc("store_categories", buildJsonObject { put("p_store", storeId) }).data) as JsonArray).map {
            val o = it.jsonObject
            CategoryOption(o.str("category").orEmpty(), o.str("division"), o.num("items").toInt())
        }

    /** Every item the store holds in one category, with its stock: a rolling count's range. */
    suspend fun categoryRange(storeId: String, category: String): List<Product> = readAll { from, to, count ->
        client.from("store_stock").select(Columns.raw("$STOCK_COLUMNS_FULL,items!inner($ITEM_COLUMNS_FULL)")) {
            if (count) count(Count.EXACT)
            filter { eq("store_id", storeId); eq("items.category", category) }
            order("item_code", Order.ASCENDING)
            range(from, to)
        }
    }.map { r ->
        val o = r.jsonObject
        Product(lenient.decodeFromJsonElement<ItemRow>(o.getValue("items")), actualStock(lenient.decodeFromJsonElement<StockRow>(JsonObject(o - "items"))))
    }
}
