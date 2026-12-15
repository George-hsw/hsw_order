package au.com.hsw.orders.domain

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlin.math.max
import kotlin.math.min

// Pure quote logic: the web app's src/lib/quote.ts, line for line. It mirrors the formulas in HSW_Quote_Invoice_Builder.xlsx.
// Money is held in whole cents. Keep the two in step.

/** The four kinds of document, spelt as the database and the saved form spell them. */
object DocType {
    const val QUOTE = "Quote"
    const val INVOICE = "Tax Invoice"
    const val ORDER = "Customer Order"
    const val MEASURE = "Measurements"
    val ALL = listOf(QUOTE, ORDER, INVOICE, MEASURE)
}

/** A store as the quote prints it. */
data class QuoteStore(val name: String, val address: String, val suburb: String, val phone: String, val code: String, val email: String)

/** The printed wording and the store's legal and bank details (the web's Settings, data/settings.json plus the store row). */
data class QuoteSettings(
    val legalName: String, val abn: String, val website: String, val validDays: Int, val dueDays: Int,
    val howToAccept: String, val howToPay: String, val bankName: String, val bsb: String, val account: String,
    val terms: String, val footer: String,
)

/** The web's src/data/settings.json. */
val DEFAULT_SETTINGS = QuoteSettings(
    legalName = "[Enter your legal entity name, e.g. ABC Pty Ltd t/a Howards Storage World]",
    abn = "[Enter your ABN]",
    website = "hsw.com.au",
    validDays = 30,
    dueDays = 7,
    howToAccept = "To accept, reply to this email or visit the store with your quote number. Prices are held until the valid-until date.",
    howToPay = "Pay in store with this invoice, or by bank transfer using the invoice number as the reference.",
    bankName = "[Enter account name]",
    bsb = "[Enter BSB]",
    account = "[Enter account number]",
    terms = "All prices are in AUD and include GST. Installation and delivery are quoted for the address shown and may change if site conditions differ. Special-order items may require a deposit and are non-refundable once ordered. Howards' standard returns policy applies: hsw.com.au/pricing-returns",
    footer = "Thank you for choosing Howards Storage World",
)

@Serializable
data class QuoteLine(val code: String = "", val qty: String = "", val ownDescription: String = "", val ownPrice: String = "", val discPct: String = "")

/** One measurement taken for the customer (width, height and depth in the quote's unit). */
@Serializable
data class Measurement(val where: String = "", val width: String = "", val height: String = "", val depth: String = "", val note: String = "")

/** A photo of a product or the space, shrunk to a JPEG data URL so it can be saved with the document and printed. */
@Serializable
data class Photo(val name: String = "", val data: String = "", val w: Double = 0.0, val h: Double = 0.0)

@Serializable
data class Customer(
    val name: String = "", val company: String = "", val abn: String = "", val phone: String = "", val email: String = "",
    val address: String = "", val suburb: String = "", val deliverTo: String = "",
)

/** The whole form, saved as the document's payload and as the live draft, in the same shape as the web's QuoteInput. */
@Serializable
data class QuoteInput(
    val docType: String = DocType.QUOTE,
    val storeName: String = "",
    val number: String = "",
    val date: String = "", // yyyy-mm-dd
    val validUntil: String = "", // quotes: yyyy-mm-dd, blank = date + the default validity days
    val servedBy: String = "",
    val customerRef: String = "", // tax invoices: the customer's own reference (a PO number, a job name), printed by the invoice number when given
    val customer: Customer = Customer(),
    val lines: List<QuoteLine> = emptyList(),
    val deliveryFee: String = "",
    val deliveryNote: String = "",
    val installFee: String = "",
    val installNote: String = "",
    val paid: String = "",
    val dueDate: String = "", // yyyy-mm-dd, blank = settings days
    val notes: String = "",
    val measurements: List<Measurement> = emptyList(),
    val measureUnit: String = "mm",
    val measurePrint: Boolean = false, // print the measurements on the customer's copy (off = kept on the document for staff)
    val photos: List<Photo> = emptyList(), // Measurements records: photos of the products or the space
)

