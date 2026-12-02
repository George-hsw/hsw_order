package au.com.hsw.orders.data

import au.com.hsw.orders.domain.ChainWeek
import au.com.hsw.orders.domain.DailyResult
import au.com.hsw.orders.domain.DetailedResult
import au.com.hsw.orders.domain.ImportResult
import au.com.hsw.orders.domain.ItemSale
import au.com.hsw.orders.domain.RankMetric
import au.com.hsw.orders.domain.RankRow
import au.com.hsw.orders.domain.Rates
import au.com.hsw.orders.domain.SalesWriter
import au.com.hsw.orders.domain.SavedTotals
import au.com.hsw.orders.domain.StoreDay
import au.com.hsw.orders.domain.StoreWeek
import au.com.hsw.orders.domain.WeekDates
import au.com.hsw.orders.domain.WeekRef
import au.com.hsw.orders.domain.WeeklyResult
import au.com.hsw.orders.domain.dailyRows
import au.com.hsw.orders.domain.dedupeItems
import au.com.hsw.orders.domain.detailedRows
import au.com.hsw.orders.domain.indexStores
import au.com.hsw.orders.domain.weeklyRows
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.rpc
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

/** One report loaded, for the admin's list of recent loads. */
@Serializable
data class UploadRecord(
    val id: Long = 0, val kind: String = "", val fy: Int = 0, val week: Int = 0, @SerialName("row_count") val rowCount: Int = 0,
    @SerialName("uploaded_by") val uploadedBy: String = "", @SerialName("uploaded_at") val uploadedAt: String = "",
)

/** An item found by scanning or typing its code or barcode, with this store's stock. */
data class ItemInfo(val code: String, val description: String, val vendorNo: String?, val division: String?, val barcode: String?, val inventory: Double, val moq: Double)

private const val PAGE = 1000L
private const val KEEP_WEEKS = 60 // item rows are kept for each week, for more than a year, so an item's sales build up week by week
private const val WEEK_COLUMNS = "fy,week,store_id,store_name,co_fran,state,region,centre_type,retail_sqm,ty_sales,ly_sales,ty_trans,ly_trans,member_sales,member_trans,stock,sys_sales,gp_ty,gp_ly,qty_sold,basket,l4l_adjust"
private const val NO_REASON = "The database stopped the request without giving a reason. This usually means it timed out; try again."

/** Every column is written, as the web app does, so a value equal to its default is never left to the table's own default. */
private val writeJson = Json { encodeDefaults = true; explicitNulls = true }

/** The database's own error with every part it gave (the web's fail()). A gateway or timeout error can come back with an empty message. */
internal fun failText(e: Throwable): String {
    val parts = when (e) {
        is PostgrestRestException -> listOf(e.error, (e.details as? JsonPrimitive)?.content ?: e.details?.toString(), e.hint, e.code?.let { "code $it" })
        is RestException -> listOf(e.error, e.description)
        else -> listOf(e.message)
    }.filter { !it.isNullOrBlank() && it != "null" }
    return if (parts.isEmpty()) NO_REASON else parts.joinToString(". ")
}

/** Everything the Sales area reads and the admin's upload writes, with the same tables and functions as the web app's supabaseSales.ts. Row Level Security decides what a store may see. */
@Singleton
class SalesRepository @Inject constructor(private val client: SupabaseClient, private val context: OrderContextRepository) : SalesWriter {
    /** Runs one request and turns a database error into the plain message the web shows. */
    private suspend fun <T> db(f: suspend () -> T): T = try { f() } catch (e: CancellationException) { throw e } catch (e: Exception) { throw Exception(failText(e), e) }

    /** Names the step an error happened in, so the screen can say exactly what failed. */
    private suspend fun <T> stage(label: String, f: suspend () -> T): T =
        try { f() } catch (e: CancellationException) { throw e } catch (e: Exception) { throw Exception("$label: ${e.message?.takeIf { it.isNotEmpty() } ?: "no message was given"}", e) }

    // ----- what a store sees -----

