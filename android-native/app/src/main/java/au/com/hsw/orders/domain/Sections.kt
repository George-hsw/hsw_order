package au.com.hsw.orders.domain

/** The areas of the app, as shown on Home. Mirrors the web app's src/lib/sections.ts. */
enum class AreaId(val key: String) { Quote("quote"), Order("order"), Transfer("transfer"), StockTake("stocktake"), Price("price"), Labels("labels"), Sales("sales"), Admin("admin") }

data class Area(
    val id: AreaId,
    val label: String,
    val blurb: String,
    val adminOnly: Boolean = false,
    val opsLabel: String? = null,
    val opsBlurb: String? = null,
    /** The icon: an SVG path in a 24 x 24 box, the same drawing the web Home uses. */
    val icon: String,
)

val AREAS = listOf(
    Area(AreaId.Quote, "Customer order", "Quotes, tax invoices, payments and Tansel pull-outs.", icon = "M7 3h7l5 5v13H7z M14 3v5h5 M10 13h6 M10 17h6"),
    Area(AreaId.Order, "Order", "Order stock, find past orders, and see what is on promo.", icon = "M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8"),
    Area(
        AreaId.Transfer, "Stock transfers", "Stock sent to your store by management, to copy into LS.",
        opsLabel = "Send to stores", opsBlurb = "Send a list of items to all stores or some, or share a closing store’s stock, and see how stores answer. Send price update labels.",
        icon = "M4 8h13 M13 4l4 4-4 4 M20 16H7 M11 12l-4 4 4 4",
    ),
    Area(AreaId.StockTake, "Stock take", "Count the whole store, or one vendor or category, and copy the adjustments for LS.", icon = "M9 4h6l1 2h3v14H5V6h3z M9 13l2 2 4-4"),
    Area(AreaId.Price, "Price check", "Scan an item for its price and stock, see how it has sold.", icon = "M3 12V4h8l10 10-8 8z M7.5 7.5h.01"),
    Area(AreaId.Labels, "Labels", "Print shelf and clearance labels, and reprint an earlier job.", icon = "M4 5h7v6H4z M13 5h7v6h-7z M4 13h7v6H4z M13 13h7v6h-7z"),
    Area(AreaId.Sales, "Sales", "See how your store is selling and what to act on.", icon = "M4 20h16 M7 20v-7 M12 20V6 M17 20v-9"),
    Area(AreaId.Admin, "Admin", "Usage and errors, stores and people.", adminOnly = true, icon = "M4 7h10 M18 7h2 M4 17h2 M10 17h10 M14 5v4 M6 15v4"),
)

/** The areas this person may open. A manager with no store of their own sees Sales only. */
fun visibleAreas(isAdmin: Boolean, works: Boolean, isOps: Boolean, storeDevice: Boolean = false, manages: Boolean = false): List<Area> =
    if (storeDevice) AREAS.filter { it.id in STORE_DEVICE_AREAS } // a store's shared login: only the four areas the database lets it reach
    else AREAS.filter {
        when {
            it.adminOnly -> isAdmin
            it.id == AreaId.Transfer -> isAdmin || isOps || manages
            it.id == AreaId.Order || it.id == AreaId.Sales -> isAdmin || manages // a store's manager; store staff do not order or see sales
            else -> works // belongs to a store
        }
    }

/** The areas this person may open in this app (what Home offers, and the only ones the shell will open). */
fun openableAreas(isAdmin: Boolean, works: Boolean, isOps: Boolean, storeDevice: Boolean, manages: Boolean = false): Set<AreaId> =
    visibleAreas(isAdmin, works, isOps, storeDevice, manages).map { it.id }.filter { it in BUILT_AREAS }.toSet()

fun Area.labelFor(isOps: Boolean) = if (isOps && opsLabel != null) opsLabel else label
fun Area.blurbFor(isOps: Boolean) = if (isOps && opsBlurb != null) opsBlurb else blurb

/**
 * Areas that exist in this Android app so far. Home shows only these: an area is never offered
 * until it works. Add an id here in the same change that builds the area, and update PARITY.md.
 */
val BUILT_AREAS: Set<AreaId> = setOf(AreaId.Quote, AreaId.Price, AreaId.Order, AreaId.StockTake, AreaId.Labels, AreaId.Transfer, AreaId.Sales, AreaId.Admin)

/** The areas with a place in the bar at the bottom of the phone, most used first. Price check is not one of them: it is the bar's Scan button. */
private val BAR_ORDER = listOf(AreaId.Quote, AreaId.Order, AreaId.Sales, AreaId.StockTake, AreaId.Labels, AreaId.Transfer)

/** The three areas the bottom bar shows, from the ones this person may open. */
fun barAreas(areas: List<Area>): List<Area> = BAR_ORDER.mapNotNull { id -> areas.firstOrNull { it.id == id } }.take(3)

/** Home's greeting for the hour of the day, with the person's first name when there is one. */
fun greeting(hour: Int, name: String): String {
    val words = if (hour < 12) "Good morning" else if (hour < 18) "Good afternoon" else "Good evening"
    val first = name.trim().split(Regex("\\s+")).firstOrNull().orEmpty()
    return if (first.isEmpty()) words else "$words, $first"
}

/** The area that holds a tab, by the web's view names (sections.ts areaOf): the bell and the tour name where to go this way. */
fun areaOfView(view: String): AreaId = when (view) {
    "new", "docs", "reports", "tansel" -> AreaId.Quote
    "order", "orders", "promo" -> AreaId.Order
    "transfers", "closures", "holds", "pushlabels" -> AreaId.Transfer
    "count", "counts" -> AreaId.StockTake
    "price" -> AreaId.Price
    "labels" -> AreaId.Labels
    "sales" -> AreaId.Sales
    "analytics", "stores", "users" -> AreaId.Admin
    else -> AreaId.Quote // as the web's areaOf falls back to the first area
}
