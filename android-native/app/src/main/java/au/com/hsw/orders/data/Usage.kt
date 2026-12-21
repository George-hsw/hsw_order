package au.com.hsw.orders.data

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat
import au.com.hsw.orders.BuildConfig
import au.com.hsw.orders.domain.Crash
import au.com.hsw.orders.domain.Place
import au.com.hsw.orders.domain.crashFrom
import au.com.hsw.orders.domain.crashStack
import au.com.hsw.orders.domain.errorText
import au.com.hsw.orders.domain.toJson
import au.com.hsw.orders.domain.roundedPlace
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.postgrest.from
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID
import kotlin.coroutines.resume

/**
 * Small usage events for the admin's Analytics tab: the web app's src/lib/analytics/track.ts and location.ts. It never blocks the screen and never
 * throws: if the log cannot be written, the person carries on. The database fills in who it was, so an event cannot name someone else. No
 * quantities, passwords or file contents are sent.
 *
 * A "session" is one run of the app (the web's browser-tab session): one sign-in is recorded per run, and the sign-in place is asked for once per run.
 */
object Usage {
    private const val DEVICE_KEY = "hsw-orders-device"
    private const val CRASH_KEY = "hsw-orders-crash" // an error that closed the app, sent at the next start
    private const val DECLINED_KEY = "hsw-orders-place-declined:" // per account: when they last said "not now"
    private const val ASK_AGAIN_DAYS = 30L

    /** What the admin sees as the device: enough to tell this app from a browser, like the web's "Chrome on Windows". */
    const val DEVICE = "HSW app on Android"

    private var client: SupabaseClient? = null
    private var prefs: SharedPreferences? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val sessionId = rand()
    @Volatile private var started = false
    @Volatile private var placeDone = false
    private var errorsSent = 0
    private val sentErrors = HashSet<String>()

    private fun rand() = UUID.randomUUID().toString().replace("-", "").take(24)

