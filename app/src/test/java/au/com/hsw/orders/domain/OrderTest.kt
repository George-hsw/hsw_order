package au.com.hsw.orders.domain

import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.data.actualStock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** The web app's src/lib/order.test.ts and actualStock.test.ts, case for case. */
class OrderTest {
    private val items = demoItems()
    private val soapDish = items.first { it.code == "ANA01092" }
    private fun codes(ps: List<Product>) = ps.map { it.item.code }

    // ---------- quantities ----------
    @Test fun acceptsWholeNumbersOnly() {
        assertEquals(12, parseQty("12"))
        assertEquals(0, parseQty(" 0 "))
        for (bad in listOf("", "1.5", "-2", "abc", "1e3", "100000")) assertNull(bad, parseQty(bad))
    }

    @Test fun warnsAboutMoqWithoutBlocking() {
        assertNull(moqNote(12, 6.0))
        assertTrue(moqNote(4, 6.0)!!.contains("MOQ not met: the minimum is 6"))
        assertTrue(moqNote(8, 6.0)!!.contains("MOQ not met: order in multiples of 6"))
        assertNull(moqNote(3, 1.0))
        assertNull(moqNote(0, 6.0))
    }

    @Test fun worksMoneyInCents() {
        assertEquals(0.3, lineCost(3, 0.1), 0.0)
        assertEquals(61.44, lineCost(12, 5.12), 0.0)
    }

    // ---------- finding items ----------
    @Test fun matchesAScanByBarcodeWithOrWithoutLeadingZeros() {
        assertEquals("ANA01092", findByScan(items, "9325039010921")?.code)
        assertEquals("ANA01092", findByScan(items, "09325039010921")?.code)
    }

    @Test fun matchesAScanByItemNoIgnoringCase() {
        assertEquals("ANA01095", findByScan(items, "ana01095")?.code)
        assertNull(findByScan(items, "000"))
        assertNull(findByScan(items, "  "))
    }

    @Test fun searchesEveryWord() {
        assertEquals(listOf("ANA01394", "ANA01095"), searchItems(items, "toilet brush").map { it.code })
        assertEquals("ANA01092", searchItems(items, "IHUW-03")[0].code)
        assertEquals(emptyList<Any>(), searchItems(items, "nothing like this"))
        assertEquals(emptyList<Any>(), searchItems(items, ""))
    }

    @Test fun ranksAnExactItemNoFirst() = assertEquals("ANA01093", searchItems(items, "ANA01093")[0].code)

    // ---------- order lines ----------
    @Test fun aRepeatScanUpdatesTheSameLine() {
        val first = applyLine(emptyList(), "o1", "sam@hsw.com.au", LineInput(soapDish, 6, 5.12))
        val again = applyLine(first, "o1", "lee@hsw.com.au", LineInput(soapDish, 12, 5.12))
        assertEquals(1, again.size)
        assertEquals(12, again[0].qty); assertEquals(2, again[0].revision); assertEquals("lee@hsw.com.au", again[0].updatedBy); assertEquals(first[0].id, again[0].id)
    }

    @Test fun aQuantityOfZeroTakesTheLineOff() {
        val lines = applyLine(emptyList(), "o1", "a", LineInput(soapDish, 6, 5.12))
        assertEquals(emptyList<OrderLine>(), applyLine(lines, "o1", "a", LineInput(soapDish, 0, 5.12)))
    }

    @Test fun totalsLinesUnitsAndCost() {
        assertEquals(Totals(2, 18, 184.02), totals(demoLines()))
        assertEquals(Totals(0, 0, 0.0), totals(emptyList()))
    }

    // ---------- vendor groups and Copy for NAV ----------
    private fun mk(code: String, vendor: String?, qty: Int) = OrderLine(code, "o", code, qty, 1.0, vendor, null, null, null, code, null, 1, null, "")

    @Test fun ordersVendorsThenItemsWithNoVendorLast() {
        val g = groupByVendor(listOf(mk("B2", "ZED001", 2), mk("A1", "ANAS001", 1), mk("A0", "ANAS001", 5), mk("X9", null, 3)))
        assertEquals(listOf("ANAS001", "ZED001", "No vendor"), g.map { it.vendor })
        assertEquals(listOf("A0", "A1"), g[0].lines.map { it.itemCode })
        assertEquals(6, g[0].totals.units)
    }

    @Test fun writesJustNoAndQuantity() {
        val g = groupByVendor(listOf(mk("00123", "V1", 4)))[0]
        assertEquals("00123\t4", navText(g))
        assertEquals("No.\tQuantity\n00123\t4", navText(g, true))
    }

    @Test fun writesOneRowPerItemInItemOrder() {
        val g = groupByVendor(listOf(mk("B2", "V1", 2), mk("A1", "V1", 24)))[0]
        assertEquals(listOf("A1\t24", "B2\t2"), navText(g).split("\n"))
    }

    // ---------- filtering and sorting a vendor range ----------
    private val range = rangeFor(items, demoStock("s"), "ANAS001") // stock: 91=6, 92=0, 93=6, 95=1, 96=5

    @Test fun keepsItemsWithLessThanTheLimitInStock() {
        assertEquals(listOf("ANA01092", "ANA01095"), codes(stockBelow(range, 2)))
        assertEquals(listOf("ANA01092"), codes(stockBelow(range, 1)))
        assertEquals(emptyList<Product>(), stockBelow(range, 0))
        assertEquals(5, stockBelow(range, null).size)
    }

