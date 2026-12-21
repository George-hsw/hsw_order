package au.com.hsw.orders.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.core.net.toUri
import au.com.hsw.orders.ui.components.MessageState

/** Shown instead of the app when the server no longer works with this version (AppVersion). */
@Composable
fun UpdateNeeded() {
    val context = LocalContext.current
    MessageState(
        title = "Update needed",
        detail = "This version of HSW Admin no longer works. Update it in Google Play, then open it again.",
        action = "Open Google Play",
        onRetry = { openPlay(context) },
    )
}

private fun openPlay(context: Context) {
    fun open(url: String) = context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    try { open("market://details?id=${context.packageName}") } catch (_: ActivityNotFoundException) {
        runCatching { open("https://play.google.com/store/apps/details?id=${context.packageName}") }
    }
}
