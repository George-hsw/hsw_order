package au.com.hsw.orders.domain

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// What the admin's Analytics tab shows, worked out from the usage log: the web app's src/lib/analytics/model.ts and place.ts. No network here,
// so every rule is unit-tested. Times are compared as the ISO text the database gives, as the web does.

data class AppEvent(
    val id: Long,
    val at: String, // ISO time
    val email: String,
    val storeId: String?,
    val sessionId: String,
    val kind: String,
    val detail: JsonObject,
    val device: String,
    val deviceId: String,
)

object Kinds {
    const val SESSION = "session_start"; const val TAB = "tab_view"; const val STARTED = "order_started"; const val COPIED = "order_copied"
    const val ORDERED = "order_ordered"; const val DELETED = "order_deleted"; const val SALES = "sales_view"; const val UPLOAD = "upload"
    const val ERROR = "error"; const val PLACE = "sign_in_location"
}

val KIND_LABEL = mapOf(
    "session_start" to "Signed in", "tab_view" to "Opened a tab", "order_started" to "Started an order", "order_copied" to "Copied an order for NAV",
    "order_ordered" to "Marked ordered in NAV", "order_deleted" to "Deleted an order", "sales_view" to "Looked at sales", "upload" to "Uploaded sales reports",
    "error" to "Hit an error", "sign_in_location" to "Shared where they signed in",
)

val SYDNEY: ZoneId = ZoneId.of("Australia/Sydney")
private val DAY_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd")
private val JS_ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

/** JavaScript's date.toISOString(): always milliseconds and Z, so it compares with the database's text the way the web compares. */
fun jsIso(t: Instant): String = JS_ISO.format(t)

private fun instantOf(iso: String): Instant = parseInstant(iso) ?: Instant.EPOCH

/** The calendar day (yyyy-mm-dd) of a time in Sydney, where head office works. */
fun dayKey(iso: String): String = dayKey(instantOf(iso))
fun dayKey(t: Instant): String = DAY_FMT.format(t.atZone(SYDNEY))
fun hourOf(iso: String): Int = instantOf(iso).atZone(SYDNEY).hour

enum class UsePeriod(val days: Int, val label: String) { Day(1, "Last 24 hours"), Week(7, "Last 7 days"), Month(30, "Last 30 days"), Quarter(90, "Last 90 days") }
fun periodStart(p: UsePeriod, now: Instant = Instant.now()): Instant = now.minusMillis(p.days * 86_400_000L)

data class UsageSummary(val users: Int, val sessions: Int, val started: Int, val copied: Int, val ordered: Int, val deleted: Int, val errors: Int, val events: Int)

fun summarise(events: List<AppEvent>): UsageSummary {
    val users = HashSet<String>(); val sessions = HashSet<String>()
    var started = 0; var copied = 0; var ordered = 0; var deleted = 0; var errors = 0
    for (e in events) {
        users += e.email
        if (e.sessionId.isNotEmpty()) sessions += e.sessionId
        when (e.kind) { Kinds.STARTED -> started++; Kinds.COPIED -> copied++; Kinds.ORDERED -> ordered++; Kinds.DELETED -> deleted++; Kinds.ERROR -> errors++ }
    }
    return UsageSummary(users.size, sessions.size, started, copied, ordered, deleted, errors, events.size)
}

data class DayUse(val day: String, val users: Int, val sessions: Int, val copied: Int)

/** One row per day for the last `days` days (oldest first), counting distinct people and sessions, with quiet days included as zero. */
fun daily(events: List<AppEvent>, days: Int, now: Instant = Instant.now()): List<DayUse> {
    val keys = (days - 1 downTo 0).map { dayKey(now.minusMillis(it * 86_400_000L)) }
    class Acc { val users = HashSet<String>(); val sessions = HashSet<String>(); var copied = 0 }
    val by = LinkedHashMap<String, Acc>().apply { keys.forEach { put(it, Acc()) } }
    for (e in events) {
        val d = by[dayKey(e.at)] ?: continue
        d.users += e.email
        if (e.sessionId.isNotEmpty()) d.sessions += e.sessionId
        if (e.kind == Kinds.COPIED) d.copied++
    }
    return keys.map { k -> by.getValue(k).let { DayUse(k, it.users.size, it.sessions.size, it.copied) } }
}

