package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

/** The web app's reports.test.ts, case for case. */
class ReportsTest {
    private fun doc(createdBy: String? = "sam@hsw.com.au", docType: String = DocType.INVOICE, total: Long = 10000, status: String = "open", createdAt: String = "2026-10-15T00:00:00Z", payments: List<Long> = emptyList()) =
        ReportDoc(createdBy, docType, total, status, createdAt, payments)
    private val names = mapOf("sam@hsw.com.au" to "Sam Carter", "priya@hsw.com.au" to "Priya Nair")

    @Test fun groupsByCreatorAndSumsInvoicesPaymentsAndWhatIsStillDue() {
        val (rows, total) = summarise(listOf(
            doc(total = 20000, payments = listOf(5000)),
            doc(total = 10000, payments = listOf(10000), status = "paid"),
            doc(docType = DocType.QUOTE, total = 99999),
            doc(createdBy = "priya@hsw.com.au", total = 5000),
        ), null, names)
        rows[0].let { assertEquals(listOf<Any>("Sam Carter", 1, 2, 30000L, 15000L, 15000L), listOf(it.name, it.quotes, it.invoices, it.invoicedCents, it.receivedCents, it.dueCents)) }
        rows[1].let { assertEquals(listOf<Any>("Priya Nair", 1, 5000L), listOf(it.name, it.invoices, it.dueCents)) }
        assertEquals(listOf<Any>(1, 3, 35000L, 15000L, 20000L), listOf(total.quotes, total.invoices, total.invoicedCents, total.receivedCents, total.dueCents))
    }

    @Test fun countsDepositsHeldOnQuotesSeparatelyFromMoneyReceivedOnInvoices() {
        val (rows, total) = summarise(listOf(
            doc(docType = DocType.QUOTE, total = 50000, payments = listOf(10000), status = "part_paid"),
            doc(total = 20000, payments = listOf(20000), status = "paid"),
        ), null, names)
        rows[0].let { assertEquals(listOf<Any>(1, 1, 10000L, 20000L, 0L), listOf(it.quotes, it.invoices, it.depositCents, it.receivedCents, it.dueCents)) }
        assertEquals(10000L, total.depositCents)
    }

    @Test fun ignoresVoidDocumentsAndDocumentsBeforeThePeriodStarts() {
        val (rows) = summarise(listOf(doc(status = "void"), doc(createdAt = "2026-08-01T00:00:00Z"), doc(createdAt = "2026-10-20T00:00:00Z")), Instant.parse("2026-10-01T00:00:00Z"), names)
        assertEquals(1, rows.size)
        assertEquals(1, rows[0].invoices)
    }

    @Test fun matchesCreatorsCaseInsensitivelyAndLabelsUnknownOnes() {
        val (rows) = summarise(listOf(doc(createdBy = "SAM@HSW.COM.AU"), doc(createdBy = null)), null, names)
        assertEquals(listOf("Sam Carter", "Unknown"), rows.map { it.name }.sorted())
    }

    @Test fun startsTheMonthOnThe1stAndCountsBackWholeDays() {
        val zone = ZoneId.of("Australia/Sydney")
        val now = ZonedDateTime.of(2026, 10, 30, 15, 0, 0, 0, zone)
        assertEquals(ZonedDateTime.of(2026, 10, 1, 0, 0, 0, 0, zone).toInstant(), periodStart(Period.Month, now))
        assertEquals(ZonedDateTime.of(2026, 9, 30, 0, 0, 0, 0, zone).toInstant(), periodStart(Period.Days30, now)) // 30 days before 30 Oct, at midnight
        assertNull(periodStart(Period.All, now))
    }

    @Test fun customerOrdersCountTheirDepositsLikeQuoteDepositsAndAreNotCountedAsQuotesOrInvoices() {
        val (_, total) = summarise(listOf(ReportDoc("a@x", DocType.ORDER, 9900, "part_paid", "2026-11-01", listOf(2000))), null, emptyMap())
        assertEquals(0, total.quotes)
        assertEquals(0, total.invoices)
        assertEquals(2000L, total.depositCents)
        assertEquals(0L, total.invoicedCents)
    }
}
