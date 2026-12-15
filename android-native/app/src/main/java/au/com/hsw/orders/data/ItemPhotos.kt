package au.com.hsw.orders.data

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import javax.inject.Inject
import javax.inject.Singleton

/**
 * An item's photo, read from LS when the item is opened (the web's api.itemImage and ItemPhoto.tsx): the item-image function fetches it by
 * item number, so nothing is copied or stored. One request per item for as long as the app is open, so opening the same item again shows
 * its photo at once; only the latest few are kept in memory.
 */
@Singleton
class ItemPhotos @Inject constructor(private val functions: Functions) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val asked = object : LinkedHashMap<String, Deferred<ImageBitmap?>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Deferred<ImageBitmap?>>?) = size > KEPT
    }

    /** The photo, or null when LS has none or it cannot be reached. */
    suspend fun of(code: String): ImageBitmap? = synchronized(asked) {
        asked.getOrPut(code) { scope.async { runCatching { functions.bytes("item-image", jsonOf(mapOf("code" to code)))?.let(::decode) }.getOrNull() } }
    }.await()

    /** The picture no larger than a phone shows it, so a big photo does not fill the memory. */
    private fun decode(bytes: ByteArray): ImageBitmap? {
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
        if (size.outWidth <= 0 || size.outHeight <= 0) return null
        var sample = 1
        while (maxOf(size.outWidth, size.outHeight) / sample > MAX_SIDE) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
    }

    private companion object { const val KEPT = 24; const val MAX_SIDE = 1600 }
}

/** How a composable reaches the photos without a view model of its own. */
@EntryPoint
@InstallIn(SingletonComponent::class)
interface ItemPhotosEntry { fun itemPhotos(): ItemPhotos }
