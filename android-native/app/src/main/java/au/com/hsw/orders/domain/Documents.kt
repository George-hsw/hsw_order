package au.com.hsw.orders.domain

import java.time.LocalDate
import java.time.ZoneId

// The saved documents list (the web app's Documents.tsx and PaymentDialog.tsx): the parts that are plain rules, kept here so they are tested.

data class PaymentRow(val amountCents: Long, val kind: String, val paidOn: String)

/** A saved quote, customer order, tax invoice or measurement record, as the list reads it. */
data class DocRow(
    val id: String, val storeId: String, val docType: String, val fulfilment: Fulfilment?, val docNumber: String, val customerName: String,
    val totalCents: Long, val dueDate: String?, val status: String, val createdBy: String?, val createdAt: String,
    val payload: QuoteInput?, val storeName: String?, val payments: List<PaymentRow>,
    /** An unpaid invoice put away: hidden from the list and the reports, found under Archived. */
    val archivedAt: String? = null,
)

fun paidOf(payments: List<PaymentRow>): Long = payments.sumOf { it.amountCents }

/** What a person wants to know at a glance: nothing yet, a deposit taken, or settled. */
fun statusLabel(d: DocRow): String {
    if (d.status == "void") return "Void"
    val paid = paidOf(d.payments)
    if (paid == 0L) return when (d.docType) { DocType.QUOTE -> "Quote"; DocType.ORDER -> "Customer order"; DocType.MEASURE -> "Measurements"; else -> "Open" }
    if (paid >= d.totalCents) return "Paid in full"
    return if (d.payments.all { it.kind == "deposit" }) "Deposit received" else "Part paid"
}

fun docWord(docType: String) = when (docType) { DocType.ORDER -> "customer order"; DocType.MEASURE -> "measurement record"; else -> "quote" }

/** The list's type filter: value and label. */
val DOC_TYPES = listOf("" to "All", DocType.QUOTE to "Quotes", DocType.ORDER to "Customer orders", DocType.INVOICE to "Invoices", DocType.MEASURE to "Measurements", ARCHIVED to "Archived")

/** The list's Archived filter: not a document type. */
const val ARCHIVED = "Archived"

/** The next button on a row: a customer order moves on (ordered, arrived, collected); an invoice can be marked ordered once, at any time after it is made. */
fun nextOf(d: DocRow): Pair<Fulfilment, String>? =
    if (d.docType == DocType.INVOICE) (if (d.fulfilment == null) Fulfilment.Ordered to "Mark as ordered" else null)
    else if (d.docType == DocType.ORDER) d.fulfilment?.let { NEXT_STEP[it] } else null

/** Marked ordered by mistake: put it back. */
fun canUndoOrdered(d: DocRow): Boolean = d.fulfilment == Fulfilment.Ordered && (d.docType == DocType.INVOICE || d.docType == DocType.ORDER)

/** Only an invoice with no payment and still open can be archived (the database enforces the same). */
fun canArchive(d: DocRow): Boolean = d.docType == DocType.INVOICE && paidOf(d.payments) == 0L && d.status == "open" && d.archivedAt == null

/** The documents shown for a search, a type and (for the admin) a store. */
fun filterDocs(docs: List<DocRow>, search: String, type: String, store: String, suppliers: Map<String, List<String>>? = null, supplier: String = ""): List<DocRow> {
    val t = search.trim().lowercase()
    return docs.filter { d ->
        (if (type == ARCHIVED) d.archivedAt != null else d.archivedAt == null && (type.isEmpty() || d.docType == type)) && (store.isEmpty() || d.storeName == store) &&
            (t.isEmpty() || "${d.docNumber} ${d.customerName} ${d.storeName ?: ""}".lowercase().contains(t)) &&
            fromSupplier(suppliers?.get(d.id), supplier) // customer orders: only those with an item from this supplier
    }
}

/** Every store name in the list, sorted, for the admin's store filter. */
fun storeNamesOf(docs: List<DocRow>): List<String> = docs.mapNotNull { it.storeName?.takeIf { n -> n.isNotEmpty() } }.distinct().sorted()

/** The chip a document shows: Overdue, or its status, in the web's chip colours. */
enum class ChipTone { Plain, Warn, Ok, Bad, Quote }

data class DocFacts(val paid: Long, val balance: Long, val invoice: Boolean, val hasMoney: Boolean, val overdue: Boolean, val chip: String, val tone: ChipTone)

