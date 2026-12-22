package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.StoreDetails
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.domain.emptyQuote
import org.junit.Assert.assertTrue
import org.junit.Test

/** Open PDF on the documents list (the web's src/lib/docPdf.test.ts). */
class SavedDocPdfTest {
    private val store = StoreDetails("s1", "Mornington", "MOR", "1128-1132 Nepean Highway", "Mornington VIC 3931", "(03) 5973 5399", legalName = "ABC Pty Ltd t/a Howards Storage World", abn = "12 345 678 901")
    private val items = listOf(PriceItem("ANA0001", "TOWEL TO GO BALI ANTHRACITE", 59.95, "ACTIVE"))

    private fun saved(type: String) = emptyQuote().copy(
        docType = type, storeName = "Mornington", number = "MOR1042", date = "2026-01-10",
        customer = emptyQuote().customer.copy(name = "Jo Smith", phone = "0400 000 000"),
        lines = listOf(QuoteLine(code = "ANA0001", qty = "2")),
    )
    private fun text(type: String, paid: Long = 0) = String(savedDocPdf(saved(type), paid, listOf(store), items).bytes, Charsets.ISO_8859_1)

    @Test fun makesTheSavedDocumentWithItsNumberCustomerStoreAndItems() {
        for (t in listOf(DocType.QUOTE, DocType.ORDER, DocType.INVOICE)) {
            val pdf = text(t)
            for (s in listOf("MOR1042", "Jo Smith", "ABC Pty Ltd t/a Howards Storage World", "TOWEL TO GO BALI ANTHRACITE")) assertTrue("$t has $s", pdf.contains(s))
        }
    }

    @Test fun printsThePaymentsRecordedAgainstIt() = assertTrue(text(DocType.INVOICE, 5000).contains("50.00"))

    @Test fun makesAMeasurementRecordToo() = assertTrue(text(DocType.MEASURE).contains("MOR1042"))
}
