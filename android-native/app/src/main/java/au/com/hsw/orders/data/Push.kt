package au.com.hsw.orders.data

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import au.com.hsw.orders.MainActivity
import au.com.hsw.orders.R
import au.com.hsw.orders.domain.PushMessage
import au.com.hsw.orders.domain.Target
import au.com.hsw.orders.domain.pushChannelId
import au.com.hsw.orders.domain.pushExtras
import au.com.hsw.orders.domain.pushTarget
import dagger.Module
import dagger.Provides
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.SupabaseClient
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Registers this phone for push notifications for the signed-in person, and takes it off again on sign-out. With a Firebase project in the
 * build (app/google-services.json) it is [FcmPush]; without one it is [NoPush], which does nothing and says push is off, and the app then
 * never asks for permission for it. PARITY.md ("Push notifications").
 */
interface PushRegistrar {
    /** True only when this phone can really receive a push; the permission is asked for only then. */
    val enabled: Boolean
    suspend fun register(userId: String)
    suspend fun unregister()
}

/** Push is off: this build has no google-services.json, so Firebase is not set up. */
@Singleton
class NoPush @Inject constructor() : PushRegistrar {
    override val enabled = false
    override suspend fun register(userId: String) = Unit
    override suspend fun unregister() = Unit
}

@Module
@InstallIn(SingletonComponent::class)
object PushModule {
    @Provides @Singleton
    fun registration(@ApplicationContext context: Context, client: SupabaseClient): PushRegistration = pushRegistration(context, client)

    /** FCM when this build has a Firebase project, else push is off. */
    @Provides @Singleton
    fun registrar(@ApplicationContext context: Context, registration: PushRegistration): PushRegistrar =
        if (firebaseReady(context)) FcmPush(registration) else NoPush()
}

/** Shows a push on the phone, in its group's channel; a tap opens the app at the notice's screen. */
object PushNotices {
    private val TITLES = mapOf(
        "Customers" to ("Customer orders" to "Customer orders waiting to be ordered."),
        "Orders" to ("Orders" to "Orders copied for NAV and not marked ordered, and orders to check."),
        "Stock" to ("Stock" to "Stock transfers, items to order and new items."),
        "Money" to ("Invoices" to "Invoices past their due date."),
        "Admin" to ("Admin" to "Stores that have not refreshed from NAV, and sales weeks not loaded."),
        "Security" to ("Security" to "Things to review in Analytics."),
        "Reminders" to ("Reminders" to "Reminders you saved with George, sent from the server when they fall due."),
    )

    /** Each channel is made when the first notification for it arrives, so the phone's settings never list one that has nothing in it. */
    private fun channel(context: Context, group: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val (name, about) = TITLES[group] ?: return
        context.getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(pushChannelId(group), name, NotificationManager.IMPORTANCE_DEFAULT).apply { description = about })
    }

    fun show(context: Context, m: PushMessage) {
        if (!GeorgeReminders.mayNotify(context)) return
        channel(context, m.group)
        val id = (m.group + m.title).hashCode()
        val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .apply { m.go?.let { t -> pushExtras(t).forEach { (k, v) -> putExtra(k, v) } } }
        val tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(context, pushChannelId(m.group))
            .setSmallIcon(R.drawable.ic_bell)
            .setContentTitle(m.title)
            .apply { if (m.body.isNotEmpty()) setContentText(m.body).setStyle(NotificationCompat.BigTextStyle().bigText(m.body)) }
            .setContentIntent(tap).setAutoCancel(true)
            .build()
        try { NotificationManagerCompat.from(context).notify(id, n) } catch (_: SecurityException) { }
    }
}

/** A notification tap waiting for the app to show it (after sign-in, if the person is signed out). */
object DeepLinks {
    private val _pending = MutableStateFlow<Target?>(null)
    val pending: StateFlow<Target?> = _pending.asStateFlow()

    fun from(intent: Intent?) { intent?.extras?.let { e -> pushTarget { e.getString(it) } }?.let { _pending.value = it } }
    fun consume() { _pending.value = null }
}