    /** The stores an area manager may read sales for: every trading store by name and code (the stores_basic view). */
    suspend fun areaStores(): List<StoreRow> = db {
        client.from("stores_basic").select(Columns.raw("id,name,code,active")) { order("name", Order.ASCENDING) }.rows<StoreRow>().filter { it.active }
    }
    /** The admin's full store list, including stores that have closed (the uploads match report rows to them). */
    suspend fun allStores(): List<StoreRow> = db {
        client.from("stores").select(Columns.raw("id,name,code,active")) { order("name", Order.ASCENDING) }.rows<StoreRow>()
    }

    /** Every week that has been loaded, newest first. */
    suspend fun weeks(): List<WeekDates> = db {
        client.from("sales_weeks").select(Columns.raw("fy,week,week_start,week_end")) { order("fy", Order.DESCENDING); order("week", Order.DESCENDING) }.rows()
    }
    /** One store's week-by-week results, oldest first. */
    suspend fun history(storeId: String): List<StoreWeek> = db {
        client.from("store_week").select(Columns.raw(WEEK_COLUMNS)) { filter { eq("store_id", storeId) }; order("fy", Order.ASCENDING); order("week", Order.ASCENDING) }.rows()
    }
    suspend fun days(storeId: String, w: WeekRef): List<StoreDay> = db {
        client.from("store_day").select(Columns.raw("fy,week,store_id,weekday,ty,ly")) {
            filter { eq("store_id", storeId); eq("fy", w.fy); eq("week", w.week) }
            order("weekday", Order.ASCENDING)
        }.rows()
    }
    /** The store's place in each league. Never anyone else's figures. */
    suspend fun ranks(storeId: String, w: WeekRef): List<RankRow> = db {
        client.postgrest.rpc("store_ranks", buildJsonObject { put("p_store", storeId); put("p_fy", w.fy); put("p_week", w.week) }).rows<JsonObject>()
            .mapNotNull { r -> RankMetric.of(r.str("metric").orEmpty())?.let { RankRow(it, r.num("rank").toInt(), r.num("of").toInt()) } }
    }
    /** Chain totals and averages, or null when fewer than three stores are in the week. */
    suspend fun chain(w: WeekRef): ChainWeek? = db {
        client.postgrest.rpc("chain_week", buildJsonObject { put("p_fy", w.fy); put("p_week", w.week) }).rows<JsonObject>().firstOrNull()?.let { r ->
            ChainWeek(r.num("stores").toInt(), r.num("ty_sales"), r.num("ly_sales"), r.num("avg_store_sales"), r.num("avg_gp"), r.num("avg_basket"))
        }
    }
    /** Every item the store sold, ranked or lost sales on in a week, with today's stock. Read a page at a time until a page comes back short. */
    suspend fun items(storeId: String, w: WeekRef): List<ItemSale> = db {
        val out = mutableListOf<ItemSale>()
        var from = 0L
        while (true) {
            val rows = client.postgrest.rpc("store_item_sales", buildJsonObject { put("p_store", storeId); put("p_fy", w.fy); put("p_week", w.week) }) { range(from, from + PAGE - 1) }.rows<ItemSale>()
            out += rows
            if (rows.size < PAGE) break
            from += PAGE
        }
        out
    }
    suspend fun itemHistory(storeId: String, itemCode: String): List<ItemWeek> = db { context.itemHistory(storeId, itemCode) }
    suspend fun itemRates(storeId: String): Rates = db { context.itemRates(storeId) }