    fun init(context: Context, client: SupabaseClient) {
        this.client = client
        prefs = context.getSharedPreferences("hsw", Context.MODE_PRIVATE)
        // The web records any error that reaches the screen. Here an uncaught error closes the app, so it is kept and sent when the app next starts.
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            runCatching { prefs?.edit()?.putString(CRASH_KEY, Crash(errorText(e), BuildConfig.VERSION_NAME, crashStack(e)).toJson())?.commit() }
            before?.uncaughtException(t, e)
        }
    }

    private fun deviceId(): String = runCatching {
        val p = prefs ?: return ""
        p.getString(DEVICE_KEY, null) ?: rand().also { p.edit().putString(DEVICE_KEY, it).apply() }
    }.getOrDefault("")

    private fun json(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is JsonElement -> v
        is Boolean -> JsonPrimitive(v)
        is Number -> JsonPrimitive(v)
        else -> JsonPrimitive(v.toString())
    }

    fun track(kind: String, detail: Map<String, Any?> = emptyMap(), storeId: String? = null) {
        val c = client ?: return
        try {
            if (c.auth.currentSessionOrNull() == null) return
            val row = buildJsonObject {
                put("kind", kind); put("detail", JsonObject(detail.mapValues { json(it.value) })); put("store_id", json(storeId?.takeIf { it.isNotEmpty() }))
                put("session_id", sessionId); put("device", DEVICE); put("device_id", deviceId())
            }
            scope.launch { runCatching { c.from("app_events").insert(row) } }
        } catch (_: Exception) { /* the log is never worth breaking the app for */ }
    }

    /** Records one sign-in per run of the app, and any error that closed the app last time. */
    fun startSession() {
        if (started) return
        started = true
        track("session_start", mapOf("version" to BuildConfig.VERSION_NAME))
        runCatching { prefs?.getString(CRASH_KEY, null)?.let { prefs?.edit()?.remove(CRASH_KEY)?.apply(); crashFrom(it).let { c -> trackError("screen", c.message, c.version, c.stack) } } }
    }

    /** Records a problem, at most five a run and each message once, trimmed so nothing long or private is kept. */
    fun trackError(where: String, message: Any?, version: String = BuildConfig.VERSION_NAME, stack: String = "") {
        if (message is CancellationException) return
        val text = errorText(message)
        synchronized(sentErrors) {
            if (errorsSent >= 5 || (where + text) in sentErrors) return
            errorsSent++
            sentErrors += where + text
        }
        track("error", mapOf("message" to text, "where" to where, "version" to version) + if (stack.isEmpty()) emptyMap() else mapOf("stack" to stack))
    }

    // ---------- where someone signs in (location.ts) ----------

    private fun record(p: Place) = track("sign_in_location", when (p) {
        is Place.Shared -> mapOf("status" to "shared", "lat" to p.lat, "lng" to p.lng, "acc" to p.acc.toLong())
        is Place.None -> mapOf("status" to p.status)
    })

    /** What to do about the sign-in place this run: nothing (done already), ask the person first, or read it straight away. */
    enum class PlaceStep { Nothing, Ask, Read }

    /**
     * Once per run: a phone with no location records "unavailable"; one that already allows it reads the place; otherwise a "not now" in the last
     * 30 days records "declined", and anything else asks the person first.
     */
    fun placeStep(context: Context, email: String): PlaceStep {
        if (placeDone) return PlaceStep.Nothing
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null || lm.allProviders.isEmpty()) { placeDone = true; record(Place.None("unavailable")); return PlaceStep.Nothing }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) { placeDone = true; return PlaceStep.Read }
        val t = prefs?.getLong(DECLINED_KEY + email, 0L) ?: 0L
        if (t > 0 && System.currentTimeMillis() - t < ASK_AGAIN_DAYS * 86_400_000L) { placeDone = true; record(Place.None("declined")); return PlaceStep.Nothing }
        return PlaceStep.Ask // not done until they answer, so a screen rebuilt before then asks again
    }

    /** They said no to our notice: recorded, and not asked again for 30 days. */
    fun placeDeclined(email: String) {
        placeDone = true
        runCatching { prefs?.edit()?.putLong(DECLINED_KEY + email, System.currentTimeMillis())?.apply() }
        record(Place.None("declined"))
    }

    /** The phone's own permission prompt said no. */
    fun placeDenied() { placeDone = true; record(Place.None("denied")) }

    /** Reads where the phone is (coarse, a cached fix up to 5 minutes old is fine, 10 seconds at most) and records it, rounded to about 10 metres. */
    fun recordPlace(context: Context) {
        placeDone = true
        scope.launch { record(currentPlace(context)) }
    }

    @SuppressLint("MissingPermission")
    private suspend fun currentPlace(context: Context): Place = try {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER).filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        val fresh = providers.mapNotNull { lm.getLastKnownLocation(it) }.filter { System.currentTimeMillis() - it.time < 5 * 60_000L }.maxByOrNull { it.time }
        val loc: Location? = fresh ?: providers.firstOrNull { it != LocationManager.PASSIVE_PROVIDER }?.let { provider ->
            withTimeoutOrNull(10_000L) {
                suspendCancellableCoroutine<Location?> { cont ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        val cancel = android.os.CancellationSignal()
                        cont.invokeOnCancellation { cancel.cancel() }
                        lm.getCurrentLocation(provider, cancel, ContextCompat.getMainExecutor(context)) { cont.resume(it) }
                    } else {
                        @Suppress("DEPRECATION")
                        lm.requestSingleUpdate(provider, { cont.resume(it) }, android.os.Looper.getMainLooper())
                    }
                }
            }
        }
        if (loc == null) Place.None("unavailable") else roundedPlace(loc.latitude, loc.longitude, loc.accuracy.toDouble())
    } catch (e: SecurityException) { Place.None("denied") } catch (e: Exception) { Place.None("unavailable") }
}
