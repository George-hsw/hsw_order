package au.com.hsw.orders.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import au.com.hsw.orders.domain.ItemOffer
import au.com.hsw.orders.domain.OFFER_SELECT
import au.com.hsw.orders.domain.OfferLineRow
import au.com.hsw.orders.domain.groupOffers
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.abs

/** One item from the price list (the web app's ItemRow). */
@Serializable
data class ItemRow(
    val code: String,
    val description: String = "",
    @SerialName("vendor_no") val vendorNo: String? = null,
    @SerialName("vendor_item_no") val vendorItemNo: String? = null,
    val barcode: String? = null,
    val division: String? = null,
    val category: String? = null,
    val status: String = "",
    val price: Double? = null,
    val blocked: Boolean = false,
    val promotion: String? = null,
    @SerialName("sales_uom") val salesUom: String? = null,
    @SerialName("base_uom") val baseUom: String? = null,
    @SerialName("exclude_from_replen") val excludeFromReplen: Boolean = false,
    /** The LS Discount Offers it is in (not an items column: added from offer_lines after reading). */
    @kotlinx.serialization.Transient val offers: List<ItemOffer> = emptyList(),
)

/** What one store holds of one item, as at the last sync (the web app's StockRow). */
@Serializable
data class StockRow(
    @SerialName("item_code") val itemCode: String,
    val inventory: Double = 0.0,
    @SerialName("qty_on_po") val qtyOnPo: Double = 0.0,
    @SerialName("transfer_in") val transferIn: Double = 0.0,
    @SerialName("qty_sold_not_posted") val qtySoldNotPosted: Double? = null,
    val moq: Double = 1.0,
    @SerialName("vendor_no") val vendorNo: String? = null,
    @SerialName("store_id") val storeId: String? = null,
    val unavailable: Double = 0.0,
    /** What this store pays its vendor, ex GST: from NAV's purchase prices for that vendor (0 = no cost). */
    @SerialName("store_cost") val storeCost: Double = 0.0,
    @SerialName("sales_qty") val salesQty: Double = 0.0,
    @SerialName("po_blocked") val poBlocked: Boolean = false,
    @SerialName("synced_at") val syncedAt: String? = null,
    /** When storeCost is a promotional cost, the day it ends, and the vendor's cost without it (migration 106). */
    @SerialName("cost_promo_until") val costPromoUntil: String? = null,
    @SerialName("normal_cost") val normalCost: Double? = null,
)

/** Everything shown about one item in one store. */
@Serializable
data class Product(val item: ItemRow, val stock: StockRow?)

/**
 * Actual stock: inventory less what has been sold but not yet posted in NAV. The feed's sign is not reliable
 * (-3 at one store, +2 at another, both sales), so the size is subtracted: 14 and -3 gives 11.
 */
fun actualStock(s: StockRow): StockRow {
    val n = s.qtySoldNotPosted ?: 0.0
    return if (n != 0.0) s.copy(inventory = s.inventory - abs(n)) else s
}

@Singleton
class ItemsRepository @Inject constructor(private val client: SupabaseClient) {
    /** A barcode, an item number, or words from the name. Mirrors findItems in the web app's supabaseApi.ts. */
    suspend fun find(storeId: String, query: String): List<Product> {
        val clean = query.trim().replace(Regex("""[,()"%*\\]"""), " ").replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty()) return emptyList()
        var items = emptyList<ItemRow>()
        if (!clean.contains(' ')) {
            // A barcode (with or without leading zeros) or an exact item number.
            val digits = if (clean.all { it.isDigit() }) clean.trimStart('0') else ""
            val forms = linkedSetOf(clean, clean.uppercase())
            if (digits.isNotEmpty()) for (pad in 0..5) forms.add("0".repeat(pad) + digits)
            items = client.from("items").select(Columns.raw(ITEM_COLUMNS_FULL)) {
                filter { or { forms.forEach { f -> eq("barcode", f); eq("code", f) } } }
                limit(5)
            }.decodeList()
        }
        if (items.isEmpty()) {
            // Words from the name (every word must appear), or the start of an item number.
            val words = clean.split(' ').take(5)
            items = client.from("items").select(Columns.raw(ITEM_COLUMNS_FULL)) {
                filter {
                    if (words.size == 1) or { ilike("description", "%${words[0]}%"); ilike("code", "${words[0]}%") }
                    else words.forEach { ilike("description", "%$it%") }
                }
                order("description", Order.ASCENDING)
                limit(30)
            }.decodeList()
        }
        if (items.isEmpty()) return emptyList()
        // The same columns as the web app's findItems: a stock take needs the store's cost and when its stock last synced.
        val codes = items.map { it.code }
        val stock = client.from("store_stock").select(Columns.raw(STOCK_COLUMNS_FULL)) {
            filter { eq("store_id", storeId); isIn("item_code", codes) }
        }.decodeList<StockRow>().associateBy { it.itemCode }
        // Offers too: if they cannot be read, the items show their RRP rather than failing the lookup.
        val offers = runCatching {
            groupOffers(client.from("offer_lines").select(Columns.raw(OFFER_SELECT)) { filter { isIn("item_code", codes) } }.decodeList<OfferLineRow>())
        }.getOrDefault(emptyMap())
        return items.map { Product(it.copy(offers = offers[it.code] ?: emptyList()), stock[it.code]?.let(::actualStock)) }
    }

    /** Every item's live offers (the web's liveOffers): read fresh, never kept, so an ended offer is gone. None if they cannot be read. */
    suspend fun liveOffers(): Map<String, List<ItemOffer>> = runCatching {
        groupOffers(readAll { from, to, count ->
            client.from("offer_lines").select(Columns.raw(OFFER_SELECT)) {
                if (count) count(io.github.jan.supabase.postgrest.query.Count.EXACT)
                order("offer_no", Order.ASCENDING); order("line_no", Order.ASCENDING)
                range(from, to)
            }
        }.map { lenient.decodeFromJsonElement<OfferLineRow>(it) })
    }.getOrDefault(emptyMap())

    /** Adds one label for the item to the store's print queue. Returns how many labels are now waiting. */
    suspend fun queueLabel(storeId: String, item: ItemRow, price: Double): Int {
        val args: JsonObject = buildJsonObject {
            put("p_store", storeId)
            put("p_item", item.code)
            put("p_description", item.description.ifBlank { item.code })
            put("p_price", price)
            if (item.barcode.isNullOrBlank()) put("p_barcode", JsonNull) else put("p_barcode", item.barcode)
            put("p_qty", 1)
            put("p_category", "")
        }
        return client.postgrest.rpc("queue_label", args).decodeAs<Int>()
    }
}
