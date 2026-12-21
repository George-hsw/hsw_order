package au.com.hsw.orders.domain

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** An error that closed the app: what it said, the version it happened in, and where in the code (read with that release's mapping.txt). */
data class Crash(val message: String, val version: String = "", val stack: String = "")

private const val STACK_MAX = 1200 // app_events allows 2,000 bytes for the whole detail

/** One line, short enough that nothing long or private is kept. */
fun errorText(message: Any?): String =
    (if (message is Throwable) message.message ?: message.javaClass.simpleName else (message ?: "Unknown error").toString()).replace(Regex("\\s+"), " ").take(200)

/** The first cause's type and its nearest lines of code: class, method and line only, never its message. */
fun crashStack(e: Throwable): String {
    var root = e
    repeat(10) { root = root.cause ?: return@repeat }
    return (listOf(root.javaClass.name) + root.stackTrace.take(15).map { "${it.className}.${it.methodName}:${it.lineNumber}" }).joinToString("\n").take(STACK_MAX)
}

fun Crash.toJson(): String = buildJsonObject { put("message", message); put("version", version); put("stack", stack) }.toString()

/** What the last run left. Before 0.1.15 only the message was kept, as plain text. */
fun crashFrom(saved: String): Crash = runCatching {
    val o = Json.parseToJsonElement(saved) as JsonObject
    fun s(k: String) = o[k]?.jsonPrimitive?.contentOrNull.orEmpty()
    Crash(s("message"), s("version"), s("stack"))
}.getOrElse { Crash(saved) }