/** Sign-ins by hour of the day in Sydney (24 numbers). */
fun byHour(events: List<AppEvent>): List<Int> {
    val out = IntArray(24)
    for (e in events) if (e.kind == Kinds.SESSION) out[hourOf(e.at)]++
    return out.toList()
}

data class StoreUse(val storeId: String, val events: Int, val users: Int, val copied: Int, val last: String)

fun byStore(events: List<AppEvent>): List<StoreUse> {
    class Acc { var events = 0; val users = HashSet<String>(); var copied = 0; var last = "" }
    val m = LinkedHashMap<String, Acc>()
    for (e in events) {
        val id = e.storeId?.takeIf { it.isNotEmpty() } ?: continue
        val r = m.getOrPut(id) { Acc() }
        r.events++; r.users += e.email
        if (e.kind == Kinds.COPIED) r.copied++
        if (e.at > r.last) r.last = e.at
    }
    return m.map { (id, r) -> StoreUse(id, r.events, r.users.size, r.copied, r.last) }.sortedByDescending { it.events }
}

data class Person(val email: String, val name: String, val active: Boolean)
data class UserRow(val email: String, val name: String, val sessions: Int, val events: Int, val orders: Int, val errors: Int, val lastSeen: String, val device: String, val tabs: String, val place: SeenPlace?)

/** A place someone shared (or why not), with when. */
data class SeenPlace(val place: Place, val at: String)

