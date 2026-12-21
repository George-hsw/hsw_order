package au.com.hsw.orders.data

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A small cache kept on the device (the web app's persist.ts), so data that only changes overnight, such as a store's stock and sales
 * rates, is read from the phone after the first load. Everything is optional: if a file cannot be read or written, the app loads as before.
 * Nothing is trusted for more than a day, and it is emptied when anyone signs out or another person signs in.
 */
@Singleton
class Persist @Inject constructor(@ApplicationContext context: Context, client: SupabaseClient) {
    private val dir = File(context.noBackupFilesDir, "hsw-cache")
    private val json = Json { ignoreUnknownKeys = true }

    init {
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            client.auth.sessionStatus.collect { s ->
                when (s) {
                    is SessionStatus.NotAuthenticated -> clear()
                    is SessionStatus.Authenticated -> owner(s.session.user?.id.orEmpty())
                    else -> Unit
                }
            }
        }
    }

    private fun fileOf(key: String): File {
        val hash = MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(dir, hash)
    }

    /** The saved value for a key, only if it was saved with the same tag (what it was current as of) and is under a day old. */
    suspend fun <T> get(key: String, tag: String, serializer: KSerializer<T>): T? = withContext(Dispatchers.IO) {
        runCatching {
            val f = fileOf(key)
            if (!f.exists()) return@runCatching null
            val text = f.readText()
            val head = text.substringBefore('\n').split('\t', limit = 2)
            val at = head[0].toLong()
            if (head.getOrNull(1) != tag || System.currentTimeMillis() - at >= MAX_AGE) null
            else json.decodeFromString(serializer, text.substringAfter('\n'))
        }.getOrNull()
    }

    suspend fun <T> set(key: String, tag: String, serializer: KSerializer<T>, value: T) = withContext(Dispatchers.IO) {
        runCatching {
            dir.mkdirs()
            fileOf(key).writeText("${System.currentTimeMillis()}\t${tag.replace('\n', ' ')}\n" + json.encodeToString(serializer, value))
        }
        Unit
    }

    private fun clear() { runCatching { dir.listFiles()?.forEach { it.delete() } } }

    /** Another person on this phone starts with an empty cache. */
    private fun owner(userId: String) {
        runCatching {
            val f = File(dir, "owner")
            if (f.exists() && f.readText() == userId) return
            clear()
            dir.mkdirs()
            f.writeText(userId)
        }
    }

    private companion object { const val MAX_AGE = 24 * 3_600_000L }
}
