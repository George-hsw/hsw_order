package au.com.hsw.orders.domain

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

// The notification bell: what needs attention, worked out from live data each time (the web app's src/lib/notifications.ts, line for line).
// Pure rules over plain inputs, so they are tested and nothing can be made up: a notice exists only while its condition is true.

enum class NoticeLevel(val key: String, val rank: Int) { Bad("bad", 0), Warn("warn", 1), Info("info", 2) }

/** Where a notice's button goes: a web view name (order, docs, transfers, closures, stores, sales, analytics). `vendor` and `show` open Order on that vendor, filtered. */
data class Target(val view: String, val storeId: String? = null, val vendor: String? = null, val show: String? = null)

/** done: on a reminder notice, the reminder's id, so the bell offers Done (which marks the reminder done instead of hiding it for a day). */
data class Notice(val key: String, val level: NoticeLevel, val title: String, val detail: String? = null, val go: Target? = null, val group: String, val done: String? = null)

const val COPIED_DAYS = 2 // an order copied for NAV this long ago and not marked ordered is flagged
/** How long a notice stays hidden once dismissed. Information comes back after a week; anything that needs action, tomorrow. */
fun hideHours(level: NoticeLevel): Int = if (level == NoticeLevel.Info) 24 * 7 else 24
const val MAX_FINDINGS = 3
const val OPS_DAYS = 7 // how long operations hears of a store's answer
const val LOW_CAP = 4 // vendors listed one by one for low stock; the rest are summed into one line
const val NEW_CAP = 2

data class StoreRef(val id: String, val name: String)
data class Counted(val storeId: String, val vendorNo: String, val items: Int)
/** A purchasing promotion that began in the last 7 days (new_promos_by_vendor, migration 108); [starts] and [ends] are yyyy-mm-dd. */
data class PromoCounted(val storeId: String, val vendorNo: String, val items: Int, val starts: String, val ends: String)
data class OrderRef(val storeId: String, val vendorNo: String, val status: String, val copiedAt: String?, val cost: Double = 0.0)
data class OverdueInvoice(val storeId: String, val docNumber: String, val customerName: String, val balanceCents: Long, val dueDate: String)
/** A transfer request from a closing store that is still waiting for this store's answer. */
data class TransferRef(val id: String, val storeId: String, val fromStoreName: String, val lines: Int, val units: Int)
/** A request that a store has answered or received, as operations hears of it. */
data class OpsRequestRef(val id: String, val closureName: String, val fromStoreName: String, val toStoreName: String, val status: String, val declineReason: String, val at: String?)
/** Price update labels operations sent that still wait at a store. [latest] is when the newest was sent, so a new send is heard of even after an earlier one was hidden. */
data class PriceLabelRef(val storeId: String, val items: Int, val latest: String)
/** One per store from its waiting price update lines (each a store id and when it was added). */
fun priceLabelRefs(rows: List<Pair<String, String>>): List<PriceLabelRef> {
    val by = LinkedHashMap<String, PriceLabelRef>()
    for ((store, added) in rows) {
        val p = by[store] ?: PriceLabelRef(store, 0, "")
        by[store] = PriceLabelRef(store, p.items + 1, if (added > p.latest) added else p.latest)
    }
    return by.values.toList()
}
data class SyncRef(val storeId: String, val finishedAt: String, val ok: Boolean, val message: String?)