    /** Finds an item by item number or barcode (leading zeros do not matter), with this store's stock. Null when there is no such item. */
    suspend fun lookupItem(storeId: String, query: String): ItemInfo? = db {
        val q = query.trim()
        if (q.isEmpty()) return@db null
        // A barcode can arrive with or without leading zeros, so try the plain number and a few padded forms as well as the text itself.
        val digits = if (Regex("^\\d+$").matches(q)) q.replace(Regex("^0+"), "") else ""
        val forms = LinkedHashSet(listOf(q, q.uppercase()))
        if (digits.isNotEmpty()) for (pad in 0..5) forms += "0".repeat(pad) + digits
        val list = forms.map { it.replace(Regex("[,()\"%*\\\\]"), "").trim() }.filter { it.isNotEmpty() }.distinct()
        if (list.isEmpty()) return@db null
        val item = client.from("items").select(Columns.raw("code,description,vendor_no,division,barcode")) {
            filter { or { list.forEach { eq("barcode", it) }; list.forEach { eq("code", it) } } }
            limit(1)
        }.rows<JsonObject>().firstOrNull() ?: return@db null
        val code = item.str("code").orEmpty()
        val s = client.postgrest.rpc("sales_item_stock", buildJsonObject { put("p_store", storeId); put("p_code", code) }).rows<JsonObject>().firstOrNull()
        ItemInfo(
            code, item.str("description").orEmpty(), s?.str("vendor_no") ?: item.str("vendor_no"), item.str("division"), item.str("barcode"),
            s?.str("inventory")?.toDoubleOrNull() ?: 0.0, s?.str("moq")?.toDoubleOrNull() ?: 1.0,
        )
    }

    // ----- head office -----

    /** Every store's week (an area manager or the admin). */
    suspend fun league(w: WeekRef): List<StoreWeek> = db {
        client.from("store_week").select(Columns.raw(WEEK_COLUMNS)) { filter { eq("fy", w.fy); eq("week", w.week) }; order("store_name", Order.ASCENDING) }.rows()
    }
    suspend fun uploads(): List<UploadRecord> = db {
        client.from("report_uploads").select { order("uploaded_at", Order.DESCENDING); limit(30) }.rows()
    }
    override suspend fun yearTotals(fy: Int): List<SavedTotals> = db {
        client.postgrest.rpc("sales_year_totals", buildJsonObject { put("p_fy", fy) }).rows<JsonObject>()
            .map { SavedTotals(it.num("week").toInt(), it.str("source").orEmpty(), it.num("row_count").toInt(), it.num("a"), it.num("b")) }
    }

    // ----- the admin's upload -----

    /** Writes rows in batches, telling the caller how far it got. */
    private suspend fun writeBatches(table: String, rows: List<JsonObject>, conflict: String, size: Int, onProgress: ((Int) -> Unit)? = null) {
        var i = 0
        while (i < rows.size) {
            val part = rows.subList(i, minOf(i + size, rows.size))
            db { client.from(table).upsert(part) { onConflict = conflict } }
            onProgress?.invoke(minOf(i + size, rows.size))
            i += size
        }
    }

    /** After a write, count what the database now holds for the week. A difference means something did not save, so the import fails loudly. */
    private suspend fun verifyCount(table: String, fy: Int, week: Int, expected: Int, what: String) {
        val count = db {
            client.from(table).select(Columns.raw("*")) { head = true; count(Count.EXACT); filter { eq("fy", fy); eq("week", week) } }.countOrNull()
        }
        if (count != expected.toLong()) throw Exception("$what: $expected rows were sent but the database holds ${count ?: "null"}. Run the import again.")
    }

    private suspend fun log(kind: String, fy: Int, week: Int, rowCount: Int, by: String) = db {
        client.from("report_uploads").insert(buildJsonObject { put("kind", kind); put("fy", fy); put("week", week); put("row_count", rowCount); put("uploaded_by", by) })
    }

    private fun weekRow(w: WeekDates) = buildJsonObject { put("fy", w.fy); put("week", w.week); put("week_start", w.weekStart); put("week_end", w.weekEnd) }

