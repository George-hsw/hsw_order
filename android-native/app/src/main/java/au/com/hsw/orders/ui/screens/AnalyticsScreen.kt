package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.AppEvent
import au.com.hsw.orders.domain.KIND_LABEL
import au.com.hsw.orders.domain.NO_PLACE_LABEL
import au.com.hsw.orders.domain.Person
import au.com.hsw.orders.domain.Place
import au.com.hsw.orders.domain.SYDNEY
import au.com.hsw.orders.domain.SeenPlace
import au.com.hsw.orders.domain.Severity
import au.com.hsw.orders.domain.UsePeriod
import au.com.hsw.orders.domain.byHour
import au.com.hsw.orders.domain.byStore
import au.com.hsw.orders.domain.daily
import au.com.hsw.orders.domain.findings
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.jsIso
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.mapLink
import au.com.hsw.orders.domain.periodStart
import au.com.hsw.orders.domain.quietPeople
import au.com.hsw.orders.domain.summarise
import au.com.hsw.orders.domain.topErrors
import au.com.hsw.orders.domain.userRows
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant

/** "5 Nov, 5:00 pm" in Sydney time, or "never" (the web's when()). */
fun usageWhen(iso: String?): String = if (iso.isNullOrEmpty()) "never" else transferWhen(iso, SYDNEY)

private fun sevChip(s: Severity) = when (s) { Severity.High -> "Look now" to Tone.Bad; Severity.Medium -> "Worth a look" to Tone.Warn; Severity.Low -> "For information" to Tone.Plain }

/** The usage log as read, and whether there was more than could be shown. */
private data class Log(val events: List<AppEvent>, val truncated: Boolean)

/** Admin only (web Analytics.tsx): the usage analytics, or the AI assistant's health and settings. */
@Composable
fun AnalyticsScreen(vm: AdminViewModel, onMessage: (String) -> Unit) {
    var ai by rememberSaveable { mutableStateOf(false) }
    if (ai) AiScreen(vm, onMessage) { ai = false } else UsageScreen(vm) { ai = true }
}

