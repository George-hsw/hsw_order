package au.com.hsw.orders.domain

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The quote PDF against the web's own: test/resources/quote holds the fixtures and each page's content stream exactly as the web's
 * buildPdf (jsPDF 4.2.1, jspdf-autotable 5.0.9) wrote them. Every page must match byte for byte.
 */
class QuotePdfTest {
    private fun resource(name: String) = javaClass.getResourceAsStream("/quote/$name")?.readBytes()?.let { String(it, Charsets.ISO_8859_1) }
    private val fixtures = Json.parseToJsonElement(String(javaClass.getResourceAsStream("/quote/fixtures.json")!!.readBytes(), Charsets.UTF_8)).jsonObject

    private fun JsonObject.s(key: String) = this[key]!!.jsonPrimitive.content
    private val store = fixtures["store"]!!.jsonObject.let { QuoteStore(it.s("name"), it.s("address"), it.s("suburb"), it.s("phone"), it.s("code"), it.s("email")) }
    private val items = fixtures["items"]!!.jsonArray.map { it.jsonObject }.associate { it.s("code") to PriceItem(it.s("code"), it.s("description"), it["price"]!!.jsonPrimitive.double, it.s("status")) }

    private fun settings(o: JsonObject) = QuoteSettings(
        o.s("legalName"), o.s("abn"), o.s("website"), o["validDays"]!!.jsonPrimitive.int, o["dueDays"]!!.jsonPrimitive.int,
        o.s("howToAccept"), o.s("howToPay"), o.s("bankName"), o.s("bsb"), o.s("account"), o.s("terms"), o.s("footer"),
    )

    private fun build(case: JsonObject): MiniPdf {
        val q = quoteJson.decodeFromJsonElement(QuoteInput.serializer(), case["quote"]!!)
        val s = settings(case["settings"]!!.jsonObject)
        val c = compute(q, items, listOf(store), s, items.size)
        return buildQuotePdf(q, c, s, if (case["logo"]!!.jsonPrimitive.boolean) QUOTE_LOGO else null)
    }

    @Test fun everyPageMatchesTheWeb() {
        val cases = fixtures["cases"]!!.jsonArray.map { it.jsonObject }
        assertEquals(10, cases.size)
        for (case in cases) {
            val name = case.s("name")
            val pdf = build(case)
            System.getenv("QUOTE_PDF_OUT")?.let { java.io.File(it, "$name.pdf").writeBytes(pdf.bytes()) } // for comparing renders by eye or by script
            val expected = generateSequence(1) { it + 1 }.map { resource("$name.p$it.txt") }.takeWhile { it != null }.toList()
            assertEquals("$name pages", expected.size, pdf.pageCount)
            expected.forEachIndexed { i, page -> assertEquals("$name page ${i + 1}", page, pdf.pages[i]) }
        }
    }

    @Test fun writesAWholePdfWithTheLogoAndEachPhotoOnce() {
        val case = fixtures["cases"]!!.jsonArray.map { it.jsonObject }.first { it.s("name") == "photos8" }
        val bytes = build(case).bytes()
        val text = String(bytes, Charsets.ISO_8859_1)
        assertTrue(text.startsWith("%PDF-1.3"))
        assertTrue(text.endsWith("%%EOF"))
        // the logo with its soft mask, and three different photos drawn eight times
        assertEquals(4, Regex("/Subtype /Image\n/Width \\d+\n/Height \\d+\n/ColorSpace /DeviceRGB").findAll(text).count())
        assertEquals(3, Regex("/Filter /DCTDecode").findAll(text).count())
        assertTrue(text.contains("/SMask"))
        assertTrue(text.contains("/I3 "))
        assertFalse(text.contains("/I4 "))
    }

    /** pdf.test.ts: prints the customer reference and the remittance line on an invoice only. */
    @Test fun printsTheCustomerReferenceAndTheRemittanceLineOnAnInvoiceOnly() {
        val case = fixtures["cases"]!!.jsonArray.map { it.jsonObject }.first { it.s("name") == "invoice" }
        val s = settings(case["settings"]!!.jsonObject)
        val q = emptyQuote().copy(
            storeName = "Mornington", number = "1003", date = "2026-01-10",
            customer = Customer(name = "Jo Smith", phone = "0400 000 000", email = "jo@example.com", address = "1 Test St", suburb = "Mornington VIC 3931"),
        ).let { it.copy(lines = it.lines.mapIndexed { i, l -> if (i == 0) QuoteLine("ANA0001", "1") else l }) }
        fun out(docType: String, customerRef: String, email: String): String {
            val qq = q.copy(docType = docType, customerRef = customerRef)
            return buildQuotePdf(qq, compute(qq, items, listOf(store.copy(email = email)), s, 1), s, null).pages.joinToString("\n")
        }
        val inv = out(DocType.INVOICE, "  PO 4471 kitchen  ", "mornington@hsw.com.au")
        assertTrue(inv.contains("Customer reference:"))
        assertTrue(inv.contains("PO 4471 kitchen"))
        assertTrue(inv.contains("Please send your remittance to mornington@hsw.com.au and accountsreceivable@hsw.com.au."))
        val blank = out(DocType.INVOICE, "   ", "")
        assertFalse(blank.contains("Customer reference"))
        assertTrue(blank.contains("Please send your remittance to accountsreceivable@hsw.com.au."))
        val quote = out(DocType.QUOTE, "PO 4471 kitchen", "mornington@hsw.com.au")
        assertFalse(quote.contains("Customer reference"))
        assertFalse(quote.contains("remittance"))
        // A saved invoice from before the field existed has no customerRef at all.
        val old = normalise(quoteJson.decodeFromString(QuoteInput.serializer(), """{"docType":"Tax Invoice","storeName":"Mornington","number":"1003","date":"2026-01-10","customer":{"name":"Jo Smith"},"lines":[{"code":"ANA0001","qty":"1"}]}"""))
        assertFalse(buildQuotePdf(old, compute(old, items, listOf(store), s, 1), s, null).pages.joinToString("\n").contains("Customer reference"))
    }

    @Test fun aMeasurementRecordHasNoTotals() {
        val case = fixtures["cases"]!!.jsonArray.map { it.jsonObject }.first { it.s("name") == "measure" }
        val all = build(case).pages.joinToString("\n")
        assertTrue(all.contains("measurement record"))
        assertFalse(all.contains("Grand total"))
    }
}
