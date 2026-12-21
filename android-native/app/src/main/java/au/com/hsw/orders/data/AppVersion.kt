package au.com.hsw.orders.data

import au.com.hsw.orders.BuildConfig
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.postgrest.postgrest
import kotlinx.coroutines.CancellationException
import javax.inject.Inject
import javax.inject.Singleton

/** Whether the server still works with this version of the app (migration 138, app_min_version). */
@Singleton
class AppVersion @Inject constructor(private val client: SupabaseClient) {
    /** Null when it could not be asked (offline, an error, a server without the function): the app then carries on as it is. */
    suspend fun tooOld(code: Int = BuildConfig.VERSION_CODE): Boolean? = try {
        code < client.postgrest.rpc("app_min_version").decodeAs<Int>()
    } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
}
