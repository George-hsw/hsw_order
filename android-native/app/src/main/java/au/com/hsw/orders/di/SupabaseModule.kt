package au.com.hsw.orders.di

import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.data.sendStaffSession
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.github.jan.supabase.realtime.Realtime
import io.ktor.client.engine.okhttp.OkHttp
import okhttp3.Dispatcher
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object SupabaseModule {
    /** The same Supabase project as the web app, with the same public anon key; Row Level Security decides what a person sees. */
    @Provides
    @Singleton
    fun supabase(): SupabaseClient = createSupabaseClient(BuildConfig.SUPABASE_URL, BuildConfig.SUPABASE_ANON_KEY) {
        sendStaffSession(BuildConfig.SUPABASE_URL) // x-staff-session while a staff member has a store device unlocked; nothing otherwise
        install(Auth)
        install(Postgrest)
        install(Realtime) // live order lines and transfer requests, as the web app
        // OkHttp sends at most 5 requests at a time to one server by default: the bell's checks then hold up the screen just opened.
        httpEngine = OkHttp.create { config { dispatcher(Dispatcher().apply { maxRequests = 64; maxRequestsPerHost = 24 }) } }
    }
}
