package au.com.hsw.orders.data

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import au.com.hsw.orders.domain.GEORGE_PHOTO_SIDE
import au.com.hsw.orders.domain.MAX_DATA_URL
import au.com.hsw.orders.domain.isImageFile
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** A photo ready to send to George: as a JPEG data URL, and as a picture for the thumbnail and the label reader. */
class PreparedPhoto(val dataUrl: String, val bitmap: Bitmap)

/** Photos for George (the web's image.ts and ocr.ts): shrunk on the phone before anything is sent, and label codes read on the phone. */
@Singleton
class GeorgePhotos @Inject constructor(@ApplicationContext private val context: Context, private val local: QuoteLocal) {
    /** A file for the camera app to take a photo into. */
    fun cameraFile(): Uri = local.cameraFile()

    /** A JPEG, PNG, WebP or HEIC photo of a sane size. */
    fun usable(uri: Uri): Boolean {
        val type = context.contentResolver.getType(uri)
        val size = runCatching { context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null } }.getOrNull()
            ?: runCatching { context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } }.getOrNull() ?: 0L
        return isImageFile(type, size)
    }

    /** At most 1024 on the longer side, re-encoded as JPEG with the quality lowered until it is small enough to send. Throws with a plain message. */
    suspend fun prepare(uri: Uri): PreparedPhoto = withContext(Dispatchers.IO) {
        val bmp = try { local.fittedPhoto(uri, GEORGE_PHOTO_SIDE) } catch (e: Exception) { throw IllegalArgumentException("That photo could not be used.") }
        for (q in listOf(80, 65, 50, 35)) {
            val jpeg = ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, q, it) }.toByteArray()
            val dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP)
            if (dataUrl.length <= MAX_DATA_URL) return@withContext PreparedPhoto(dataUrl, bmp)
        }
        bmp.recycle()
        throw IllegalArgumentException("That photo is too big to send. Try a closer, simpler shot.")
    }

    /** The text on a label, read on the phone: the photo itself never leaves the phone for this step. Throws when it cannot be read (readLabel turns that into nothing found). */
    suspend fun text(bitmap: Bitmap): String {
        val reader = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
            return suspendCancellableCoroutine { c ->
                reader.process(InputImage.fromBitmap(bitmap, 0))
                    .addOnSuccessListener { if (c.isActive) c.resume(it.text) }
                    .addOnFailureListener { if (c.isActive) c.resumeWithException(it) }
            }
        } finally { reader.close() }
    }
}
