package au.com.hsw.orders.data

import au.com.hsw.orders.BuildConfig
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import javax.inject.Inject
import javax.inject.Singleton

/** A message the screen shows as it is: the edge function's own words, or the screen's fallback. */
class FunctionError(message: String) : Exception(message)

/** A map of plain values as a JSON object (for an edge function's body). */
fun jsonOf(map: Map<String, Any?>): JsonObject = JsonObject(map.mapValues { (_, v) -> toJson(v) })

private fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is Boolean -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { it.key.toString() to toJson(it.value) })
    is List<*> -> JsonArray(v.map(::toJson))
    else -> JsonPrimitive(v.toString())
}

/** Calls an edge function as the signed-in person, as the web's supabase.functions.invoke and fetch do. */
@Singleton
class Functions @Inject constructor(private val client: SupabaseClient) {
    private val http by lazy { HttpClient(OkHttp) { sendStaffSession() } }

    /** The reply: whether the status was OK, and the JSON it sent (null when it sent none). A network failure throws `fallback`. */
    suspend fun raw(name: String, body: JsonObject, fallback: String): Pair<Boolean, JsonObject?> {
        val token = client.auth.currentSessionOrNull()?.accessToken ?: throw FunctionError("Please sign in again.")
        val res = try {
            http.post("${BuildConfig.SUPABASE_URL}/functions/v1/$name") {
                header("Authorization", "Bearer $token"); header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json); setBody(body.toString())
            }
        } catch (e: Exception) { if (e is CancellationException) throw e; throw FunctionError(fallback) }
        val o = runCatching { lenient.parseToJsonElement(res.bodyAsText()) as? JsonObject }.getOrNull()
        return res.status.isSuccess() to o
    }

    /** A function that answers with a file (an item's photo): its bytes, or null when it sent none, refused, or could not be reached. */
    suspend fun bytes(name: String, body: JsonObject): ByteArray? {
        val token = client.auth.currentSessionOrNull()?.accessToken ?: return null
        val res = try {
            http.post("${BuildConfig.SUPABASE_URL}/functions/v1/$name") {
                header("Authorization", "Bearer $token"); header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json); setBody(body.toString())
            }
        } catch (e: Exception) { if (e is CancellationException) throw e; return null }
        if (!res.status.isSuccess() || res.contentType()?.match(ContentType.Application.Json) == true) return null
        return res.readRawBytes().takeIf { it.isNotEmpty() }
    }

    /** supabase.functions.invoke: the function's own error message when it gives one, else the fallback. */
    suspend fun invoke(name: String, body: JsonObject, fallback: String): JsonObject {
        val (ok, o) = raw(name, body, fallback)
        val err = o?.str("error")
        if (!ok || err != null || o == null) throw FunctionError(err ?: fallback)
        return o
    }
}

/** The words to show for a failure: an edge function's or the database's own message, else the fallback. */
fun Throwable.said(fallback: String): String = if (this is FunctionError) message ?: fallback else plain(fallback)