const val MAX_LINES = 20
const val MAX_PHOTOS = 8

/** Reads a saved form the way the web reads it: numbers where text is expected are taken as text, and anything unknown is left out. */
val quoteJson = Json { ignoreUnknownKeys = true; isLenient = true; coerceInputValues = true; encodeDefaults = true; explicitNulls = false }

private val EMAIL_RE = Regex("^[^@\\s,;<>]+@[^@\\s,;<>]+\\.[^@\\s,;<>]+$")

/** Today as yyyy-mm-dd in local time. */
fun todayISO(): String = LocalDate.now().toString()

fun emptyQuote(): QuoteInput = QuoteInput(date = todayISO(), lines = List(MAX_LINES) { QuoteLine() })

/** The web's normalise: a saved or shared form with the date set, the customer filled out and exactly 20 lines. */
fun normalise(d: QuoteInput?): QuoteInput {
    val base = emptyQuote()
    if (d == null) return base
    return d.copy(date = d.date.ifEmpty { base.date }, lines = List(MAX_LINES) { d.lines.getOrNull(it) ?: QuoteLine() })
}

fun measurementText(m: Measurement, unit: String): String {
    val dims = listOf("W" to m.width, "H" to m.height, "D" to m.depth).filter { it.second.trim().isNotEmpty() }.joinToString(" × ") { "${it.first} ${it.second.trim()}" }
    return listOf(m.where.trim().ifEmpty { "Measurement" }, if (dims.isNotEmpty()) "$dims $unit" else "").filter { it.isNotEmpty() }.joinToString(": ") +
        if (m.note.trim().isNotEmpty()) " (${m.note.trim()})" else ""
}

fun hasMeasurement(m: Measurement) = m.where.isNotBlank() || m.width.isNotBlank() || m.height.isNotBlank() || m.depth.isNotBlank() || m.note.isNotBlank()

enum class LineState { Ok, Warn, Error }

data class ResolvedLine(
    val index: Int, val code: String, val description: String, val qty: Double, val unitCents: Long, val discount: Double, // 0..1
    val totalCents: Long, val state: LineState, val message: String,
)

data class Computed(
    val lines: List<ResolvedLine>, // only lines that are in use (code or own description entered)
    val itemsCents: Long, val deliveryCents: Long, val installCents: Long, val totalCents: Long, val gstCents: Long,
    val paidCents: Long, val balanceCents: Long,
    val docNumber: String, val fileName: String,
    val date: LocalDate, val secondDate: LocalDate, // valid-until (quote) or due date (invoice)
    val store: QuoteStore?, val problems: List<String>,
) {
    val ready get() = problems.isEmpty()
}

/** Excel N(): numbers only, anything else is nothing. Accepts "1,234.50" and "$12". */
fun num(v: String?): Double? {
    if (v == null) return null
    val t = v.replace(Regex("[$,\\s]"), "")
    if (t.isEmpty()) return null
    val n = jsNumber(t)
    return if (n.isFinite()) n else null
}

private fun toCents(dollars: Double): Long = Math.round(dollars * 100)

/** A yyyy-mm-dd date, or null. */
fun parseDate(s: String): LocalDate? {
    if (s.isEmpty()) return null
    return try { LocalDate.parse(s) } catch (e: DateTimeParseException) { null }
}

fun isPlaceholder(s: String) = s.trim().isEmpty() || s.trim().startsWith("[")

