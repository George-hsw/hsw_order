package au.com.hsw.orders.data

import android.content.Context
import android.util.Log
import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.domain.missingRpc
import au.com.hsw.orders.domain.pushToShow
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dagger.hilt.android.AndroidEntryPoint
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.postgrest
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import kotlin.coroutines.cancellation.CancellationException
import kotlin.coroutines.resume

private const val TAG = "HswPush"

/** True when this build has a Firebase project (app/google-services.json was there when it was built), so the phone can receive a push. */
fun firebaseReady(context: Context): Boolean = runCatching {
    FirebaseApp.getApps(context).isNotEmpty() || FirebaseApp.initializeApp(context) != null
}.getOrDefault(false)

/** Push through Firebase Cloud Messaging, provided in place of [NoPush] when [firebaseReady] (PushModule). */
class FcmPush(private val registration: PushRegistration) : PushRegistrar {
    override val enabled = true
    override suspend fun register(userId: String) = registration.register(userId)
    override suspend fun unregister() = registration.unregister()
}

/** The FCM token. Auto-init is off (the manifest), so a token is made only when sign-in asks for one. */
class FirebaseTokens : PushTokens {
    override suspend fun current(): String? = runCatching { FirebaseMessaging.getInstance().token.awaitOrNull() }.getOrNull()
    override suspend fun delete() { runCatching { FirebaseMessaging.getInstance().deleteToken().awaitOrNull() } }
}

private suspend fun <T> Task<T>.awaitOrNull(): T? = suspendCancellableCoroutine { c ->
    addOnCompleteListener { t -> c.resume(if (t.isSuccessful) t.result else null) }
}

/**
 * The database's `register_push_device(p_token, p_platform, p_app_version)` and `unregister_push_device(p_token)`. Until the database has
 * them (PostgREST answers 404 / PGRST202) this logs once quietly and does nothing; nothing here ever reaches the person as an error.
 */
class SupabasePushServer(private val client: SupabaseClient) : PushServer {
    override suspend fun register(token: String) = call("register_push_device", buildJsonObject {
        put("p_token", token); put("p_platform", "android"); put("p_app_version", BuildConfig.VERSION_NAME)
    })

    override suspend fun unregister(token: String) = call("unregister_push_device", buildJsonObject { put("p_token", token) })

    private suspend fun call(name: String, args: JsonObject): Boolean = try {
        client.postgrest.rpc(name, args)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val missing = when (e) {
            is PostgrestRestException -> missingRpc(e.statusCode, e.code)
            is RestException -> missingRpc(e.statusCode, null)
            else -> false
        }
        if (missing) Log.i(TAG, "$name is not in the database yet; push stays off on the server") else Log.w(TAG, "$name failed: ${e.javaClass.simpleName}")
        false
    }
}

/** Who this phone registered for, and with which token. Left out of backups (res/xml), so a restored phone never thinks it is registered. */
class PrefsPushMemory(context: Context) : PushMemory {
    private val prefs = context.getSharedPreferences("hsw-push", Context.MODE_PRIVATE)
    override var user: String?
        get() = prefs.getString("user", null)
        set(v) { prefs.edit().putString("user", v).apply() }
    override var token: String?
        get() = prefs.getString("token", null)
        set(v) { prefs.edit().putString("token", v).apply() }
}

/** Builds the registration from the app's Supabase client. */
fun pushRegistration(context: Context, client: SupabaseClient) = PushRegistration(FirebaseTokens(), SupabasePushServer(client), PrefsPushMemory(context)) {
    runCatching { client.auth.awaitInitialization() }
    client.auth.currentUserOrNull()?.id
}

/**
 * Receives what Firebase delivers: a new token (registered in place of the old one while someone is signed in) and data messages, shown in
 * their bell group's channel by [PushNotices.show] unless nobody is signed in on this phone or it is a George reminder this phone notifies itself.
 */
@AndroidEntryPoint
class PushService : FirebaseMessagingService() {
    @Inject lateinit var registration: PushRegistration

    override fun onNewToken(token: String) {
        runBlocking { withTimeoutOrNull(20_000L) { registration.tokenChanged(token) } } // Firebase calls this off the main thread
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val m = pushToShow(message.data, registration.registered, GeorgeReminders.localIds(this)) ?: return
        PushNotices.show(this, m)
    }
}
