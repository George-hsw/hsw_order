package au.com.hsw.orders.data

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import au.com.hsw.orders.R
import au.com.hsw.orders.domain.reminderWhen
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

private const val CHANNEL = "george-reminders"
private const val TAG = "george-reminder"
private const val PREFS = "george-reminders"
private const val SHOWN = "shown"
private const val SCHEDULED = "scheduled"

/**
 * Reminders the person saved with George, shown as a phone notification when each falls due, as well as in the bell (as on the web). Each
 * notification offers Done, which marks the reminder done as the bell's Done does; Done in the bell takes the notification away. The reminders
 * are read from the database whenever George becomes available, so ones saved on the web are notified here too.
 */
@Singleton
class GeorgeReminders @Inject constructor(@ApplicationContext private val context: Context) {
    private val work get() = WorkManager.getInstance(context)

    /** Notifies this reminder when it is due (at once if it is due already, unless it was shown before). */
    fun schedule(id: String, text: String, due: Instant) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit().putStringSet(SCHEDULED, prefs.getStringSet(SCHEDULED, emptySet()).orEmpty() + id).apply()
        val wait = (due.toEpochMilli() - System.currentTimeMillis()).coerceAtLeast(0)
        work.enqueueUniqueWork(
            "$TAG:$id", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<ReminderWorker>().setInitialDelay(wait, TimeUnit.MILLISECONDS).addTag(TAG)
                .setInputData(workDataOf("id" to id, "text" to text, "due" to due.toEpochMilli())).build(),
        )
    }

    /** Matches the notifications to the open reminders: each open one is scheduled, and ones done elsewhere are taken off. */
    fun sync(open: List<OpenReminder>) {
        val ids = open.map { it.id }.toSet()
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // a reminder done on the web or another phone no longer notifies here
        prefs.getStringSet(SCHEDULED, emptySet()).orEmpty().filter { it !in ids }.forEach { work.cancelUniqueWork("$TAG:$it") }
        open.forEach { schedule(it.id, it.text, it.dueAt) }
        val shown = prefs.getStringSet(SHOWN, emptySet()).orEmpty()
        shown.filter { it !in ids }.forEach { NotificationManagerCompat.from(context).cancel(it.hashCode()) }
        prefs.edit().putStringSet(SHOWN, shown.filter { it in ids }.toSet()).putStringSet(SCHEDULED, ids).apply()
    }

    /** Marked done (in the bell or elsewhere on this phone): it is no longer notified, and a notification already showing goes. */
    fun done(id: String) {
        work.cancelUniqueWork("$TAG:$id")
        NotificationManagerCompat.from(context).cancel(id.hashCode())
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit().putStringSet(SHOWN, prefs.getStringSet(SHOWN, emptySet()).orEmpty() - id).putStringSet(SCHEDULED, prefs.getStringSet(SCHEDULED, emptySet()).orEmpty() - id).apply()
    }

    /** On sign-out: nothing of this person's is shown on the phone afterwards. */
    fun clear() {
        work.cancelAllWorkByTag(TAG)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getStringSet(SHOWN, emptySet()).orEmpty().forEach { NotificationManagerCompat.from(context).cancel(it.hashCode()) }
        prefs.edit().clear().apply()
    }

    companion object {
        fun channel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.getSystemService(NotificationManager::class.java)
                    .createNotificationChannel(NotificationChannel(CHANNEL, "George reminders", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Reminders you saved with George, when they are due." })
            }
        }

        /** The reminders this phone notifies itself (scheduled or already shown), so a pushed copy of one is not shown twice. */
        fun localIds(context: Context): Set<String> = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).let {
            it.getStringSet(SCHEDULED, emptySet()).orEmpty() + it.getStringSet(SHOWN, emptySet()).orEmpty()
        }

        fun mayNotify(context: Context) = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }
}

/** Shows one reminder that is due. A reminder is shown once, however often the list is read again. */
class ReminderWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val id = inputData.getString("id") ?: return Result.success()
        val text = inputData.getString("text") ?: ""
        val due = Instant.ofEpochMilli(inputData.getLong("due", System.currentTimeMillis()))
        val prefs = applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val shown = prefs.getStringSet(SHOWN, emptySet()).orEmpty()
        if (id in shown || !GeorgeReminders.mayNotify(applicationContext)) return Result.success()
        GeorgeReminders.channel(applicationContext)
        val open = applicationContext.packageManager.getLaunchIntentForPackage(applicationContext.packageName)?.let {
            PendingIntent.getActivity(applicationContext, id.hashCode(), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val done = PendingIntent.getBroadcast(
            applicationContext, id.hashCode(), Intent(applicationContext, ReminderDoneReceiver::class.java).putExtra("id", id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(R.drawable.ic_george)
            .setContentTitle("Reminder: $text")
            .setContentText("Due ${reminderWhen(due)}.")
            .setStyle(NotificationCompat.BigTextStyle().bigText("$text\nDue ${reminderWhen(due)}."))
            .setContentIntent(open).setAutoCancel(true)
            .addAction(0, "Done", done)
            .build()
        try { NotificationManagerCompat.from(applicationContext).notify(id.hashCode(), n) } catch (_: SecurityException) { return Result.success() }
        prefs.edit().putStringSet(SHOWN, shown + id).apply()
        return Result.success()
    }
}

@EntryPoint
@InstallIn(SingletonComponent::class)
interface ReminderEntry { fun george(): GeorgeRepository }

/** Done on a reminder's notification: marks it done as the person (as the bell's Done does), then takes the notification away. */
class ReminderDoneReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val pending = goAsync()
        val repo = EntryPointAccessors.fromApplication(context.applicationContext, ReminderEntry::class.java).george()
        CoroutineScope(Dispatchers.IO).launch {
            try { if (repo.finishReminder(id)) { NotificationManagerCompat.from(context).cancel(id.hashCode()); GeorgeBridge.remindersChanged() } } finally { pending.finish() } // the bell drops it too
        }
    }
}
