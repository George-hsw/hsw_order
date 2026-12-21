package au.com.hsw.orders.domain

// What the Order table shows beside each item (the web app's src/lib/orderview.ts), plus which statuses can be ordered
// (vendorRules.ts) and each supplier's minimum order value (mov.ts).

/** NAV's price includes GST at 10%; the store cost does not. */
const val GST_DIVISOR = 1.1
/** The weeks of sales the stock colour is measured against. */
const val COVER_WEEKS = 12
/** The weeks the little sales chart shows. */
const val CHART_WEEKS = 13

/** Gross profit as a percentage of the price before GST, or null when the price or the cost is not known. */
fun gpPercent(priceIncGst: Double?, cost: Double?): Double? {
    if (priceIncGst == null || priceIncGst <= 0 || cost == null || cost <= 0) return null
    val ex = priceIncGst / GST_DIVISOR
    return Math.round(((ex - cost) / ex) * 1000) / 10.0
}

/** Units sold over the last `weeks` of a series that is oldest first. */
fun soldOver(series: List<Double>?, weeks: Int): Double = (series ?: emptyList()).takeLast(weeks.coerceAtLeast(0)).sumOf { maxOf(0.0, it) }

enum class Cover(val label: String, val help: String) {
    Short("Short", "In stock plus on order is less than the units sold"),
    Even("Enough", "In stock plus on order equals the units sold"),
    Covered("Covered", "In stock plus on order is more than the units sold"),
}

/** What the store sees as In stock: LS's inventory, never below zero. */
fun shownStock(inventory: Double?): Double? = inventory?.let { maxOf(0.0, it) }

/** True when nothing is in stock, so the Order table shows the purple No stock tag. */
fun noStock(inventory: Double?): Boolean = inventory == 0.0

/**
 * Red, yellow or green: stock plus what is on order, against the units sold over the weeks measured. Stock below zero is always short.
 * An item that has not sold is covered if anything is held, and has no colour if nothing is held (the purple No stock tag covers it).
 */
fun coverStatus(inventory: Double?, onOrder: Double?, sold: Double): Cover? {
    if ((inventory ?: 0.0) < 0) return Cover.Short
    val have = maxOf(0.0, inventory ?: 0.0) + maxOf(0.0, onOrder ?: 0.0)
    if (sold <= 0) return if (have > 0) Cover.Covered else null
    return if (have < sold) Cover.Short else if (have == sold) Cover.Even else Cover.Covered
}

// ---------- Which statuses can be ordered (vendorRules.ts; the database applies the same rule, migration 082) ----------

val ORDER_STATUSES = listOf("ACTIVE", "NEW", "TOS")
data class VendorStatuses(val supplier: String, val statuses: List<String>)
val VENDOR_ORDER_STATUSES = mapOf("MYH" to VendorStatuses("My Home Storage", listOf("ACTIVE", "NEW")))

private fun either(s: List<String>) = "${s.dropLast(1).joinToString(", ")} or ${s.last()}"

/** Why this item cannot be ordered from this vendor, or null when it can. */
fun noOrderReason(vendorNo: String?, status: String?): String? {
    val code = (vendorNo ?: "").trim().take(3).uppercase()
    val rule = VENDOR_ORDER_STATUSES[code]
    val allowed = rule?.statuses ?: ORDER_STATUSES
    if ((status ?: "").trim().uppercase() in allowed) return null
    return "${if (rule != null) "${rule.supplier} items" else "Items"} can be ordered only with status ${either(allowed)}."
}

// ---------- Minimum order value (mov.ts): dollars ex GST, from "AU Supplier Terms And Conditions 2026", keyed by the LS vendor number ----------
// The order's vendor number decides the MOV, not the item code: JOS20099 is Joseph Joseph but comes from My Home Storage, so MYHO001's MOV applies.
// Key Sun Laboratories takes over SpaceVac items from McGloins-Supertex (MCGL001) in February 2027, at a $200 MOV: add its vendor number then.

data class Mov(val mov: Double, val note: String? = null)