data class NoticeInput(
    val now: Instant,
    val isAdmin: Boolean,
    val stores: List<StoreRef>, // the stores the person can use
    val customerOrders: List<CustomerOrderNeed> = emptyList(),
    val lowStock: List<Counted> = emptyList(),
    val orderNeeds: List<OrderNeed>? = null, // what each vendor needs ordering; when it is there, it replaces the low-stock lines
    val newItems: List<Counted> = emptyList(),
    val newPromos: List<PromoCounted> = emptyList(), // purchasing promotions just opened, for the stores this person orders for
    val orders: List<OrderRef> = emptyList(),
    val overdue: List<OverdueInvoice> = emptyList(),
    val syncs: List<SyncRef> = emptyList(),
    val transfers: List<TransferRef>? = null, // requests waiting for an answer
    val opsRequests: List<OpsRequestRef>? = null, // for operations: every request, so a store's answer is heard of
    val priceLabels: List<PriceLabelRef>? = null, // price update labels waiting at the person's stores
    val staleAfterHours: Int? = null,
    val summary: Boolean = false, // operations and admin: counts instead of one line per order, invoice or vendor
    val salesWeekEnds: List<String>? = null, // admin: week_end (yyyy-mm-dd) of every loaded Sales week
    val findings: List<Finding>? = null, // admin
    val zone: ZoneId = ZoneId.systemDefault(),
)

private fun plural(n: Int, one: String, many: String = one + "s") = "$n ${if (n == 1) one else many}"
private fun ms(iso: String?): Long = parseInstant(iso)?.toEpochMilli() ?: Long.MIN_VALUE
private fun dayCount(a: String, b: Instant): Long = Math.floorDiv(b.toEpochMilli() - ms(a), 86_400_000L)
private fun aud(n: Double) = money(Math.round(n * 100)) // the web order.ts money(): en-AU currency

/** The most recent Sunday before today (a Sales week ends on a Sunday), as yyyy-mm-dd in local time. */
fun lastSunday(now: Instant, zone: ZoneId = ZoneId.systemDefault()): String {
    val d = now.atZone(zone).toLocalDate()
    val dow = d.dayOfWeek.value % 7 // JavaScript's getDay: Sunday 0
    return d.minusDays(if (dow == 0) 7L else dow.toLong()).toString()
}

/** The week that just ended is not loaded yet. Reports go out on Monday, so Monday itself is not flagged. */
fun salesWeekMissing(weekEnds: List<String>, now: Instant, zone: ZoneId = ZoneId.systemDefault()): String? {
    if (weekEnds.isEmpty()) return null // nothing has ever been loaded: that is a setup matter, not a late report
    val expected = lastSunday(now, zone)
    val latest = weekEnds.sorted().last()
    if (latest >= expected) return null
    if (now.atZone(zone).dayOfWeek.value == 1) return null
    return expected
}