/** Who is using the app, what they do, what breaks, and anything unusual. Built from the usage log (migration 013). */
@Composable
private fun UsageScreen(vm: AdminViewModel, onAi: () -> Unit) {
    val s by vm.state.collectAsState()
    var period by rememberSaveable { mutableStateOf(UsePeriod.Week) }
    var allActivity by remember { mutableStateOf(false) }
    var reload by remember { mutableStateOf(0) }
    var log by remember { mutableStateOf<Log?>(null) }
    var failed by remember { mutableStateOf(false) }
    // Always read back 30 days so a new device can be told from a known one, then narrow to the chosen period on screen.
    val reach = if (period == UsePeriod.Quarter) 90 else 30
    LaunchedEffect(reach, reload) {
        log = null; failed = false
        try { val (e, t) = vm.repo.events(Instant.now().minusMillis(reach * 86_400_000L)); log = Log(e, t) }
        catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); failed = true }
    }
    LaunchedEffect(Unit) { runCatching { vm.repo.pruneEvents() } } // keeps six months, quietly
    val uris = LocalUriHandler.current

    val d = s.data
    val all = log?.events.orEmpty()
    val stores = d?.stores.orEmpty()
    val people = d?.people.orEmpty()
    val events = remember(all, period) { val from = jsIso(periodStart(period)); all.filter { it.at >= from } }
    val sum = remember(events) { summarise(events) }
    val names = remember(stores) { stores.associate { it.id to it.name } }
    val persons = remember(people) { people.map { Person(it.email.lowercase(), it.fullName, it.active) } }
    val days = maxOf(7, minOf(period.days, 30))
    val perDay = remember(all, days) { daily(all, days) }
    val hours = remember(events) { byHour(events) }
    val storeUse = remember(events) { byStore(events) }
    val users = remember(events, persons) { userRows(events, persons) }
    val quiet = remember(all, persons) { quietPeople(all, persons) }
    val issues = remember(all) { findings(all) }
    val errors = remember(events) { topErrors(events) }
    val quietStores = remember(stores, storeUse) { val seen = storeUse.map { it.storeId }.toSet(); stores.filter { it.active && it.id !in seen } }
    val dayLabel = { day: String -> "${day.substring(8).toInt()}/${day.substring(5, 7).toInt()}" }
    val n = { v: Int -> v.toString() }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Who is using the app, what they do, what goes wrong, and anything unusual.", detail = "Times are Sydney time.")
                Segmented(UsePeriod.entries.map { it to it.label }, period, { period = it })
                Actions {
                    HswButton("Refresh", { reload++ }, primary = false)
                    HswButton("AI assistant", onAi, primary = false)
                }
            }
        }
        val l = log
        when {
            failed -> item(key = "failed") { StateBlock("Could not load the usage log", "Has migration 013 been applied? Check your connection and try again.", error = true, onRetry = { reload++ }) }
            l == null || d == null -> item(key = "loading") { LoadingBlock() }
            else -> {
                if (l.truncated) item(key = "cut") { Note("There is more activity than can be shown, so this is the newest part of the period.", bad = true) }
                item(key = "issues") {
                    VizCard {
                        SectionHead("Needs a look", "Plain rules over the last 24 hours. They point at things worth checking; none is proof of anything.")
                        if (issues.isEmpty()) Muted("Nothing unusual in the last 24 hours.")
                        issues.forEachIndexed { i, f ->
                            if (i > 0) Rule()
                            val (label, tone) = sevChip(f.severity)
                            Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                                ToneChip(label, tone)
                                Text(f.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                Text("${f.who}. ${f.detail}", style = MaterialTheme.typography.bodyMedium)
                                Muted(usageWhen(f.at))
                            }
                        }
                    }
                }
                item(key = "kpis") {
                    Kpis {
                        StatTile("People who used it", n(sum.users), "${persons.count { it.active }} active accounts", Modifier.weight(1f))
                        StatTile("Sign-ins", n(sum.sessions), modifier = Modifier.weight(1f))
                        StatTile("Orders copied for NAV", n(sum.copied), "${sum.ordered} marked as ordered", Modifier.weight(1f))
                        StatTile("Orders deleted", n(sum.deleted), modifier = Modifier.weight(1f))
                        StatTile("Errors", n(sum.errors), if (sum.errors > 0) "See below" else "None", Modifier.weight(1f))
                    }
                }
                item(key = "days") {
                    ChartCard("Each day", "People who used the app and sign-ins",
                        TableData(listOf("Day", "People", "Sign-ins", "Orders copied"), perDay.reversed().map { listOf(it.day, n(it.users), n(it.sessions), n(it.copied)) }),
                        legend = { Legend(listOf(VizTone.Ty to "People", VizTone.Ly to "Sign-ins")) },
                    ) {
                        ColumnChart(perDay.map { dayLabel(it.day) }, listOf(ColumnSeries("People", VizTone.Ty, perDay.map { it.users.toDouble() }), ColumnSeries("Sign-ins", VizTone.Ly, perDay.map { it.sessions.toDouble() })),
                            fmt = { jsNum(it) }, label = "People and sign-ins each day")
                    }
                }
                item(key = "hours") {
                    ChartCard("Time of day", "Sign-ins by hour", TableData(listOf("Hour", "Sign-ins"), hours.mapIndexed { h, c -> listOf("$h:00", n(c)) })) {
                        ColumnChart(hours.indices.map { it.toString() }, listOf(ColumnSeries("Sign-ins", VizTone.Ly, hours.map { it.toDouble() })), fmt = { jsNum(it) },
                            label = "Sign-ins by hour of the day", height = 176.dp)
                    }
                }
                item(key = "stores") {
                    ChartCard("Stores by activity", "Orders opened, copied and so on",
                        TableData(listOf("Store", "Actions", "People", "Orders copied", "Last active"), storeUse.map { listOf(names[it.storeId] ?: "Unknown", n(it.events), n(it.users), n(it.copied), usageWhen(it.last)) }),
                    ) {
                        BarList(storeUse.take(10).map { BarRow(it.storeId, names[it.storeId] ?: "Unknown", it.events.toDouble(), n(it.events), "${it.users} ${if (it.users == 1) "person" else "people"}, ${it.copied} copied") },
                            empty = "No store activity in this period.")
                        if (quietStores.isNotEmpty()) Muted("No activity from: ${quietStores.joinToString(", ") { it.name }}.")
                    }
                }
                item(key = "people") {
                    VizCard {
                        SectionHead("People", "Newest first")
                        if (users.isEmpty()) Muted("Nobody used the app in this period.")
                        users.forEachIndexed { i, u ->
                            if (i > 0) Rule()
                            Column(verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
                                Text(u.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                if (u.name != u.email) Muted(u.email)
                                Cells(listOf("Sign-ins" to n(u.sessions), "Orders" to n(u.orders), "Errors" to (if (u.errors > 0) n(u.errors) else "–"), "Last seen" to usageWhen(u.lastSeen), "Device" to u.device.ifEmpty { "–" }))
                                Text("Where they signed in", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
                                PlaceCell(u.place) { uris.openUri(it) }
                            }
                        }
                        if (users.isNotEmpty()) Muted("Where they signed in is what each person chose to share from their own device when they signed in. “Chose not to share” means they said no. It is cleared with the rest of the usage log after six months.")
                        if (quiet.isNotEmpty()) Muted("Active accounts with no activity in the last $reach days: ${quiet.joinToString(", ") { it.name }}.")
                    }
                }
                item(key = "errors") {
                    VizCard {
                        SectionHead("Errors", "What went wrong, most common first")
                        if (errors.isEmpty()) Muted("No errors in this period.")
                        else VizTable(TableData(listOf("What happened", "Where", "Times", "People", "Last"), errors.map { listOf(it.message, it.where.ifEmpty { "–" }, n(it.count), n(it.people), usageWhen(it.last)) }))
                    }
                }
                item(key = "recent") {
                    VizCard {
                        SectionHead("Recent activity", "The latest ${if (allActivity) 40 else 10} actions")
                        VizTable(TableData(listOf("Did", "When", "Person", "Store"), events.take(if (allActivity) 40 else 10).map { e ->
                            val what = (e.detail["tab"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: (e.detail["view"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                            listOf((KIND_LABEL[e.kind] ?: e.kind) + (what?.let { ": $it" } ?: ""), usageWhen(e.at),
                                people.firstOrNull { it.email.lowercase() == e.email }?.fullName ?: e.email, e.storeId?.let { names[it] } ?: "–")
                        }))
                        if (!allActivity && events.size > 10) HswButton("Show the latest 40", { allActivity = true }, primary = false)
                    }
                }
            }
        }
    }
}

/** Label and value pairs, one a line (the web's stacked table cells at phone width). */
@Composable
private fun Cells(cells: List<Pair<String, String>>) {
    cells.forEach { (k, v) ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(k, color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
            Text(v, style = MaterialTheme.typography.bodyMedium.tabular(), fontWeight = FontWeight.SemiBold)
        }
    }
}

/** Where someone last signed in: the place with a map link, or why there is none. */
@Composable
private fun PlaceCell(p: SeenPlace?, open: (String) -> Unit) {
    when (val place = p?.place) {
        null -> Text("–", style = MaterialTheme.typography.bodyMedium)
        is Place.None -> Muted(NO_PLACE_LABEL[place.status] ?: place.status)
        is Place.Shared -> Column {
            Text("View on map", Modifier.heightIn(min = HswSize.hit).clickable(role = Role.Button) { runCatching { open(mapLink(place.lat, place.lng)) } }.padding(vertical = HswSize.spaceXs),
                color = HswColor.link, style = MaterialTheme.typography.bodyMedium, textDecoration = TextDecoration.Underline)
            Muted("${jsFixed(place.lat, 4)}, ${jsFixed(place.lng, 4)}, about ${jsNum(place.acc)} m, ${usageWhen(p.at)}")
        }
    }
}
