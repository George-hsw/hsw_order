package au.com.hsw.orders.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Order
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class ProfileRepository @Inject constructor(private val client: SupabaseClient) {
    /** Who this person is and which stores they work in. Row Level Security already limits what comes back. */
    suspend fun load(email: String, userId: String): Access {
        val stores = client.from("stores").select(Columns.list("id", "name", "code", "active")) { order("name", Order.ASCENDING) }.decodeList<StoreRow>()
        val people = client.from("app_users")
            .select(Columns.list("user_id", "email", "full_name", "active", "is_admin", "sees_all_sales", "is_operations", "ai_enabled")) { order("full_name", Order.ASCENDING) }
            .decodeList<AppUser>()
        // Who is in which store, and as what: a store's manager may change its ordering preferences. An extra: if it fails, nobody manages.
        val members = runCatching { client.from("store_members").select(Columns.list("user_id", "store_id", "role")).decodeList<Member>() }.getOrDefault(emptyList())
        return buildAccess(email, userId, people, stores, members)
    }
}
