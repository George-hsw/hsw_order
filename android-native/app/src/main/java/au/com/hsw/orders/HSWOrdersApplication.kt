package au.com.hsw.orders

import android.app.Application
import au.com.hsw.orders.data.Usage
import dagger.hilt.android.HiltAndroidApp
import io.github.jan.supabase.SupabaseClient
import javax.inject.Inject

@HiltAndroidApp
class HSWOrdersApplication : Application() {
    @Inject lateinit var client: SupabaseClient

    override fun onCreate() {
        super.onCreate()
        Usage.init(this, client) // the usage log for the admin's Analytics tab
    }
}
