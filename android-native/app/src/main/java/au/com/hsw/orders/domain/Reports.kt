package au.com.hsw.orders.domain

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

// The per-person summary of the Reports tab: the web app's src/lib/reports.ts.

data class ReportDoc(
    val createdBy: String?, val docType: String, val totalCents: Long, val status: String, val createdAt: String,
    val payments: List<Long>, // each payment's amount in cents
)

data class ReportRow(
    val key: String, // the creator's email, lowercased ('' when unknown)
    val name: String,
    val quotes: Int = 0,
    val invoices: Int = 0,
    val invoicedCents: Long = 0,
    val depositCents: Long = 0, // deposits taken on quotes that have not become invoices yet
    val receivedCents: Long = 0, // money recorded against invoices (a quote's deposit moves here when it is invoiced)
    val dueCents: Long = 0,
)

data class Summary(val rows: List<ReportRow>, val total: ReportRow)

/** A saved time as the web's new Date(text) reads it: a plain date is midnight UTC. */
fun createdInstant(iso: String): Instant? = parseInstant(iso) ?: runCatching { LocalDate.parse(iso).atStartOfDay().toInstant(ZoneOffset.UTC) }.getOrNull()

/**
 * Documents created on or after `since` (null = all time), grouped by who created them, busiest first.
 * Void invoices are not counted. Received is what has been recorded against those invoices so far.
 */
fun summarise(docs: List<ReportDoc>, since: Instant?, names: Map<String, String>): Summary {
    val by = LinkedHashMap<String, ReportRow>()
    for (d in docs) {
        if (since != null) { val at = createdInstant(d.createdAt); if (at != null && at < since) continue } // an unreadable date compares false, as in JavaScript
        if (d.status == "void") continue
        val key = (d.createdBy ?: "").lowercase()
        var row = by[key] ?: ReportRow(key, names[key] ?: key.ifEmpty { "Unknown" })
        val paid = d.payments.sum()
        row = if (d.docType != DocType.INVOICE) {
            row.copy(quotes = row.quotes + if (d.docType == DocType.QUOTE) 1 else 0, depositCents = row.depositCents + paid) // deposits on quotes and customer orders
        } else {
            row.copy(invoices = row.invoices + 1, invoicedCents = row.invoicedCents + d.totalCents, receivedCents = row.receivedCents + paid, dueCents = row.dueCents + maxOf(0, d.totalCents - paid))
        }
        by[key] = row
    }
    val rows = by.values.sortedWith { a, b ->
        when {
            b.invoicedCents != a.invoicedCents -> b.invoicedCents.compareTo(a.invoicedCents)
            b.quotes != a.quotes -> b.quotes.compareTo(a.quotes)
            else -> localeCompare(a.name, b.name)
        }
    }
    val total = rows.fold(ReportRow("", "Total")) { t, r ->
        t.copy(quotes = t.quotes + r.quotes, invoices = t.invoices + r.invoices, invoicedCents = t.invoicedCents + r.invoicedCents, depositCents = t.depositCents + r.depositCents,
            receivedCents = t.receivedCents + r.receivedCents, dueCents = t.dueCents + r.dueCents)
    }
    return Summary(rows, total)
}

enum class Period(val label: String) { Month("This month"), Days30("Last 30 days"), Days90("Last 90 days"), All("All time") }

/** Start of the chosen period, or null for all time. */
fun periodStart(period: Period, now: ZonedDateTime = ZonedDateTime.now()): Instant? {
    val zone: ZoneId = now.zone
    return when (period) {
        Period.All -> null
        Period.Month -> now.toLocalDate().withDayOfMonth(1).atStartOfDay(zone).toInstant()
        Period.Days30 -> now.toLocalDate().minusDays(30).atStartOfDay(zone).toInstant()
        Period.Days90 -> now.toLocalDate().minusDays(90).atStartOfDay(zone).toInstant()
    }
}
