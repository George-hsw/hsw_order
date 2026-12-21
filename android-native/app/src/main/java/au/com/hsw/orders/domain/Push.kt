package au.com.hsw.orders.domain

/**
 * A push notification as the server sends it (PARITY.md, "Push notifications"). FCM data fields are all strings: title, body, group (one of
 * the bell's groups, which picks the phone's channel) and where a tap goes: view (a web view name), storeId, vendor and show ("low" or "new"),
 * as a bell notice's Open does. A George reminder (group "reminder" or "Reminders") carries its reminder's id as [ref].
 */
data class PushMessage(val title: String, val body: String, val group: String, val go: Target?, val ref: String? = null)

/** The bell's groups that may arrive as a push, each its own channel so people can turn one off in the phone's settings. */
val PUSH_GROUPS = listOf("Customers", "Orders", "Stock", "Money", "Admin", "Security", "Reminders")

/** A push's group as sent: one of [PUSH_GROUPS] in any case, or "reminder" for a George reminder; null for anything else. */
fun pushGroup(raw: String?): String? {
    val g = raw?.trim() ?: return null
    return PUSH_GROUPS.firstOrNull { it.equals(g, ignoreCase = true) } ?: "Reminders".takeIf { g.equals("reminder", ignoreCase = true) }
}

fun pushChannelId(group: String) = "notices-${group.lowercase()}"

/** The web's view names a tap may open (sections.ts). Anything else opens nothing. */
private val VIEWS = setOf("new", "docs", "reports", "tansel", "order", "orders", "transfers", "closures", "holds", "count", "counts", "price", "labels", "sales", "analytics", "stores", "users")

/** Reads a push's fields; null when it has no title or names a group the bell does not have. */
fun pushMessage(data: Map<String, String>): PushMessage? {
    val title = data["title"]?.trim().orEmpty().take(200)
    val group = pushGroup(data["group"]) ?: return null
    if (title.isEmpty()) return null
    return PushMessage(title, data["body"]?.trim().orEmpty().take(500), group, pushTarget(data::get), data["ref"]?.trim()?.ifEmpty { null })
}

/**
 * Whether a push that arrived is shown: only while someone is signed in on this phone (signing out takes the phone off, but a push may already
 * be on its way), and a George reminder this phone already notifies itself (it scheduled that reminder) is not shown twice. A reminder push with
 * no [PushMessage.ref] cannot be matched, so it is shown.
 */
fun pushToShow(data: Map<String, String>, signedIn: Boolean, localReminders: Set<String>): PushMessage? {
    if (!signedIn) return null
    val m = pushMessage(data) ?: return null
    return if (m.group == "Reminders" && m.ref != null && m.ref in localReminders) null else m
}

/** The database has no such function yet (not migrated): PostgREST answers 404 with PGRST202. */
fun missingRpc(status: Int?, code: String?): Boolean = code == "PGRST202" || status == 404

/** Where a tap goes, from a push's fields or a notification's extras: null when the view is not one the app knows. */
fun pushTarget(field: (String) -> String?): Target? {
    val view = field("view")?.takeIf { it in VIEWS } ?: return null
    return Target(view, field("storeId")?.ifBlank { null }, field("vendor")?.ifBlank { null }, field("show")?.takeIf { it == "low" || it == "new" || it == "promo" })
}

/** The extras a notification carries for its tap (read back with [pushTarget]). */
fun pushExtras(t: Target): Map<String, String> = buildMap {
    put("view", t.view); t.storeId?.let { put("storeId", it) }; t.vendor?.let { put("vendor", it) }; t.show?.let { put("show", it) }
}

/**
 * A tap is only followed into an area this person may open, and only to one of their own stores (another store is dropped, so the area
 * opens on their first). Nothing is written: a tap only moves the app, so a stale or forged one does no harm.
 */
fun allowedTarget(t: Target, areas: Set<AreaId>, storeIds: Set<String>): Target? {
    if (areaOfView(t.view) !in areas) return null
    return if (t.storeId != null && t.storeId !in storeIds) t.copy(storeId = null) else t
}