fun docFacts(d: DocRow, today: LocalDate = LocalDate.now()): DocFacts {
    val paid = paidOf(d.payments)
    val bal = d.totalCents - paid
    val inv = d.docType == DocType.INVOICE
    val hasMoney = inv || paid > 0 // a quote shows deposit and balance once a deposit is taken
    val overdue = inv && bal > 0 && !d.dueDate.isNullOrEmpty() && d.dueDate < isoDate(today)
    val cls = if (overdue) "overdue" else if (inv || paid > 0) d.status else "quote"
    val tone = when (cls) { "overdue" -> ChipTone.Bad; "part_paid" -> ChipTone.Warn; "paid" -> ChipTone.Ok; "quote" -> ChipTone.Quote; else -> ChipTone.Plain }
    return DocFacts(paid, bal, inv, hasMoney, overdue, if (overdue) "Overdue" else statusLabel(d), tone)
}

/** The chip colour of each step of a customer order (the web's FULFILMENT_CHIP). */
fun fulfilmentTone(f: Fulfilment): ChipTone = when (f) { Fulfilment.ToOrder -> ChipTone.Warn; Fulfilment.Ordered -> ChipTone.Quote; Fulfilment.Arrived -> ChipTone.Ok; Fulfilment.Collected -> ChipTone.Plain }

/** The day a document was created, in this phone's time zone. */
fun createdDay(iso: String, zone: ZoneId = ZoneId.systemDefault()): LocalDate? = createdInstant(iso)?.atZone(zone)?.toLocalDate()

// ---------- Recording a deposit or payment ----------

/** What is typed in the amount box, in cents: "$1,234.50" gives 123450. Not a number gives null. */
fun amountCents(text: String): Long? {
    val n = jsNumber(text.replace(Regex("[$,]"), ""))
    return if (n.isFinite()) Math.round(n * 100) else null
}

/** The amount must be more than nothing and no more than what is still owed. */
fun validAmount(cents: Long?, balance: Long) = cents != null && cents > 0 && cents <= balance

// ---------- The email the Builder offers (subject and message) ----------

data class StoreContact(val name: String, val phone: String, val email: String?)

/** The subject of the email for this document: "Quote Q-MOR-1001 from Howards Storage World Mornington". */
fun emailSubject(q: QuoteInput, c: Computed, store: StoreContact?): String {
    val word = when (q.docType) { DocType.INVOICE -> "Tax invoice"; DocType.ORDER -> "Customer order"; DocType.MEASURE -> "Measurement record"; else -> "Quote" }
    return "$word ${c.docNumber} from Howards Storage World${store?.let { " ${it.name}" } ?: ""}"
}

/** The message the Builder fills in for the customer, line for line as the web's emailBody. */
fun emailBody(q: QuoteInput, c: Computed, store: StoreContact?): String {
    val isInvoice = q.docType == DocType.INVOICE
    val isOrder = q.docType == DocType.ORDER
    val isMeasure = q.docType == DocType.MEASURE
    val docWord = if (isInvoice) "tax invoice" else if (isOrder) "customer order" else if (isMeasure) "measurement record" else "quote"
    val lines = mutableListOf("Hi ${firstNameOf(q.customer.name)},", "", "Please find your $docWord ${c.docNumber} attached.", "")
    if (!isMeasure) {
        lines += "Total (incl GST): ${money(c.totalCents)}"
        lines += if (isInvoice) (if (c.balanceCents > 0) "Balance due: ${money(c.balanceCents)} by ${dateAU(c.secondDate)}" else "Paid in full")
        else "${if (isOrder) "Expected by" else "Valid until"}: ${dateAU(c.secondDate)}"
    }
    lines += ""
    lines += if (!store?.phone.isNullOrEmpty()) "If you have any questions, reply to this email or call us on ${store!!.phone}." else "If you have any questions, reply to this email."
    lines += ""
    lines += "Kind regards,"
    if (q.servedBy.trim().isNotEmpty()) lines += q.servedBy.trim()
    lines += "Howards Storage World${store?.let { " ${it.name}" } ?: ""}"
    if (!store?.phone.isNullOrEmpty()) lines += "Phone: ${store!!.phone}"
    if (!store?.email.isNullOrEmpty()) lines += "Email: ${store!!.email}"
    return lines.joinToString("\n")
}

/** The email check of the email dialog: no ? & # %, which would add fields to a mailto link. */
val MAILTO_EMAIL = Regex("^[^@\\s,;<>?&#%]+@[^@\\s,;<>?&#%]+\\.[^@\\s,;<>?&#%]+$")
