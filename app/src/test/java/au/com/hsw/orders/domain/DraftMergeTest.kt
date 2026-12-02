package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Test

/** The web app's draftSync.test.ts and photos.test.ts, case for case. */
class DraftMergeTest {
    private fun QuoteInput.withLine(i: Int, code: String, qty: String = "1") = copy(lines = lines.mapIndexed { n, l -> if (n == i) l.copy(code = code, qty = qty) else l })
    private fun QuoteInput.named(name: String) = copy(customer = customer.copy(name = name))
    private val base = emptyQuote()

    @Test fun keepsACustomerNameTypedHereAndAnItemScannedOnTheOtherDevice() {
        val merged = mergeQuotes(base, base.named("Jo Smith"), base.withLine(0, "ABC123"))
        assertEquals("Jo Smith", merged.customer.name)
        assertEquals("ABC123", merged.lines[0].code)
    }

    @Test fun takesALineTheOtherDeviceDeletedWhenNothingHereChangedThatLine() {
        val shared = base.withLine(0, "A1").withLine(1, "B2")
        val merged = mergeQuotes(shared, shared, base.withLine(1, "B2")) // line 0 deleted over there
        assertEquals("", merged.lines[0].code)
        assertEquals("B2", merged.lines[1].code)
    }

    @Test fun keepsThisDevicesEditToALineItChangedAndStillTakesTheOthers() {
        val shared = base.withLine(0, "A1")
        val local = shared.withLine(0, "A1", "5") // quantity changed here
        val remote = shared.withLine(0, "A1", "2").withLine(1, "B2") // quantity changed there too, plus a new line
        val merged = mergeQuotes(shared, local, remote)
        assertEquals("5", merged.lines[0].qty)
        assertEquals("B2", merged.lines[1].code)
    }

    @Test fun isJustTheOtherDevicesQuoteWhenNothingChangedHere() {
        val remote = base.withLine(2, "C3").named("Pat")
        assertEquals(remote, mergeQuotes(base, base, remote))
    }

    @Test fun shrinksTheLongestSideToTheLimitAndKeepsTheShape() {
        assertEquals(PHOTO_MAX to 960, fitWithin(4000, 3000))
        assertEquals(960 to PHOTO_MAX, fitWithin(3000, 4000))
    }

    @Test fun neverMakesASmallPhotoBigger() = assertEquals(800 to 600, fitWithin(800, 600))
}