fun userRows(events: List<AppEvent>, people: List<Person>): List<UserRow> {
    val names = people.associate { it.email.lowercase() to it.name }
    class Acc { val sessions = HashSet<String>(); var events = 0; var orders = 0; var errors = 0; var last = ""; var device = ""; val tabs = LinkedHashMap<String, Int>(); var place: SeenPlace? = null }
    val m = LinkedHashMap<String, Acc>()
    for (e in events) {
        val r = m.getOrPut(e.email) { Acc() }
        r.events++
        if (e.sessionId.isNotEmpty()) r.sessions += e.sessionId
        if (e.kind == Kinds.COPIED || e.kind == Kinds.ORDERED) r.orders++
        if (e.kind == Kinds.ERROR) r.errors++
        if (e.kind == Kinds.TAB) (e.detail["tab"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let { r.tabs[it] = (r.tabs[it] ?: 0) + 1 }
        if (e.at >= r.last) { r.last = e.at; if (e.device.isNotEmpty()) r.device = e.device }
        if (e.kind == Kinds.PLACE) { val p = placeOfDetail(e.detail); if (p != null && (r.place == null || e.at >= r.place!!.at)) r.place = SeenPlace(p, e.at) }
    }
    return m.map { (email, r) ->
        UserRow(
            email, names[email] ?: email, r.sessions.size, r.events, r.orders, r.errors, r.last, r.device,
            r.tabs.entries.sortedByDescending { it.value }.take(2).joinToString(", ") { it.key }, r.place,
        )
    }.sortedByDescending { it.lastSeen }
}

/** Active accounts with no event at all in the period: set up but not being used. */
fun quietPeople(events: List<AppEvent>, people: List<Person>): List<Person> {
    val seen = events.map { it.email }.toSet()
    return people.filter { it.active && it.email.lowercase() !in seen }
}

// ---------- unusual activity ----------

enum class Severity { High, Medium, Low }
data class Finding(val severity: Severity, val who: String, val title: String, val detail: String, val at: String)

val NIGHT = 0 to 5 // sign-ins from midnight up to 5am Sydney time
const val MANY_DEVICES = 3
const val BURST = 8
const val ERROR_SPIKE = 5
const val DELETE_SPIKE = 5
const val FAR_KM = 50.0 // a shared sign-in place this far from the person's previous one is worth a look

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.content

/**
 * Plain, visible rules over the log. They point at things worth a look; none of them is proof of anything. `events` should reach back further
 * than the last day so a new device can be told from a known one.
 */
fun findings(events: List<AppEvent>, now: Instant = Instant.now(), windowHours: Int = 24): List<Finding> {
    val out = ArrayList<Finding>()
    val from = jsIso(now.minusMillis(windowHours * 3_600_000L))
    val recent = events.filter { it.at >= from }
    val sorted = events.sortedBy { it.at }

    // A device this person has not used before, when they have used others.
    val known = HashMap<String, MutableSet<String>>()
    for (e in sorted) {
        if (e.deviceId.isEmpty()) continue
        val set = known.getOrPut(e.email) { LinkedHashSet() }
        if (e.kind == Kinds.SESSION && e.deviceId !in set && set.isNotEmpty() && e.at >= from) {
            out += Finding(Severity.Medium, e.email, "Signed in on a new device", "${e.device.ifEmpty { "Unknown device" }}. Earlier sign-ins were on ${set.size} other device${if (set.size == 1) "" else "s"}.", e.at)
        }
        set += e.deviceId
    }

    // A sign-in place far from the last one this person shared.
    val lastPlace = HashMap<String, Place.Shared>()
    for (e in sorted) {
        if (e.kind != Kinds.PLACE) continue
        val p = placeOfDetail(e.detail) as? Place.Shared ?: continue
        val prev = lastPlace[e.email]
        if (prev != null && e.at >= from) {
            val km = distanceKm(prev.lat, prev.lng, p.lat, p.lng)
            if (km >= FAR_KM) out += Finding(Severity.Medium, e.email, "Signed in far from usual", "About ${jsMathRound(km).toLong()} km from the last place they shared.", e.at)
        }
        lastPlace[e.email] = p
    }

    val perUser = LinkedHashMap<String, MutableList<AppEvent>>()
    for (e in recent) perUser.getOrPut(e.email) { ArrayList() } += e
    for ((email, list) in perUser) {
        val sessions = list.filter { it.kind == Kinds.SESSION }
        val devices = sessions.map { it.deviceId }.filter { it.isNotEmpty() }.toSet()
        if (devices.size >= MANY_DEVICES) out += Finding(Severity.High, email, "Signed in on ${devices.size} different devices", "In the last $windowHours hours: ${sessions.map { it.device }.filter { it.isNotEmpty() }.distinct().joinToString(", ")}.", sessions.last().at)
        val night = sessions.filter { val h = hourOf(it.at); h >= NIGHT.first && h < NIGHT.second }
        if (night.isNotEmpty()) out += Finding(Severity.Medium, email, "Signed in overnight", "${night.size} sign-in${if (night.size == 1) "" else "s"} between midnight and 5am Sydney time.", night.last().at)
        val hours = HashMap<String, Int>()
        for (e in sessions) { val k = e.at.take(13); hours[k] = (hours[k] ?: 0) + 1 }
        val burst = maxOf(0, hours.values.maxOrNull() ?: 0)
        if (burst >= BURST) out += Finding(Severity.Medium, email, "$burst sign-ins within an hour", "Many fresh sessions in a short time can mean a login problem or someone retrying.", sessions.last().at)
        val errs = list.filter { it.kind == Kinds.ERROR }
        if (errs.size >= ERROR_SPIKE) out += Finding(Severity.Medium, email, "${errs.size} errors", "Latest: ${(errs.last().detail.text("message") ?: "unknown").take(120)}", errs.last().at)
        val del = list.filter { it.kind == Kinds.DELETED }
        if (del.size >= DELETE_SPIKE) out += Finding(Severity.Medium, email, "${del.size} orders deleted", "A lot of deleting in one day. Check they meant to.", del.last().at)
    }
    val allErr = recent.filter { it.kind == Kinds.ERROR }
    if (allErr.size >= ERROR_SPIKE * 4) out += Finding(Severity.High, "Everyone", "${allErr.size} errors across the app", "${allErr.map { it.email }.toSet().size} people affected in the last $windowHours hours.", allErr.last().at)

    return out.sortedWith(compareBy<Finding> { it.severity.ordinal }.thenByDescending { it.at })
}

data class ErrorCount(val message: String, val count: Int, val people: Int, val last: String, val where: String)

/** The most common error messages in the events, with how many people hit each. */
fun topErrors(events: List<AppEvent>, n: Int = 8): List<ErrorCount> {
    class Acc(var where: String) { var count = 0; val people = HashSet<String>(); var last = "" }
    val m = LinkedHashMap<String, Acc>()
    for (e in events) {
        if (e.kind != Kinds.ERROR) continue
        val msg = (e.detail.text("message") ?: "Unknown error").take(140)
        val r = m.getOrPut(msg) { Acc(e.detail.text("where") ?: "") }
        r.count++; r.people += e.email
        if (e.at > r.last) { r.last = e.at; r.where = e.detail.text("where") ?: r.where }
    }
    return m.map { (msg, r) -> ErrorCount(msg, r.count, r.people.size, r.last, r.where) }.sortedByDescending { it.count }.take(n)
}

// ---------- place.ts ----------

/** A place someone shared when they signed in, or why there is none. */
sealed interface Place {
    val status: String
    data class Shared(val lat: Double, val lng: Double, val acc: Double) : Place { override val status get() = "shared" }
    data class None(override val status: String) : Place // declined, denied or unavailable
}

/** What the admin reads when there is no place to show. */
val NO_PLACE_LABEL = mapOf("declined" to "Chose not to share", "denied" to "Blocked in the browser", "unavailable" to "Not available on this device")

/** JavaScript's Math.round: halves go up, NaN stays NaN. */
fun jsMathRound(x: Double): Double = if (x.isNaN() || x.isInfinite()) x else floor(x + 0.5)

private fun round(n: Double, dp: Int): Double { val f = 10.0.pow(dp); return jsMathRound(n * f) / f }

fun roundedPlace(lat: Double, lng: Double, acc: Double): Place.Shared = Place.Shared(round(lat, 4), round(lng, 4), min(99999.0, maxOf(0.0, jsMathRound(acc))))

/** The place an event carries, or null when it carries none (or something that is not a place). */
fun placeOfDetail(detail: JsonObject?): Place? {
    val d = detail ?: return null
    val status = (d["status"] as? JsonPrimitive)?.takeIf { it.isString }?.content
    if (status == "declined" || status == "denied" || status == "unavailable") return Place.None(status)
    fun number(k: String) = (d[k] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
    val lat = number("lat"); val lng = number("lng")
    if (status == "shared" && lat != null && lng != null && abs(lat) <= 90 && abs(lng) <= 180) return Place.Shared(lat, lng, number("acc") ?: 0.0)
    return null
}

/** Straight-line distance between two places in kilometres (haversine). */
fun distanceKm(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
    fun rad(x: Double) = x * PI / 180
    val dLat = rad(bLat - aLat); val dLng = rad(bLng - aLng)
    val h = sin(dLat / 2).pow(2) + cos(rad(aLat)) * cos(rad(bLat)) * sin(dLng / 2).pow(2)
    return 6371 * 2 * asin(min(1.0, sqrt(h)))
}

fun mapLink(lat: Double, lng: Double): String { val a = jsNum(lat); val b = jsNum(lng); return "https://www.openstreetmap.org/?mlat=$a&mlon=$b#map=17/$a/$b" }