val MOV: Map<String, Mov> = mapOf(
    "3P001" to Mov(300.0), // EVR 3P Pty Ltd
    "AROY001" to Mov(200.0), // ARC A. Royale & Co
    "ANAS001" to Mov(750.0), // ANA Anasazi Trading
    "BETT002" to Mov(250.0), // BET Better Living Products
    "BUDE001" to Mov(324.0), // BUD Buderim Bucket Company
    "COMB001" to Mov(350.0), // CRS EVO Lifestyle Products, the Scrub Daddy range and others
    "DKSH001" to Mov(750.0), // ZLS DKSH Australia
    "DONA002" to Mov(400.0), // DNE Donaldson Enterprises
    "EHIA001" to Mov(275.0), // FIS EHI Australia
    "EVOL001" to Mov(300.0), // EVO Evolve Lifewares (Everloc), the EvoVac range
    "EZIF001" to Mov(400.0), // EFP Ezi Floor Products
    "FACK001" to Mov(250.0), // CPS Fackelmann Housewares
    "FRID002" to Mov(350.0), // FTG Fridge-To-Go Australasia
    "GOUR001" to Mov(500.0), // DRF Gourmet Brands Two
    "ISAL001" to Mov(500.0, "2.75% fuel levy applies"), // ISA Isalbi
    "JOSE001" to Mov(500.0), // JOS Joseph Joseph Australia
    "JTYI001" to Mov(500.0), // JTY JTY Imports / Exports
    "KEND001" to Mov(300.0), // KEN Kendler Corporation
    "KEST001" to Mov(300.0), // KES Keston Australia
    "LITT001" to Mov(550.0), // LSC Little Storage Co
    "LTWI001" to Mov(700.0, "$50 charge if under"), // LTW LT Williams
    "MARK001" to Mov(300.0), // MMA Marketmakers Accessories
    "VERG001" to Mov(500.0), // MMA (Stackers) The Verge Collective trading as Stackers Australia
    "MCGL001" to Mov(250.0), // TRA McGloins-Supertex
    "MYHO001" to Mov(2000.0), // My Home Storage
    "PHIL001" to Mov(150.0), // SHL Phillips and House (Shelta)
    "SHEL001" to Mov(400.0), // BRB Sheldon & Hammond
    "SMCI001" to Mov(400.0), // STE Seymours (SMC International, Seymours Marketing Company): Sterilite and Elfa
    "TANS001" to Mov(750.0, "$24.95 shipping fee if under"), // TAN Tansel
    "THER001" to Mov(300.0), // THR Thermos
    "THUR001" to Mov(400.0), // THU Thurlby Herb Farm
    "TOOL001" to Mov(250.0), // TOL Tooletries
)

data class MovCheck(val mov: Double, val short: Double, val met: Boolean, val note: String? = null)

/** The MOV for a vendor number, or null when the vendor has none on the list. */
fun movFor(vendorNo: String?): Mov? = MOV[(vendorNo ?: "").trim().uppercase()]

/** Whether an order of this cost (ex GST) reaches the vendor's MOV. Null when the vendor has no MOV. Worked in cents. */
fun movCheck(vendorNo: String?, cost: Double): MovCheck? {
    val m = movFor(vendorNo) ?: return null
    val short = maxOf(0L, Math.round(m.mov * 100) - Math.round(cost * 100)) / 100.0
    return MovCheck(m.mov, short, short == 0.0, m.note)
}

/**
 * The Cost figure on an Order row (the web's Cost column): the unit cost, or under On order the line cost (cost x order qty).
 * Null when there is no cost (shown as "No cost"). [unitCost] is the line's saved cost once ordered, else the store's cost.
 */
fun costShown(unitCost: Double, qty: Int?, onOrderView: Boolean): Double? {
    if (unitCost <= 0) return null
    return if (onOrderView && qty != null) lineCost(qty, unitCost) else unitCost
}

/** What a promotional cost says when tapped: when it ends and the normal cost, each, ex GST (the web's hover text). */
fun promoCostTip(until: String, normalCost: Double?): String =
    "Promo cost until ${shortDay(until)}." + (normalCost?.takeIf { it > 0 }?.let { " Normal cost ${money(Math.round(it * 100))} each, ex GST." } ?: "")