fun compute(q: QuoteInput, itemIndex: Map<String, PriceItem>, stores: List<QuoteStore>, settings: QuoteSettings, itemCount: Int, today: LocalDate = LocalDate.now()): Computed {
    val store = stores.firstOrNull { it.name == q.storeName }
    val storeCode = store?.code?.trim()?.uppercase() ?: ""
    val isInvoice = q.docType == DocType.INVOICE
    val isMeasure = q.docType == DocType.MEASURE // a record of measurements and photos: no items, prices or dates to honour
    val number = q.number.trim()
    val prefix = if (isInvoice) "INV" else if (q.docType == DocType.ORDER) "CO" else if (isMeasure) "M" else "Q"
    val docNumber = if (number.isEmpty() || storeCode.isEmpty()) "" else "$prefix-$storeCode-$number"
    val date = parseDate(q.date) ?: today

    val lines = mutableListOf<ResolvedLine>()
    (if (isMeasure) emptyList() else q.lines).forEachIndexed { index, l ->
        val code = l.code.trim()
        val own = l.ownDescription.trim()
        if (code.isEmpty() && own.isEmpty()) return@forEachIndexed // not in use

        val item = if (code.isNotEmpty()) itemIndex[code] else null
        val description = own.ifEmpty { item?.description ?: "" }
        val ownPrice = num(l.ownPrice)
        val price = ownPrice ?: item?.let { priceOn(it.price, it.offers, dayOf(date)) } // an LS offer on the quote's date sets the price

        val qtyRaw = num(l.qty)
        val qty = if (qtyRaw != null && qtyRaw > 0) qtyRaw else 1.0
        val discRaw = num(l.discPct) ?: 0.0
        val discount = min(1.0, max(0.0, discRaw / 100))

        var state = LineState.Ok
        var message = "OK"
        when {
            code.isNotEmpty() && item == null -> { state = LineState.Error; message = "Code not found – check it, or type own description & price" }
            price == null -> { state = LineState.Error; message = "No price – type an own price" }
            price == 0.0 -> { state = LineState.Error; message = "Price is $0 in LS – type an own price" }
            qtyRaw == null || qtyRaw < 1 -> { state = LineState.Warn; message = "Qty blank – counted as 1" }
            item == null -> { state = LineState.Warn; message = "Manual line (not in LS)" }
            item.status.isNotEmpty() && item.status.uppercase() != "ACTIVE" -> message = "OK, ${item.status}"
        }

        val unitCents = if (price != null) toCents(price) else 0L
        val totalCents = if (price != null) Math.round(qty * unitCents * (1 - discount)) else 0L
        lines += ResolvedLine(index, code, description, qty, unitCents, discount, totalCents, state, message)
    }

    val itemsCents = lines.sumOf { it.totalCents }
    val deliveryCents = if (isMeasure) 0L else toCents(num(q.deliveryFee) ?: 0.0)
    val installCents = if (isMeasure) 0L else toCents(num(q.installFee) ?: 0.0)
    val totalCents = itemsCents + deliveryCents + installCents
    val gstCents = Math.round(totalCents / 11.0) // prices include GST, as on hsw.com.au: GST = total / 11
    val paidCents = toCents(num(q.paid) ?: 0.0) // a deposit taken on a quote shows too
    val balanceCents = totalCents - paidCents

    val dueOverride = parseDate(q.dueDate)
    val validOverride = parseDate(q.validUntil)
    val secondDate = if (isInvoice) dueOverride ?: date.plusDays(settings.dueDays.toLong()) else validOverride ?: date.plusDays(settings.validDays.toLong())

    val problems = mutableListOf<String>()
    if (q.storeName.trim().isEmpty()) problems += "Pick a store"
    else if (storeCode.isEmpty()) problems += "Store has no code in settings"
    if (q.customer.name.trim().isEmpty()) problems += "Enter the customer name"
    if (isMeasure) {
        if (q.customer.address.trim().isEmpty()) problems += "Enter the customer address"
        if (q.customer.email.trim().isNotEmpty() && !EMAIL_RE.matches(q.customer.email.trim())) problems += "The customer email is not valid"
        if (q.measurements.none(::hasMeasurement) && q.photos.isEmpty()) problems += "Add a measurement or a photo"
    } else {
        if (q.customer.phone.trim().isEmpty()) problems += "Enter the customer phone number"
        if (!EMAIL_RE.matches(q.customer.email.trim())) problems += if (q.customer.email.trim().isNotEmpty()) "The customer email is not valid" else "Enter the customer email"
        if (!isInvoice && validOverride != null && secondDate < date) problems += if (q.docType == DocType.ORDER) "Expected by is before the order date" else "Valid until is before the quote date"
        if (isInvoice && dueOverride != null && secondDate < date) problems += "The due date is before the invoice date"
        if (lines.isEmpty()) problems += "Add at least one item"
        else if (lines.any { it.state == LineState.Error }) problems += "Fix the red item checks"
        if (isInvoice && (isPlaceholder(settings.abn) || isPlaceholder(settings.legalName))) problems += "This store has no ABN / legal name set – ask the admin"
        if (itemCount == 0) problems += "The price list is empty"
    }

    val fileName = if (docNumber.isNotEmpty()) "$docNumber ${q.customer.name.trim()}".trim() else ""
    return Computed(lines, itemsCents, deliveryCents, installCents, totalCents, gstCents, paidCents, balanceCents, docNumber, fileName, date, secondDate, store, problems)
}

