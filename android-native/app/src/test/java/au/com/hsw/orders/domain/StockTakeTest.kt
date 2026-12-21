package au.com.hsw.orders.domain

import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

/** The web app's src/lib/stocktake.test.ts, case for case. */
class StockTakeTest {
    private fun line(code: String, counted: Int, systemQty: Double, unitCost: Double = 10.0, description: String = "Item $code", uom: String? = "EACH") =
        CountLine(code, "c1", code, counted, systemQty, unitCost, description, null, null, null, null, uom, 1, null, "")
    private fun codes(ls: List<CountLine>) = ls.map { it.itemCode }

    // ---------- variance and verdict ----------
    @Test fun isCountedMinusSystem() {
        assertEquals(-3.0, variance(line("A", 9, 12.0)), 0.0)
        assertEquals(2.0, variance(line("A", 14, 12.0)), 0.0)
        assertEquals(0.0, variance(line("A", 6, 6.0)), 0.0)
    }

    @Test fun copesWithAFractionalSystemQuantity() {
        assertEquals(-0.5, variance(line("A", 6, 6.5)), 0.0)
        assertEquals(0.1, variance(line("A", 3, 2.9)), 0.0)
    }

    @Test fun saysWhatTheSystemSaidAndHowFarOffTheCountIs() {
        assertEquals(Verdict(VerdictKind.Short, "The system says 12. You counted 9, which is 3 fewer."), verdict(9, 12.0))
        assertEquals(VerdictKind.Over, verdict(14, 12.0).kind)
        assertEquals(VerdictKind.Match, verdict(6, 6.0).kind)
    }

    @Test fun showsARealMinusSign() {
        assertEquals("−3", fmtDiff(-3.0))
        assertEquals("+2", fmtDiff(2.0))
        assertEquals("0", fmtDiff(0.0))
    }

    // ---------- splitting a count into the two NAV journals ----------
    private val lines = listOf(line("B2", 9, 12.0), line("A1", 5, 2.0), line("C3", 4, 4.0), line("D4", 0, 7.0), line("E5", 3, 1.0))

    @Test fun sendsGainsToPositiveLossesToNegativeAndLeavesMatchesOut() {
        val s = splitAdjustments(lines)
        assertEquals(listOf("A1", "E5"), codes(s.positive))
        assertEquals(listOf("B2", "D4"), codes(s.negative))
        assertEquals(listOf("C3"), codes(s.matched))
    }

    @Test fun totalsUnitsAndDollarsForEachSideWithoutDrifting() {
        val t = countTotals(listOf(line("A", 5, 2.0, 0.1), line("B", 0, 7.0, 3.33), line("C", 4, 4.0)))
        assertEquals(3, t.counted); assertEquals(1, t.matched); assertEquals(2, t.differ)
        assertEquals(3.0, t.gainUnits, 0.0); assertEquals(7.0, t.lossUnits, 0.0)
        assertEquals(0.3, t.gainValue, 0.0); assertEquals(23.31, t.lossValue, 0.0)
    }

    @Test fun valuesADifferenceAtStoreCostAlwaysPositive() {
        assertEquals(7.5, adjustValue(line("A", 9, 12.0, 2.5)), 0.0)
        assertEquals(5.0, adjustValue(line("A", 14, 12.0, 2.5)), 0.0)
    }

    @Test fun putsTheBiggestDollarDifferencesFirstInTheReview() {
        assertEquals(listOf("B", "D", "A", "C"), codes(byImpact(listOf(line("A", 5, 4.0, 1.0), line("B", 0, 3.0, 50.0), line("C", 9, 9.0), line("D", 1, 5.0, 2.0)))))
    }

    // ---------- copy for NAV ----------
    private val navLines = listOf(line("0042", 9, 12.0, 10.0, description = "Tab\there"), line("A1", 5, 2.0), line("C3", 4, 4.0))
    private val day = LocalDate.of(2026, 11, 13)

