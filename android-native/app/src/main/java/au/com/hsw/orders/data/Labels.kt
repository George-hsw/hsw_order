package au.com.hsw.orders.data

import au.com.hsw.orders.domain.LabelJob
import au.com.hsw.orders.domain.LabelPush
import au.com.hsw.orders.domain.PushItem
import au.com.hsw.orders.domain.PushResult
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.QueueItem
import au.com.hsw.orders.domain.Taken
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

@Serializable
private data class QueueRow(
    @SerialName("item_code") val itemCode: String,
    val description: String = "",
    val price: Double? = null,
    val barcode: String? = null,
    val qty: Int = 0,
    val discount: String = "",
    val category: String = "",
    val custom: Boolean = false,
)

@Serializable
private data class JobRow(
    val id: String,
    @SerialName("store_id") val storeId: String,
    val template: String = "shelf",
    @SerialName("start_at") val startAt: Int = 1,
    val barcode: Boolean = false,
    val teal: Boolean = false,
    val lines: List<QueueItem> = emptyList(),
    @SerialName("label_count") val labelCount: Int = 0,
    @SerialName("printed_by") val printedBy: String = "",
    @SerialName("printed_at") val printedAt: String = "",
)

/** A print to keep: a new one, or (with an id) a change to one already kept. */
data class LabelJobInput(val id: String?, val storeId: String, val template: String, val startAt: Int, val barcode: Boolean, val teal: Boolean, val lines: List<QueueItem>, val labelCount: Int)

/**
 * Labels, with the same tables and functions as the web app's supabaseApi.ts: the store's print queue (label_queue, shared by every
 * device and kept up to date live), its "Separate by label type" switch (label_prefs) and its past prints (label_jobs).
 */
@Singleton
class LabelsRepository @Inject constructor(private val client: SupabaseClient, private val persist: Persist) {

    /** The labels waiting to be printed at a store, in the order they were added. */
    suspend fun labelQueue(storeId: String): List<QueueItem> =
        client.from("label_queue").select(Columns.raw("item_code,description,price,barcode,qty,discount,category,custom")) {
            filter { eq("store_id", storeId) }
            order("added_at", Order.ASCENDING); order("item_code", Order.ASCENDING)
        }.rows<QueueRow>().map { QueueItem(it.itemCode, it.description, it.price, it.barcode, it.qty, it.discount, it.category, it.custom) }

    /**
     * The whole queue whenever any device changes it, and when the channel joins (again). Only the newest answer is sent. A delete cannot be
     * filtered by store in Realtime, so every delete reloads (Row Level Security still decides what the reload returns).
     */
    fun watchQueue(storeId: String): Flow<List<QueueItem>> = watch("label-queue-$storeId", "label_queue", storeId, deletesToo = true) { labelQueue(storeId) }

    /** Adds labels of an item to the store's queue (more of one already waiting). Returns how many labels are then waiting in its normal list. */
    suspend fun queueLabel(storeId: String, item: QueueItem): Int {
        val r = client.postgrest.rpc("queue_label", buildJsonObject {
            put("p_store", storeId); put("p_item", item.code); put("p_description", item.description); put("p_price", item.price)
            put("p_barcode", item.barcode); put("p_qty", item.qty); put("p_category", item.category)
            if (item.custom) put("p_custom", true)
        })
        return r.data.trim().toDoubleOrNull()?.toInt() ?: 0
    }

    /**
     * Changes a waiting line's number of labels or discount, in the normal list or under a label type. An item staff typed in themselves can
     * also have its number ([newCode]), description and price changed.
     */
    suspend fun setQueuedLabel(storeId: String, code: String, qty: Int?, discount: String?, category: String, newCode: String? = null, description: String? = null, price: Double? = null) {
        client.from("label_queue").update(buildJsonObject {
            qty?.let { put("qty", it) }; discount?.let { put("discount", it) }
            newCode?.let { put("item_code", it) }; description?.let { put("description", it) }; price?.let { put("price", it) }
        }) {
            filter { eq("store_id", storeId); eq("item_code", code); eq("category", category) }
        }
    }

    /** Takes printed or cleared quantities off the queue; a line with none left goes. */
    suspend fun takeLabels(storeId: String, taken: List<Taken>) {
        client.postgrest.rpc("take_labels", buildJsonObject {
            put("p_store", storeId)
            put("p_taken", buildJsonArray { taken.forEach { t -> addJsonObject { put("code", t.code); put("qty", t.qty); put("category", t.category) } } })
        })
    }

    /** Moves a waiting line to another label type, joining a line already there. */
    suspend fun moveLabels(storeId: String, code: String, from: String, to: String) {
        client.postgrest.rpc("move_labels", buildJsonObject { put("p_store", storeId); put("p_item", code); put("p_from", from); put("p_to", to) })
    }

    /** Whether the store keeps a separate list of labels for each type. A store with no row has it off. */
    suspend fun labelSeparate(storeId: String): Boolean =
        (lenient.parseToJsonElement(client.from("label_prefs").select(Columns.raw("separate")) { filter { eq("store_id", storeId) } }.data) as JsonArray)
            .firstOrNull()?.jsonObject?.str("separate") == "true"

    /** The switch whenever any device changes it, and when the channel joins (again). */
    fun watchSeparate(storeId: String): Flow<Boolean> = watch("label-prefs-$storeId", "label_prefs", storeId, deletesToo = false) { labelSeparate(storeId) }

