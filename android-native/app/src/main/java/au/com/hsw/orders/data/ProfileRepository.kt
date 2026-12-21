package au.com.hsw.orders.data

import au.com.hsw.orders.domain.missingColumn
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class ProfileRepository @Inject constructor(private val client: SupabaseClient) {
    /** Who this person is and which stores they work in. Row Level Security already limits what comes back. */
    suspend fun load(email: String, userId: String): Access = coroutineScope {
        // Asked on its own, so a database without the column (before migration 095) loads everyone exactly as before.
        val storeAccount = async { storeAccount(userId) }
        // The three reads go together, not one after another: this is what the app waits on before Home.
        val stores = async { client.from("stores").select(Columns.list("id", "name", "code", "active")) { order("name", Order.ASCENDING) }.decodeList<StoreRow>() }
        val people = async {
            client.from("app_users")
                .select(Columns.list("user_id", "email", "full_name", "active", "is_admin", "sees_all_sales", "is_operations", "ai_enabled")) { order("full_name", Order.ASCENDING) }
                .decodeList<AppUser>()
        }
        // Who is in which store, and as what: a store's manager may change its ordering preferences. An extra: if it fails, nobody manages.
        val members = async { runCatching { client.from("store_members").select(Columns.list("user_id", "store_id", "role")).decodeList<Member>() }.getOrDefault(emptyList()) }
        buildAccess(email, userId, people.await(), stores.await(), members.await(), storeAccount.await())
    }

    /**
     * Whether this login is a store's shared login (app_users.is_store_account). Until the database has the column, PostgREST answers 42703 and
     * nobody is a store login. Any other failure is not hidden: it fails the profile load, as the other reads do.
     */
    suspend fun storeAccount(userId: String): Boolean = try {
        client.from("app_users").select(Columns.raw("is_store_account")) { filter { eq("user_id", userId) } }
            .rows<JsonObject>().firstOrNull()?.let { (it["is_store_account"] as? JsonPrimitive)?.booleanOrNull } ?: false
    } catch (e: PostgrestRestException) {
        if (missingColumn(e.code)) false else throw e
    }
}
