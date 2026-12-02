package au.com.hsw.orders.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import au.com.hsw.orders.domain.Photo
import au.com.hsw.orders.domain.QuoteInput
import au.com.hsw.orders.domain.fitWithin
import au.com.hsw.orders.domain.normalise
import au.com.hsw.orders.domain.quoteJson
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.max

/**
 * This phone's copy of the unfinished quote (the web keeps it in localStorage under hsw-quote-draft:<email>, with :at for when it last
 * changed). It is a file in the app's no-backup folder, so a customer's details are never copied to a cloud backup.
 */
@Singleton
class QuoteLocal @Inject constructor(@ApplicationContext private val context: Context) {
    private fun file(email: String): File {
        val hash = MessageDigest.getInstance("SHA-256").digest("hsw-quote-draft:$email".toByteArray()).joinToString("") { "%02x".format(it) }
        return File(File(context.noBackupFilesDir, "quote-drafts").apply { mkdirs() }, hash)
    }

    /** The saved draft and when it last changed (0 when there is none). */
    fun read(email: String): Pair<QuoteInput, Long>? = runCatching {
        val f = file(email)
        if (!f.exists()) return null
        val text = f.readText()
        normalise(quoteJson.decodeFromString(QuoteInput.serializer(), text.substringAfter('\n'))) to (text.substringBefore('\n').toLongOrNull() ?: 0L)
    }.getOrNull()

    fun write(email: String, q: QuoteInput) {
        runCatching { file(email).writeText("${System.currentTimeMillis()}\n" + quoteJson.encodeToString(QuoteInput.serializer(), q)) }
    }

    fun clear(email: String) { runCatching { file(email).delete() } }

    /** True when there is a quote in progress on this phone: it has a customer name or an item code (Tansel asks before replacing it). */
    fun busy(email: String): Boolean = read(email)?.first?.let { d -> d.customer.name.isNotEmpty() || d.lines.any { it.code.isNotEmpty() } } ?: false

    // ---------- Photos ----------

    /**
     * Reads a photo the person chose (or took), turns it the right way up, shrinks it and keeps it as a JPEG data URL: the web's
     * shrinkPhoto, with a white background so a see-through PNG does not turn black, and JPEG quality 0.75.
     */
    fun shrinkPhoto(uri: Uri): Photo {
        val out = fittedPhoto(uri, au.com.hsw.orders.domain.PHOTO_MAX)
        val (w, h) = out.width to out.height
        val jpeg = ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 75, it) }.toByteArray()
        out.recycle()
        val name = runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull() ?: "photo.jpg"
        return Photo(name.take(80), "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP), w.toDouble(), h.toDouble())
    }

    /** The photo the right way up, at most maxSide on the longer side, on white (so a see-through PNG does not turn black). Throws for something that is not a picture. */
    fun fittedPhoto(uri: Uri, maxSide: Int): Bitmap {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalArgumentException("Not a picture")
        val rotation = runCatching {
            resolver.openInputStream(uri)!!.use { s ->
                when (ExifInterface(s).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_TRANSPOSE -> 90
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180
                    ExifInterface.ORIENTATION_ROTATE_270, ExifInterface.ORIENTATION_TRANSVERSE -> 270
                    else -> 0
                }
            }
        }.getOrDefault(0)
        // read it at no more than twice the size kept, to save memory, then draw it at the exact size
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide * 2) sample *= 2
        val raw = resolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
            ?: throw IllegalArgumentException("Not a picture")
        val upright = if (rotation != 0) Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(rotation.toFloat()) }, true) else raw
        // the size comes from the picture as it is shown (the right way up), at full resolution
        val (fullW, fullH) = if (rotation == 90 || rotation == 270) bounds.outHeight to bounds.outWidth else bounds.outWidth to bounds.outHeight
        val (w, h) = fitWithin(fullW, fullH, maxSide)
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        Canvas(out).apply {
            drawColor(Color.WHITE)
            drawBitmap(upright, null, Rect(0, 0, w, h), Paint(Paint.FILTER_BITMAP_FLAG))
        }
        if (upright !== raw) upright.recycle()
        raw.recycle()
        return out
    }

    /** A file to take a photo into with the camera (cache/shared, which the FileProvider offers to the camera app). */
    fun cameraFile(): Uri {
        val dir = File(context.cacheDir, "shared").apply { mkdirs() }
        val f = File(dir, "camera-${System.currentTimeMillis()}.jpg")
        return androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", f)
    }
}