    suspend fun setLabelSeparate(storeId: String, separate: Boolean) {
        val email = client.auth.currentUserOrNull()?.email ?: ""
        client.from("label_prefs").upsert(buildJsonObject {
            put("store_id", storeId); put("separate", separate); put("updated_by", email); put("updated_at", Instant.now().toString())
        }) { onConflict = "store_id" }
    }

    /** Past label prints at a store, newest first (the latest 100). */
    suspend fun listLabelJobs(storeId: String): List<LabelJob> =
        client.from("label_jobs").select(Columns.ALL) {
            filter { eq("store_id", storeId) }
            order("printed_at", Order.DESCENDING)
            limit(100)
        }.rows<JobRow>().map { LabelJob(it.id, it.storeId, it.template, it.startAt, it.barcode, it.teal, it.lines, it.labelCount, it.printedBy, it.printedAt) }

    /** Keeps a print: a new one, or (with an id) changes one already kept, which then counts as printed now. */
    suspend fun saveLabelJob(job: LabelJobInput) {
        val row = buildJsonObject {
            put("store_id", job.storeId); put("template", job.template); put("start_at", job.startAt); put("barcode", job.barcode); put("teal", job.teal)
            put("lines", jobLines(job.lines)); put("label_count", job.labelCount)
            if (job.id != null) put("printed_at", Instant.now().toString())
        }
        val r = if (job.id != null) client.from("label_jobs").update(row) { select(); filter { eq("id", job.id) } }
        else client.from("label_jobs").insert(row) { select() }
        // As the web's .single(): no row back (it was deleted meanwhile, or not allowed) is a failure.
        if ((lenient.parseToJsonElement(r.data) as? JsonArray)?.size != 1) throw IllegalStateException("The print was not saved")
    }

    suspend fun deleteLabelJob(id: String) {
        client.from("label_jobs").delete { filter { eq("id", id) } }
    }

    // ---------- Price update labels (operations) ----------

    /** Operations: sends price update labels to these stores. A store gets only the items it has stock of, under Price updates in Labels. Returns the stores that got some. */
    suspend fun pushPriceLabels(name: String, storeIds: List<String>, items: List<PushItem>): List<PushResult> =
        client.postgrest.rpc("push_price_labels", buildJsonObject {
            put("p_name", name)
            put("p_stores", JsonArray(storeIds.map(::JsonPrimitive)))
            put("p_items", buildJsonArray { items.forEach { i -> addJsonObject { put("code", i.code); put("description", i.description); put("price", i.price); put("barcode", i.barcode) } } })
        }).rows<JsonObject>().map { PushResult(it.str("got_store").orEmpty(), it.num("got_items").toInt()) }

    /** Operations: the price update lists sent before, newest first. */
    suspend fun labelPushes(): List<LabelPush> =
        client.from("label_pushes").select(Columns.ALL) {
            order("sent_at", Order.DESCENDING)
            limit(100)
        }.rows()

    // ---------- The price list the item finder searches ----------

    private val listLock = Mutex()
    @Volatile private var priceList: List<PriceItem>? = null

    /**
     * Every item that has not been removed, with its price, status and barcode: the same rows the web app's price list (public/items.json)
     * is written from each night. Read once and kept for the session, and on the phone for up to a day.
     */
    suspend fun priceList(): List<PriceItem> = listLock.withLock {
        priceList?.let { return it }
        persist.get("price-list", "v1", ListSerializer(PriceItem.serializer()))?.let { priceList = it; return it }
        val rows = readAll { from, to, count ->
            client.from("items").select(Columns.raw("code,description,price,status,barcode")) {
                if (count) count(Count.EXACT)
                filter { eq("removed", false) }
                order("code", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement<PriceItem>(it) }.map { it.copy(barcode = it.barcode?.takeIf { b -> b.isNotEmpty() }) }
        priceList = rows
        persist.set("price-list", "v1", ListSerializer(PriceItem.serializer()), rows)
        rows
    }

    private fun <T> watch(name: String, table: String, storeId: String, deletesToo: Boolean, load: suspend () -> T): Flow<T> = channelFlow {
        val channel = client.channel("$name-${Random.nextInt(1_000_000)}")
        val changes = channel.postgresChangeFlow<PostgresAction>(schema = "public") {
            this.table = table
            filter("store_id", FilterOperator.EQ, storeId)
        }
        val deletes = if (deletesToo) channel.postgresChangeFlow<PostgresAction.Delete>(schema = "public") { this.table = table } else null
        val latest = AtomicInteger(0)
        fun reload() {
            val n = latest.incrementAndGet()
            launch { runCatching { load() }.onSuccess { if (n == latest.get()) send(it) } } // the next change or reconnect tries again
        }
        launch { changes.collect { reload() } }
        deletes?.let { d -> launch { d.collect { reload() } } }
        launch { channel.status.collect { if (it == RealtimeChannel.Status.SUBSCRIBED) reload() } }
        try {
            channel.subscribe()
            awaitCancellation()
        } finally {
            withContext(NonCancellable) { runCatching { client.realtime.removeChannel(channel) } }
        }
    }

    private companion object {
        /** A kept print's lines as the web keeps them: code, description, price, barcode (when it has one), qty and discount, without the label type. */
        fun jobLines(lines: List<QueueItem>): JsonArray = buildJsonArray {
            lines.forEach { l ->
                addJsonObject {
                    put("code", l.code); put("description", l.description); put("price", l.price)
                    if (l.barcode != null) put("barcode", l.barcode)
                    put("qty", l.qty); put("discount", l.discount)
                }
            }
        }
    }
}