/** "$1,234.50": toLocaleString('en-AU') with two decimals. */
fun money(cents: Long): String {
    val a = kotlin.math.abs(cents)
    val whole = (a / 100).toString().reversed().chunked(3).joinToString(",").reversed()
    return "$" + (if (cents < 0) "-" else "") + whole + "." + (a % 100).toString().padStart(2, '0')
}

private val SHORT_MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec")

/** "09 Feb 2026": toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric' }). */
fun dateAU(d: LocalDate): String = "${d.dayOfMonth.toString().padStart(2, '0')} ${SHORT_MONTHS[d.monthValue - 1]} ${d.year}"

private val TITLES = setOf("mr", "mrs", "ms", "miss", "mx", "dr", "prof")
private val SPACES = Regex("\\s+")

/** The name to greet: "Jo Smith" gives Jo, "Smith, Jo" gives Jo, "Mr Jo Smith" gives Jo. Blank gives "there". */
fun firstNameOf(full: String): String {
    var name = full.trim()
    if (name.isEmpty()) return "there"
    if (name.contains(',')) name = name.split(',').drop(1).joinToString(" ").trim().ifEmpty { name.split(',')[0].trim() } // "Smith, Jo"
    val words = name.split(SPACES).filter { it.replace(".", "").lowercase() !in TITLES }
    val first = words.firstOrNull() ?: name.split(SPACES)[0]
    // tidy ALL CAPS or all lower case, leave "McDonald" and "Jo-Anne" alone
    return if (first == first.uppercase() || first == first.lowercase()) first.take(1).uppercase() + first.drop(1).lowercase() else first
}

/** The web's isoDate: a date as yyyy-mm-dd. */
fun isoDate(d: LocalDate): String = d.toString()

/**
 * The price list the Builder prices lines from: the web's public/items.json (the LS price list, written nightly from Supabase by the web
 * app's publish-prices workflow), in the same file the web app's phone build carries. Each row is [code, description, price, status,
 * barcode]. Copy it from the web repo again when the prices change.
 */
fun priceListFrom(json: String): List<PriceItem> =
    (Json.parseToJsonElement(json) as kotlinx.serialization.json.JsonObject)["items"]!!.let { it as kotlinx.serialization.json.JsonArray }.map { row ->
        val r = row as kotlinx.serialization.json.JsonArray
        fun s(i: Int) = (r.getOrNull(i) as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.content
        PriceItem(s(0) ?: "", s(1) ?: "", s(2)?.toDoubleOrNull(), s(3) ?: "", s(4)?.takeIf { it.isNotEmpty() })
    }

/** The bundled price list (resources/items.json). */
val QUOTE_PRICE_LIST: List<PriceItem> by lazy {
    priceListFrom(PriceItem::class.java.getResourceAsStream("/items.json")!!.use { it.readBytes().toString(Charsets.UTF_8) })
}