fun buildNotices(i: NoticeInput): List<Notice> {
    val out = mutableListOf<Notice>()
    val name = i.stores.associate { it.id to it.name }
    val multi = i.stores.size > 1
    fun at(storeId: String) = if (multi) " at ${name[storeId] ?: "a store"}" else ""

    // Operations and admin read a short summary of counts, not one line for every order, invoice or vendor.
    if (i.summary) {
        fun storesOf(ids: List<String>) = ids.toSet().size
        fun ofStores(ids: List<String>): String { val n = storesOf(ids); return if (n > 1) " across $n stores" else "" }
        if (i.customerOrders.isNotEmpty()) out += Notice("sum:customers", NoticeLevel.Bad, "${plural(i.customerOrders.size, "customer order")} waiting${ofStores(i.customerOrders.map { it.storeId })}", "Each needs ordering, then marking as ordered.", Target("order"), "Customers")
        if (i.overdue.isNotEmpty()) out += Notice("sum:overdue", NoticeLevel.Bad, "${plural(i.overdue.size, "invoice")} overdue${ofStores(i.overdue.map { it.storeId })}", "${money(i.overdue.sumOf { it.balanceCents })} is past its due date.", Target("docs"), "Money")
        val toOrder = i.orderNeeds?.filter { it.items > 0 }.orEmpty()
        if (toOrder.isNotEmpty()) out += Notice(
            "sum:toorder", if (toOrder.any { it.customers > 0 }) NoticeLevel.Bad else NoticeLevel.Warn,
            "${plural(toOrder.sumOf { it.items }, "item")} to order from ${plural(storesOf(toOrder.map { it.vendorNo }), "vendor")}${ofStores(toOrder.map { it.storeId })}",
            "About ${aud(toOrder.sumOf { it.cost })} at cost. Open Order to review the prepared orders.", Target("order"), "Orders",
        )
        val copied = i.orders.filter { it.status == "copied" && it.copiedAt != null && dayCount(it.copiedAt, i.now) >= COPIED_DAYS }
        if (copied.isNotEmpty()) out += Notice("sum:copied", NoticeLevel.Warn, "${plural(copied.size, "order")} copied $COPIED_DAYS+ days ago, not marked ordered${ofStores(copied.map { it.storeId })}", "The store should enter the LS order number, or delete the order.", Target("order"), "Orders")
        val open = i.orders.filter { it.status == "open" }
        if (open.isNotEmpty()) out += Notice("sum:open", NoticeLevel.Info, "${plural(open.size, "order")} being prepared${ofStores(open.map { it.storeId })}", null, Target("order"), "Orders")
        val fresh = i.newItems.sumOf { it.items }
        if (fresh != 0) out += Notice("sum:new", NoticeLevel.Info, "${plural(fresh, "new item")} from LS", null, Target("order"), "Stock")
        val sus = i.findings.orEmpty().filter { it.severity != Severity.Low }
        if (sus.isNotEmpty()) {
            val high = sus.count { it.severity == Severity.High }
            val logins = sus.count { Regex("sign", RegexOption.IGNORE_CASE).containsMatchIn(it.title) }
            out += Notice("sum:security:${sus.size}:$high", if (high > 0) NoticeLevel.Bad else NoticeLevel.Warn, "${plural(sus.size, "thing")} to review in Analytics", "${plural(logins, "suspicious sign-in")}, $high high priority. Open Analytics for who and where.", Target("analytics"), "Security")
        }
    }

    // Customers waiting: the most urgent thing a store has.
    for (n in if (i.summary) emptyList() else i.customerOrders) {
        val first = n.lines.firstOrNull { !it.vendor.isNullOrEmpty() }
        out += Notice(
            "co:${n.id}", NoticeLevel.Bad, "${n.customerName} is waiting on an order${at(n.storeId)}",
            "${n.docNumber}: ${n.lines.joinToString(", ") { l -> "${l.qty} × ${if (l.code.isNotEmpty()) l.code + " " else ""}${l.description}" }}. Order it, then mark it ordered.",
            if (first != null) Target("order", n.storeId, first.vendor) else Target("docs"), "Customers",
        )
    }

    // Stock offered by a closing store: waiting for the store to accept, lower or decline it.
    for (t in i.transfers.orEmpty()) {
        out += Notice(
            "transfer:${t.id}", NoticeLevel.Warn,
            if (t.fromStoreName.isNotEmpty()) "Stock transfer from ${t.fromStoreName}${at(t.storeId)} to copy" else "Management asks you${at(t.storeId)} to order items",
            "${plural(t.lines, "item")}, ${plural(t.units, "unit")} ${if (t.fromStoreName.isNotEmpty()) "to receive" else "to order"}. Copy it into LS, then mark it done.",
            Target("transfers", t.storeId), "Transfers",
        )
    }

    // Price update labels from operations: there until the store has given every item a label type, or removed it.
    for (p in i.priceLabels.orEmpty()) {
        if (p.items < 1) continue
        out += Notice(
            "pricelabels:${p.storeId}:${p.latest}", NoticeLevel.Warn,
            "Price update: ${plural(p.items, "item")}${at(p.storeId)} ${if (p.items == 1) "needs a new label" else "need new labels"}",
            "Sent by operations for a price change. Open Labels, choose Price updates, then print.",
            Target("labels", p.storeId), "Labels",
        )
    }

    // For operations: a store's answer, and the stock arriving, for a week after it happens.
    for (r in i.opsRequests.orEmpty()) {
        if (r.at == null || (r.status != "accepted" && r.status != "declined" && r.status != "received")) continue
        if (dayCount(r.at, i.now) >= OPS_DAYS) continue
        val from = r.fromStoreName.isNotEmpty()
        out += Notice(
            "closure:${r.id}:${r.status}", if (r.status == "declined") NoticeLevel.Warn else NoticeLevel.Info,
            if (from) "${r.toStoreName.ifEmpty { "A store" }} ${r.status} stock from ${r.fromStoreName}" else "${r.toStoreName.ifEmpty { "A store" }} ${r.status} your request to order items",
            when (r.status) {
                "declined" -> "${r.closureName}.${if (r.declineReason.isNotEmpty()) " They said: ${r.declineReason}." else ""} Offer it to another store."
                "accepted" -> "${r.closureName}. They will copy it into LS and tell you when it is ${if (from) "received" else "done"}."
                else -> "${r.closureName}. It is ${if (from) "received" else "done"}."
            },
            Target("closures"), "Transfers",
        )
    }

    // Money owed.
    val owing = LinkedHashMap<String, MutableList<OverdueInvoice>>()
    for (o in i.overdue) owing.getOrPut(o.storeId) { mutableListOf() } += o
    for ((storeId, list) in if (i.summary) emptyMap() else owing) {
        val oldest = list.sortedWith { a, b -> if (a.dueDate < b.dueDate) -1 else 1 }[0]
        out += Notice(
            "overdue:$storeId", NoticeLevel.Bad, "${plural(list.size, "invoice")} overdue${at(storeId)}",
            "${money(list.sumOf { it.balanceCents })} is past its due date. Oldest: ${oldest.docNumber} for ${oldest.customerName}, due ${oldest.dueDate}.",
            Target("docs"), "Money",
        )
    }

    // Stock.
    fun biggest(list: List<Counted>) = list.sortedWith(compareByDescending<Counted> { it.items }.then { a, b -> localeCompare(a.vendorNo, b.vendorNo) }.then { a, b -> localeCompare(a.storeId, b.storeId) })
    val low = biggest(if (i.orderNeeds != null || i.summary) emptyList() else i.lowStock)
    for (l in low.take(LOW_CAP)) {
        out += Notice("low:${l.storeId}:${l.vendorNo}", NoticeLevel.Warn, "${plural(l.items, "item")} low at ${l.vendorNo}${at(l.storeId)}", "Under the weeks of stock this store aims to hold, at the pace they sell.", Target("order", l.storeId, l.vendorNo, "low"), "Stock")
    }
    if (low.size > LOW_CAP) out += Notice("low:more", NoticeLevel.Warn, "${plural(low.size - LOW_CAP, "more vendor")} with items running low", "${low.drop(LOW_CAP).sumOf { it.items }} items in all. Choose a vendor on the Order tab and use its Low stock filter.", Target("order"), "Stock")
    // What needs ordering, a vendor at a time, biggest first: a customer waiting makes it urgent.
    if (i.orderNeeds != null && !i.summary) {
        // A suggestion under the vendor's minimum order value is held back from the bell (an open order for that vendor counts towards it). A customer waiting is never held back.
        val openCost = HashMap<String, Double>()
        for (o in i.orders) if (o.status == "open") openCost["${o.storeId}:${o.vendorNo}"] = (openCost["${o.storeId}:${o.vendorNo}"] ?: 0.0) + o.cost
        fun heldBack(n: OrderNeed) = n.customers == 0 && movCheck(n.vendorNo, n.cost + (openCost["${n.storeId}:${n.vendorNo}"] ?: 0.0))?.met == false
        val needs = i.orderNeeds.filter { it.items > 0 && !heldBack(it) }
            .sortedWith(compareByDescending<OrderNeed> { it.cost }.then { a, b -> localeCompare(a.vendorNo, b.vendorNo) }.then { a, b -> localeCompare(a.storeId, b.storeId) })
        for (n in needs.take(LOW_CAP)) {
            out += Notice(
                "need:${n.storeId}:${n.vendorNo}", if (n.customers > 0) NoticeLevel.Bad else NoticeLevel.Warn, "${plural(n.items, "item")} to order from ${n.vendorNo}${at(n.storeId)}",
                "About ${aud(n.cost)} at cost${if (n.customers > 0) ", ${plural(n.customers, "item")} for waiting customers" else ""}${if (n.held > 0) ", ${plural(n.held, "item")} for you to decide" else ""}. A prepared order is ready to review.",
                Target("order", n.storeId, n.vendorNo), "Stock",
            )
        }
        if (needs.size > LOW_CAP) out += Notice("need:more", NoticeLevel.Warn, "${plural(needs.size - LOW_CAP, "more vendor")} need ordering", "${needs.drop(LOW_CAP).sumOf { it.items }} items in all. Open Order to see them.", Target("order"), "Stock")
    }
    // Stock that has not refreshed, or a sync that failed. A person with one or two stores sees each; the admin sees one line for all.
    val staleH = i.staleAfterHours ?: 36
    val lastSync = HashMap<String, SyncRef>()
    for (r in i.syncs) { val had = lastSync[r.storeId]; if (had == null || r.finishedAt > had.finishedAt) lastSync[r.storeId] = r }
    val failed = mutableListOf<StoreRef>()
    val stale = mutableListOf<StoreRef>()
    for (s in i.stores) {
        val r = lastSync[s.id] ?: continue // never synced: the Stores tab shows that, and it is not news
        if (!r.ok) failed += s
        else if (i.now.toEpochMilli() - ms(r.finishedAt) > staleH * 3_600_000L) stale += s
    }
    fun names(l: List<StoreRef>) = l.take(5).joinToString(", ") { it.name } + if (l.size > 5) " and more" else ""
    if (i.isAdmin) {
        if (failed.isNotEmpty()) out += Notice("syncfail", NoticeLevel.Bad, "The LS sync failed for ${plural(failed.size, "store")}", names(failed) + ". Stores shows the reason.", Target("stores"), "Admin")
        if (stale.isNotEmpty()) out += Notice("stale", NoticeLevel.Warn, "${plural(stale.size, "store")} ${if (stale.size == 1) "has" else "have"} not refreshed from LS", names(stale) + ".", Target("stores"), "Admin")
    } else {
        for (s in failed + stale) out += Notice("stale:${s.id}", NoticeLevel.Warn, "Stock${if (multi) " at ${s.name}" else ""} has not refreshed", "Check the figures against LS before you order.", null, "Stock")
    }

    // Orders.
    for (o in if (i.summary) emptyList() else i.orders) {
        if (o.status != "copied" || o.copiedAt == null) continue
        val days = dayCount(o.copiedAt, i.now)
        if (days >= COPIED_DAYS) out += Notice("copied:${o.storeId}:${o.vendorNo}", NoticeLevel.Warn, "${o.vendorNo} order${at(o.storeId)} was copied $days days ago", "Enter the LS order number and mark it ordered, or delete it if it was not used.", Target("order", o.storeId, o.vendorNo), "Orders")
    }

    // A purchasing promotion just opened: one line per vendor for 7 days. The key matches the push's (push_new_promos), so hiding it here
    // stops the push too.
    for (p in (if (i.summary) emptyList() else i.newPromos).sortedByDescending { it.items }.take(NEW_CAP + 1)) {
        out += Notice("promo:${p.storeId}:${p.vendorNo}:${p.starts}", NoticeLevel.Info, "New promotion buying period open now: ${p.vendorNo}${at(p.storeId)}",
            "${plural(p.items, "item")} on a promotional cost until ${shortDay(p.ends)}. Ask George for the best promo buys.", Target("order", p.storeId, p.vendorNo, "promo"), "Orders")
    }

    // Information.
    val fresh = biggest(if (i.summary) emptyList() else i.newItems)
    for (l in fresh.take(NEW_CAP)) {
        out += Notice("new:${l.storeId}:${l.vendorNo}", NoticeLevel.Info, "${plural(l.items, "new item")} in ${l.vendorNo}${at(l.storeId)}", "LS marks them as new. See whether the store wants them.", Target("order", l.storeId, l.vendorNo, "new"), "Stock")
    }
    if (fresh.size > NEW_CAP) out += Notice("new:more", NoticeLevel.Info, "${plural(fresh.size - NEW_CAP, "more vendor")} with new items", "${fresh.drop(NEW_CAP).sumOf { it.items }} new items in all.", Target("order"), "Stock")

    // Admin.
    if (i.isAdmin) {
        val missing = i.salesWeekEnds?.let { salesWeekMissing(it, i.now, i.zone) }
        if (missing != null) out += Notice("salesweek:$missing", NoticeLevel.Warn, "This week’s Sales reports are not loaded", "The newest week loaded ends before $missing. Open Sales, Upload to add the three Power BI files.", Target("sales"), "Admin")
        val f = (if (i.summary) emptyList() else i.findings.orEmpty()).filter { it.severity != Severity.Low }
        val used = HashSet<String>()
        f.take(MAX_FINDINGS).forEach { x ->
            val k = "finding:${x.who}:${x.title}:${x.at}"
            var u = k; var n = 2
            while (u in used) u = "$k#${n++}"
            used += u
            out += Notice(u, if (x.severity == Severity.High) NoticeLevel.Bad else NoticeLevel.Warn, x.title, "${x.who}. ${x.detail}", Target("analytics"), "Admin")
        }
        if (f.size > MAX_FINDINGS) out += Notice("findings:more", NoticeLevel.Info, "${f.size - MAX_FINDINGS} more to look at in Analytics", null, Target("analytics"), "Admin")
    }

    // Stable: within a group the biggest come first, as added.
    return out.sortedWith(compareBy<Notice> { it.level.rank }.then { a, b -> localeCompare(a.group, b.group) })
}