    @Test fun countsAnItemWithNoStockRecordAsNone() = assertEquals(1, stockBelow(listOf(Product(range[0].item, null)), 1).size)

    @Test fun sortsByStockEitherWay() {
        assertEquals(listOf("ANA01092", "ANA01095", "ANA01096", "ANA01091", "ANA01093"), codes(sortProducts(range, SortBy.StockLow)))
        assertEquals(listOf("ANA01091", "ANA01093", "ANA01096", "ANA01095", "ANA01092"), codes(sortProducts(range, SortBy.StockHigh)))
    }

    @Test fun sortsByDescriptionWithoutChangingTheOriginal() {
        val before = codes(range)
        assertEquals(listOf("ANA01096", "ANA01092", "ANA01091", "ANA01095", "ANA01093"), codes(sortProducts(range, SortBy.Name)))
        assertEquals(before, codes(range))
    }

    @Test fun hasALabelForEverySort() = assertEquals(listOf("Code", "Name", "StockHigh", "StockLow"), SortBy.entries.map { it.name }.sorted())

    // ---------- stock freshness ----------
    @Test fun isStaleAfter36HoursOrWhenNeverSynced() {
        val now = Instant.parse("2026-11-05T12:00:00Z")
        assertEquals(false, isStale("2026-11-05T06:00:00Z", now))
        assertEquals(true, isStale("2026-11-03T06:00:00Z", now))
        assertEquals(true, isStale(null, now))
        assertEquals(false, isStale("2026-11-05T06:00:00.123+00:00", now)) // the database's own format
    }

    @Test fun syncedLabelSaysTodayOrTheDay() {
        val zone = java.time.ZoneId.of("Australia/Sydney")
        val now = Instant.parse("2026-11-05T02:00:00Z") // 1 pm Thursday in Sydney
        assertEquals("Stock as at 6:00 am", syncedLabel("2026-11-04T19:00:00+00:00", now, zone))
        assertEquals("Stock as at Tue 6:00 am", syncedLabel("2026-11-02T19:00:00Z", now, zone))
        assertEquals("Stock has not synced yet", syncedLabel(null, now, zone))
    }

    // ---------- vendors ----------
    @Test fun takesTheVendorFromTheStockRowFirst() {
        val stock = demoStock("s")
        val brush = items.first { it.code == "ANA01394" }
        assertEquals("MYHO001", vendorOf(brush, stock.first { it.itemCode == "ANA01394" }))
        assertEquals("ANAS001", vendorOf(brush, null))
        assertNull(vendorOf(brush.copy(vendorNo = null), null))
    }

    @Test fun listsEachVendorOnceWithItsItemCount() =
        assertEquals(listOf(VendorOption("ANAS001", 5), VendorOption("MYHO001", 4)), vendorOptions(items, demoStock("s")))

    @Test fun putsTheChosenVendorOnTheLine() =
        assertEquals("MYHO001", applyLine(emptyList(), "o1", "a", LineInput(soapDish, 6, 5.12, "MYHO001"))[0].vendorNo)

    // ---------- warnings ----------
    @Test fun warningsNeverStopAnOrder() {
        val blocked = items.first { it.blocked }
        assertTrue(itemWarnings(blocked, null, 6).map { it.text }.contains("Blocked in NAV. Check before you order it"))
        assertTrue(itemWarnings(blocked, null, 6).all { it.level == Level.Warn })
        val stock = StockRow(soapDish.code, 0.0, 0.0, 0.0, null, 6.0, "ANAS001", "s", 0.0, 5.12, 3.0, false, "")
        assertEquals(emptyList<Warning>(), itemWarnings(soapDish, stock, 12))
        assertEquals(Warning("MOQ not met: the minimum is 6", Level.Error), itemWarnings(soapDish, stock, 4)[0])
        assertTrue(itemWarnings(soapDish, null, 6).map { it.text }.contains("No stock record for this store"))
        assertTrue(itemWarnings(soapDish.copy(vendorNo = null), stock.copy(vendorNo = null), 6).map { it.text }.contains("No vendor on this item"))
        assertTrue(itemWarnings(soapDish, stock.copy(poBlocked = true), 6).map { it.text }.contains("PO blocked at this store in NAV. Check before you order it"))
    }

    // ---------- a vendor's range ----------
    @Test fun listsEveryItemTheStoreOrdersFromThatVendor() {
        assertEquals(listOf("ANA01091", "ANA01092", "ANA01093", "ANA01095", "ANA01096"), codes(range))
        assertEquals(6.0, range[0].stock?.inventory)
        assertEquals(listOf("ANA0001", "ANA01394", "MYH0001", "MYH0002"), codes(rangeFor(items, demoStock("s"), "MYHO001")))
        assertEquals(emptyList<Product>(), rangeFor(items, demoStock("s"), "NOBODY"))
    }

    // ---------- actualStock ----------
    private fun row(inventory: Double, sold: Double? = null) = StockRow("A", inventory, qtySoldNotPosted = sold)

    @Test fun takesUnpostedSalesOffWhicheverSign() {
        assertEquals(11.0, actualStock(row(14.0, -3.0)).inventory, 0.0)
        assertEquals(22.0, actualStock(row(24.0, 2.0)).inventory, 0.0)
        assertEquals(23.0, actualStock(row(24.0, -1.0)).inventory, 0.0)
    }

    @Test fun leavesStockAloneWhenNothingIsUnposted() = assertEquals(10.0, actualStock(row(10.0)).inventory, 0.0)

    @Test fun canGoBelowZero() = assertEquals(-3.0, actualStock(row(2.0, -5.0)).inventory, 0.0)
}