    @Test fun writesTabSeparatedItemJournalLinesForOneSideOnlyQuantityAsAPositiveSize() {
        assertEquals("13/11/2026\t\t0042\tTab here\tEA\t3\t40", navAdjustText(navLines, Side.Negative, day))
        assertEquals("13/11/2026\t\tA1\tItem A1\tEA\t3\t40", navAdjustText(navLines, Side.Positive, day))
    }

    @Test fun canIncludeAHeaderRowAndIsEmptyWhenASideHasNothing() {
        assertEquals("Posting Date\tBarcode\tItem No.\tDescription\tUnit of Measure\tQuantity\tReason Code", navAdjustText(navLines, Side.Positive, day, true).split("\n")[0])
        assertEquals("", navAdjustText(listOf(line("C3", 4, 4.0)), Side.Negative, day))
    }

    @Test fun listsOnlyTheSidesStillToBeEnteredInNav() {
        val split = splitAdjustments(navLines)
        assertEquals(listOf(Side.Positive, Side.Negative), sidesToPost(null, null, split))
        assertEquals(listOf(Side.Negative), sidesToPost("IJ-1", null, split))
        assertEquals(emptyList<Side>(), sidesToPost("IJ-1", "IJ-2", split))
    }

    // ---------- counting ----------
    @Test fun addsASecondCountOfTheSameItemToTheFirst() {
        assertEquals(10, addCounts(6, 4))
        assertEquals(4, addCounts(null, 4))
    }

    private fun item(code: String) = ItemRow(code, code, null, null, null, null, null, "ACTIVE", 1.0, false, null, null, null, false)
    private fun prod(code: String, inv: Double? = null) = Product(item(code), inv?.let { StockRow(code, inventory = it) })

    @Test fun listsWhatIsStillToCountItemsHoldingStockFirst() {
        val left = stillToCount(listOf(prod("A", 0.0), prod("B", 5.0), prod("C", 9.0), prod("D")), listOf(line("C", 9, 9.0)))
        assertEquals(listOf("B", "A", "D"), left.map { it.item.code })
    }

    @Test fun listsOnlyItemsWithStockOnTheSystemNegativesIncludedAndNoneWithoutAStockRecord() {
        val listed = onHand(listOf(prod("A", 0.0), prod("B", 5.0), prod("C", -2.0), prod("D"), prod("E", 0.5)))
        assertEquals(listOf("B", "C", "E"), listed.map { it.item.code })
    }

    private fun count(id: String, scopeValue: String, status: String, savedAt: String?) =
        CountRow(id, "s", "rolling", "", "vendor", scopeValue, status, null, null, null, "2026-01-01", savedAt, null)

    @Test fun findsWhenAVendorWasLastCountedIgnoringCountsStillOpen() {
        val counts = listOf(count("1", "ANAS001", "saved", "2026-03-01"), count("2", "ANAS001", "posted", "2026-09-01"), count("3", "ANAS001", "open", null), count("4", "MYHO001", "saved", "2026-05-05"))
        assertEquals("2026-09-01", lastCounted(counts, "vendor", "ANAS001"))
        assertNull(lastCounted(counts, "vendor", "NOPE"))
    }

    // ---------- the labels the screens show (scopeLabel and fmtQty, used throughout) ----------
    @Test fun namesACountByWhatItCovers() {
        assertEquals("Full stock take", scopeLabel("full", "none", null))
        assertEquals("Vendor ANAS001", scopeLabel("rolling", "vendor", "ANAS001"))
        assertEquals("Category BATH-SETS_ACCS", scopeLabel("rolling", "category", "BATH-SETS_ACCS"))
        assertEquals("Scanned items", scopeLabel("rolling", "none", null))
    }

    @Test fun printsQuantitiesAsJavaScriptDoes() {
        assertEquals("6", fmtQty(6.0))
        assertEquals("6.5", fmtQty(6.5))
        assertEquals("0.1", fmtQty(0.1))
        assertEquals("-2", fmtQty(-2.0))
        assertEquals("0", fmtQty(-0.0))
        assertEquals("12345.68", fmtQty(12345.678))
    }
}
