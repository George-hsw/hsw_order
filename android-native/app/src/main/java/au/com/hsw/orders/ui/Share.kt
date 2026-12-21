package au.com.hsw.orders.ui

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

// Handing a file to another app, the phone's form of the web app's downloads (and of native.ts saveOrShare in the phone build): the
// file is written to the app's cache (cache/shared, the only folder the FileProvider offers) and passed with read permission only.

private fun shared(context: Context, name: String, bytes: ByteArray): Uri {
    val dir = File(context.cacheDir, "shared").apply { mkdirs() }
    val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), " ").trim().ifEmpty { "file" }
    val file = File(dir, safe).apply { writeBytes(bytes) }
    return FileProvider.getUriForFile(context, "${context.packageName}.files", file)
}

/**
 * "Download": the share sheet, to save the file, print it or send it on, with Open (a viewer) offered first. Optional subject, text and
 * recipient go to an email app as the start of a message, with the file attached. Returns false when there is nothing that can take it.
 */
fun shareFile(context: Context, name: String, mime: String, bytes: ByteArray, subject: String? = null, text: String? = null, to: String? = null, withView: Boolean = true): Boolean = runCatching {
    val uri = shared(context, name, bytes)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = mime; putExtra(Intent.EXTRA_STREAM, uri); putExtra(Intent.EXTRA_TITLE, name)
        subject?.let { putExtra(Intent.EXTRA_SUBJECT, it) }
        text?.let { putExtra(Intent.EXTRA_TEXT, it) }
        to?.takeIf { it.isNotEmpty() }?.let { putExtra(Intent.EXTRA_EMAIL, arrayOf(it)) }
        clipData = ClipData.newRawUri(name, uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(send, name).apply {
        if (withView) putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, mime); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }))
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    })
}.isSuccess

/** "Preview": opens the file in a viewer (the web opens the PDF in a new tab). Falls back to the share sheet when no viewer is set up. */
fun openFile(context: Context, name: String, mime: String, bytes: ByteArray): Boolean = runCatching {
    val uri = shared(context, name, bytes)
    val view = Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, mime); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK) }
    context.startActivity(Intent.createChooser(view, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}.isSuccess
