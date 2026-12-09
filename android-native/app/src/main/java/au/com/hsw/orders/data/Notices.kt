package au.com.hsw.orders.data

import android.content.Context
import au.com.hsw.orders.domain.Counted
import au.com.hsw.orders.domain.OverdueInvoice
import au.com.hsw.orders.domain.PromoCounted
import au.com.hsw.orders.domain.ReminderRef
import au.com.hsw.orders.domain.jsIso
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.todayLocal
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The bell's own calls (the web app's supabaseApi lowStock, newItems, overdueInvoices, dismissals and dismiss, and reminders.ts dueReminders).
 * The other checks reuse the Order, Admin, Sales and Stock transfers repositories, with the same calls the web makes.
 */
@Singleton
class NoticesRepository @Inject constructor(private val client: SupabaseClient, @ApplicationContext private val context: Context) {
    private fun ids(list: List<String>) = buildJsonObject { put("p_stores", JsonArray(list.map(::JsonPrimitive))) }
    private fun counted(rows: List<JsonObject>) = rows.map { Counted(it.str("store_id").orEmpty(), it.str("vendor_no").orEmpty(), it.num("items").toInt()) }

    /** Items running low, counted per store and vendor (migration 017). */
    suspend fun lowStock(storeIds: List<String>): List<Counted> =
        if (storeIds.isEmpty()) emptyList() else counted(client.postgrest.rpc("low_stock_by_vendor", ids(storeIds)).rows())

    /** Items NAV marks as NEW, counted per store and vendor (migration 017). */
    suspend fun newItems(storeIds: List<String>): List<Counted> =
        if (storeIds.isEmpty()) emptyList() else counted(client.postgrest.rpc("new_items_by_vendor", ids(storeIds)).rows())

    /** Purchasing promotions that began in the last 7 days, per store and vendor (migration 108). */
    suspend fun newPromos(storeIds: List<String>): List<PromoCounted> =
        if (storeIds.isEmpty()) emptyList() else client.postgrest.rpc("new_promos_by_vendor", ids(storeIds)).rows<JsonObject>().map {
            PromoCounted(it.str("store_id").orEmpty(), it.str("vendor_no").orEmpty(), it.num("items").toInt(), it.str("starts").orEmpty(), it.str("ends").orEmpty())
        }

    /** Tax invoices past their due date with something still owing. */
    suspend fun overdueInvoices(storeIds: List<String>): List<OverdueInvoice> {
        if (storeIds.isEmpty()) return emptyList()
        return client.from("documents").select(Columns.raw("store_id,doc_number,customer_name,total_cents,due_date,payments(amount_cents)")) {
            filter { eq("doc_type", "Tax Invoice"); isIn("status", listOf("open", "part_paid")); lt("due_date", todayLocal()); isIn("store_id", storeIds) }
            order("due_date", Order.ASCENDING); limit(300)
        }.rows<JsonObject>().map { d ->
            val paid = (d["payments"] as? JsonArray).orEmpty().sumOf { (it as? JsonObject)?.num("amount_cents")?.toLong() ?: 0L }
            OverdueInvoice(d.str("store_id").orEmpty(), d.str("doc_number").orEmpty(), d.str("customer_name").orEmpty(), d.num("total_cents").toLong() - paid, d.str("due_date").orEmpty())
        }.filter { it.balanceCents > 0 }
    }

    // Hidden notices. A copy is kept on the phone too, as the web keeps one in the browser, so a hide still works if the table cannot be reached.
    private val prefs get() = context.getSharedPreferences("hsw", Context.MODE_PRIVATE)
    private fun localKey() = "hsw-hidden-notices:" + (client.auth.currentUserOrNull()?.id ?: "")
    private fun localHidden(): MutableMap<String, String> = runCatching {
        (lenient.parseToJsonElement(prefs.getString(localKey(), null) ?: "{}") as JsonObject).mapValues { (it.value as JsonPrimitive).content }.toMutableMap()
    }.getOrDefault(mutableMapOf())

    /** What this person has hidden, and until when: the phone's copy and their rows in notice_dismissals. */
    suspend fun dismissals(): Map<String, String> {
        val now = Instant.now()
        val out = LinkedHashMap<String, String>()
        localHidden().forEach { (k, u) -> if ((parseInstant(u) ?: Instant.EPOCH) > now) out[k] = u }
        runCatching {
            client.from("notice_dismissals").select(Columns.raw("key,until")) { filter { gt("until", jsIso(now)) } }.rows<JsonObject>()
                .forEach { r -> out[r.str("key").orEmpty()] = r.str("until").orEmpty() }
        }
        return out
    }

    /** Hides these until then, on the phone and in notice_dismissals (only the person's own rows; Row Level Security sees to it). */
    suspend fun dismiss(keys: List<String>, until: String) {
        runCatching {
            val raw = localHidden(); keys.forEach { raw[it] = until }
            prefs.edit().putString(localKey(), JsonObject(raw.mapValues { JsonPrimitive(it.value) }).toString()).apply()
        }
        val uid = client.auth.currentUserOrNull()?.id ?: return
        client.from("notice_dismissals").upsert(keys.map { k -> buildJsonObject { put("user_id", uid); put("key", k); put("until", until) } }) { onConflict = "user_id,key" }
    }

    /** Open reminders that are due now or earlier, oldest first (at most 20). Nothing on any failure, as the web's dueReminders. */
    suspend fun dueReminders(now: Instant = Instant.now()): List<ReminderRef> = runCatching {
        client.from("ai_reminders").select(Columns.raw("id,text,due_at")) {
            filter { exact("done_at", null); lte("due_at", jsIso(now)) }
            order("due_at", Order.ASCENDING); limit(20)
        }.rows<JsonObject>().mapNotNull { o -> ReminderRef(o.str("id") ?: return@mapNotNull null, o.str("text") ?: return@mapNotNull null, o.str("due_at").orEmpty()) }
    }.getOrDefault(emptyList())
}