    override suspend fun importWeekly(r: WeeklyResult, stores: List<StoreRow>, by: String): ImportResult {
        val (rows, preview) = weeklyRows(r, indexStores(stores))
        writeBatches("sales_weeks", r.weeks.filter { it.weekStart.isNotEmpty() }.map(::weekRow), "fy,week", 200)
        // Weeks that came with no date still need a row so they can be picked.
        val undated = r.weeks.filter { it.weekStart.isEmpty() }
        if (undated.isNotEmpty()) db {
            client.from("sales_weeks").upsert(undated.map { buildJsonObject { put("fy", it.fy); put("week", it.week) } }) { onConflict = "fy,week"; ignoreDuplicates = true }
        }
        // The file holds every week of the year so far, so it replaces what is saved for them instead of adding beside it.
        val weeks = rows.map { it.week }.distinct()
        for (wk in weeks) db { client.from("store_week").delete { filter { eq("fy", r.current.fy); eq("week", wk) } } }
        writeBatches("store_week", rows.map { writeJson.encodeToJsonElement(StoreWeek.serializer(), it).jsonObject }, "fy,week,store_name,co_fran", 500)
        for (wk in weeks) verifyCount("store_week", r.current.fy, wk, rows.count { it.week == wk }, "Weekly sales, week $wk")
        log("weekly", r.current.fy, r.current.week, rows.size, by)
        return ImportResult(rows.size, preview.unmatched)
    }

    override suspend fun importDetailed(r: DetailedResult, stores: List<StoreRow>, by: String, onProgress: (done: Int, total: Int) -> Unit): ImportResult {
        val (all, preview) = detailedRows(r, indexStores(stores))
        val rows = dedupeItems(all) // one row per store and item, whatever the sheet repeats
        // The week's old rows go first, so a corrected file replaces the earlier one instead of leaving stale items behind.
        stage("Clearing this week’s old item rows") { db { client.postgrest.rpc("sales_week_clear", buildJsonObject { put("p_fy", r.week.fy); put("p_week", r.week.week) }) } }
        stage("Saving the item rows") {
            writeBatches("sales_item_week", rows.map { x ->
                val i = x.item
                buildJsonObject {
                    put("fy", x.fy); put("week", x.week); put("store_id", x.storeId); put("item_code", i.itemCode); put("description", i.description); put("vendor_no", i.vendorNo); put("division", i.division)
                    put("qty", i.qty); put("net_sales", i.netSales); put("store_rank", i.storeRank); put("group_qty", i.groupQty); put("group_net", i.groupNet); put("stores_stocking", i.storesStocking)
                    put("business_rank", i.businessRank); put("potential_sales", i.potentialSales); put("potential_loss", i.potentialLoss); put("moq", i.moq)
                }
            }, "fy,week,store_id,item_code", 1000) { done -> onProgress(done, rows.size) }
        }
        stage("Counting what was saved") {
            val data = db { client.postgrest.rpc("sales_week_count", buildJsonObject { put("p_fy", r.week.fy); put("p_week", r.week.week) }).data }.trim()
            if (data.toDoubleOrNull() != rows.size.toDouble()) throw Exception("Detailed sales: ${rows.size} rows were sent but the database holds $data. Run the import again.")
        }
        stage("Recording the upload") { log("detailed", r.week.fy, r.week.week, rows.size, by) }
        // Housekeeping only, after everything above has been saved and counted: it must never fail an import. It keeps a year of weeks.
        val note = try { db { client.postgrest.rpc("sales_prune", buildJsonObject { put("p_keep_weeks", KEEP_WEEKS) }) }; null }
        catch (e: CancellationException) { throw e } catch (e: Exception) { "The item rows are saved. Clearing weeks older than $KEEP_WEEKS did not run: ${e.message}" }
        return ImportResult(rows.size, preview.unmatched, note)
    }

    override suspend fun importDaily(r: DailyResult, stores: List<StoreRow>, by: String): ImportResult {
        val (rows, preview) = dailyRows(r, indexStores(stores))
        writeBatches("sales_weeks", listOf(weekRow(r.dates)), "fy,week", 10)
        writeBatches("store_day", rows.map { d -> buildJsonObject { put("fy", d.fy); put("week", d.week); put("store_id", d.storeId); put("weekday", d.weekday); put("ty", d.ty); put("ly", d.ly) } }, "fy,week,store_id,weekday", 500)
        verifyCount("store_day", r.week.fy, r.week.week, rows.size, "Daily sales")
        log("daily", r.week.fy, r.week.week, rows.size, by)
        return ImportResult(rows.size, preview.unmatched)
    }
}