/** Drop the ones a person has hidden for now. `hidden` maps a notice key to when it comes back (ISO). */
fun visible(all: List<Notice>, hidden: Map<String, String>, now: Instant): List<Notice> =
    all.filter { n -> val until = hidden[n.key]; until == null || ms(until) <= now.toEpochMilli() }

fun hideUntil(level: NoticeLevel, now: Instant): String = jsIso(now.plusMillis(hideHours(level) * 3_600_000L))

/** The badge: how many are showing, and whether any is urgent. */
data class Badge(val count: Int, val urgent: Boolean)
fun badge(shown: List<Notice>) = Badge(shown.size, shown.any { it.level == NoticeLevel.Bad })

/** A reminder that is due, as the bell reads it. */
data class ReminderRef(val id: String, val text: String, val dueAt: String)
const val MAX_REMINDER_NOTICES = 5

/** Reminders the person set (with George) that are due now or earlier: one line each, the oldest first, and a count of the rest. */
fun reminderNotices(list: List<ReminderRef>, now: Instant, zone: ZoneId = ZoneId.systemDefault()): List<Notice> {
    val t = now.toEpochMilli()
    val due = list.filter { parseInstant(it.dueAt)?.let { d -> d.toEpochMilli() <= t } == true }.sortedBy { ms(it.dueAt) }
    val out = due.take(MAX_REMINDER_NOTICES).map { r ->
        Notice(
            "reminder:${r.id}", if (t - ms(r.dueAt) > 86_400_000L) NoticeLevel.Bad else NoticeLevel.Warn, "Reminder: ${r.text}",
            "Due ${reminderWhen(parseInstant(r.dueAt) ?: now, zone)}.", null, "Reminders", r.id,
        )
    }.toMutableList()
    if (due.size > MAX_REMINDER_NOTICES) out += Notice("reminder:more", NoticeLevel.Info, "${plural(due.size - MAX_REMINDER_NOTICES, "more reminder")} due", "Ask George: \"What are my reminders?\"", null, "Reminders")
    return out
}

/** A due date (yyyy-mm-dd) before today, in local time: an invoice past this is overdue. */
fun todayLocal(now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): String = LocalDate.ofInstant(now, zone).toString()
