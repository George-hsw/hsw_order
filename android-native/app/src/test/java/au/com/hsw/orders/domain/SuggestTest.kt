package au.com.hsw.orders.domain

import au.com.hsw.orders.data.StockRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's suggest.test.ts and insights.test.ts, case for case. */
class SuggestTest {
    private fun flat(n: Int, v: Double) = List(n) { v }
    private fun base(
        series: List<Double> = flat(13, 6.0), storeUnits: List<Double> = flat(13, 1000.0), inventory: Double = 0.0, onOrder: Double = 0.0,
        inOrder: Double = 0.0, waiting: Double = 0.0, moq: Double = 1.0, weeks: Int = 4, safetyZ: Double = 0.0,
    ) = SuggestIn(series, storeUnits, inventory, onOrder, 0.0, inOrder, waiting, moq, weeks, safetyZ)

    // ---------- demand ----------
    @Test fun aSteadySellerIsItsOwnRate() {
        val d = demandOf(flat(13, 6.0), flat(13, 1000.0))
        assertEquals(6.0, d.rate, 1e-9)
        assertEquals(1.0, d.trend, 0.0)
    }

    @Test fun latelyCountsMoreThanTheLongView() {
        val d = demandOf(flat(8, 2.0) + flat(5, 10.0), flat(13, 1000.0))
        assertEquals(10.0, d.recent, 0.0)
        assertEquals((8 * 2 + 5 * 10) / 13.0, d.long, 1e-5)
        assertEquals(0.6 * 10 + 0.4 * d.long, d.rate, 1e-5)
    }

    @Test fun oneBigWeekCannotDriveTheOrder() {
        val spiky = flat(12, 1.0) + 60.0
        val capped = demandOf(spiky, flat(13, 1000.0)).rate
        val mean = spiky.sum() / 13
        assertTrue(capped < mean)
        val ceiling = maxOf(Demand.CAP_K * mean, Demand.CAP_FLOOR)
        assertEquals(0.6 * ((4 * 1 + ceiling) / 5) + 0.4 * ((12 + ceiling) / 13), capped, 1e-5)
    }

    @Test fun aSlowingStoreLowersEveryItemWithinLimits() {
        assertTrue(demandOf(flat(13, 6.0), flat(9, 1000.0) + flat(4, 700.0)).trend < 1)
        assertEquals(Demand.TREND_MIN, demandOf(flat(13, 6.0), flat(9, 1000.0) + flat(4, 10.0)).trend, 0.0)
        assertEquals(Demand.TREND_MAX, demandOf(flat(13, 6.0), flat(9, 100.0) + flat(4, 5000.0)).trend, 0.0)
    }

    // ---------- a suggested line ----------
    @Test fun ordersUpToTheWeeksInMultiplesOfTheMoq() {
        val s = suggestLine(base(inventory = 5.0, onOrder = 3.0, moq = 6.0))
        assertEquals(listOf(16.0, 18.0), listOf(s.need, s.qty)); assertTrue(s.fill); assertFalse(s.hold)
        assertTrue(s.why.contains("Order 18 (MOQ 6)"))
    }

    @Test fun countsThisOrderAndWaitingCustomers() {
        assertEquals(0.0, suggestLine(base(inOrder = 24.0)).qty, 0.0)
        assertEquals(29.0, suggestLine(base(waiting = 5.0)).qty, 0.0)
    }

    @Test fun ordersNothingWhenCovered() {
        val s = suggestLine(base(inventory = 100.0))
        assertEquals(0.0, s.qty, 0.0)
        assertTrue(s.why.contains("Nothing needed"))
    }

    @Test fun leavesAnOversizedMoqForThePerson() {
        val s = suggestLine(base(series = flat(13, 1.0), moq = 100.0))
        assertEquals(100.0, s.qty, 0.0)
        assertFalse(s.fill); assertTrue(s.hold)
        assertTrue(s.why.contains("your call"))
    }

    @Test fun aSlowSellerOnlyWhenOutAndReallySold() {
        val slow = flat(11, 0.0) + listOf(1.0, 1.0)
        assertEquals(1.0, suggestLine(base(series = slow, inventory = 0.0)).qty, 0.0)
        assertEquals(0.0, suggestLine(base(series = slow, inventory = 2.0)).qty, 0.0)
        assertEquals(0.0, suggestLine(base(series = flat(13, 0.0), inventory = 0.0)).qty, 0.0)
        assertEquals(0.0, suggestLine(base(series = flat(12, 0.0) + 1.0, inventory = 0.0)).qty, 0.0)
    }

    @Test fun saysPlainlyWhatIsInStockSoldAndOnOrder() {
        val s = suggestLine(base(inventory = 3.0, onOrder = 40.0))
        assertTrue(s.brief.contains("In stock 3"))
        assertTrue(s.brief.contains("on order 40"))
        assertTrue(s.why.contains("40 on a purchase order"))
        assertEquals(0.0, s.qty, 0.0)
    }

    @Test fun aCustomerOrderForAnItemThatDoesNotSellIsStillOrdered() = assertEquals(3.0, suggestLine(base(series = flat(13, 0.0), waiting = 3.0)).qty, 0.0)

    @Test fun neverNegativeAndShowsItsWorking() {
        val s = suggestLine(base(inventory = -4.0))
        assertTrue(s.qty >= 0)
        assertTrue(Regex("^In stock 0, sold \\d+ in the last 13 weeks, on order 0").containsMatchIn(s.why))
    }

    // ---------- what operations asks for ----------
    @Test fun aHoldOrdersUpToTheMinimum() {
        assertEquals(4.0, holdQty(6.0, 2.0, 1.0), 0.0)
        assertEquals(6.0, holdQty(6.0, 2.0, 6.0), 0.0)
        assertEquals(0.0, holdQty(6.0, 6.0, 1.0), 0.0)
        assertEquals(0.0, holdQty(6.0, 9.0, 1.0), 0.0)
        assertEquals(6.0, holdQty(6.0, -3.0, 1.0), 0.0)
    }

    @Test fun aPushStopsOnceOrdered() {
        assertEquals(10.0, pushQty(10.0, 0.0), 0.0)
        assertEquals(6.0, pushQty(10.0, 4.0), 0.0)
        assertEquals(0.0, pushQty(10.0, 10.0), 0.0)
    }

    @Test fun theWorkingShowsWholeNumbersOnly() {
        for (series in listOf(flat(13, 1.0), flat(12, 0.0) + 5.0, flat(13, 6.0), flat(8, 2.0) + flat(5, 0.0))) {
            for (weeks in listOf(1, 4, 6)) {
                val s = suggestLine(base(series = series, weeks = weeks, inventory = 1.0, moq = 3.0, storeUnits = flat(9, 1000.0) + flat(4, 500.0)))
                assertFalse(s.brief, Regex("\\d\\.\\d").containsMatchIn(s.brief))
                assertFalse(s.why, Regex("\\d\\.\\d").containsMatchIn(s.why))
            }
        }
    }

    // ---------- safety stock ----------
    private val uneven = listOf(0.0, 0.0, 8.0, 0.0, 0.0, 7.0, 0.0, 0.0, 9.0, 0.0, 0.0, 8.0, 0.0)
    private val steady = flat(13, 2.5)
    private fun inp(series: List<Double>, z: Double = 0.0, weeks: Int = 4, storeUnits: List<Double> = flat(13, 1000.0)) =
        SuggestIn(series, storeUnits, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, weeks, z)

    @Test fun zeroZChangesNothing() {
        assertEquals(0.0, suggestLine(inp(uneven)).buffer, 0.0)
        assertEquals(suggestLine(inp(uneven)).qty, suggestLine(inp(uneven, 0.0)).qty, 0.0)
    }

    @Test fun anUnevenSellerGetsABuffer() {
        val lumpy = suggestLine(inp(uneven, 1.04)); val flatS = suggestLine(inp(steady, 1.04))
        assertTrue(lumpy.buffer > 0); assertTrue(lumpy.qty > suggestLine(inp(uneven)).qty)
        assertEquals(0.0, flatS.buffer, 0.0)
        assertTrue(lumpy.why.contains("spare because its sales are uneven"))
    }

    @Test fun neverMoreThanHalfOfRateTimesCover() {
        val a = suggestLine(inp(uneven, 0.84)); val b = suggestLine(inp(uneven, 1.64)); val huge = suggestLine(inp(uneven, 3.0))
        assertTrue(b.buffer >= a.buffer)
        assertTrue(huge.buffer <= 0.5 * huge.rate * 4 + 1e-9)
    }

    @Test fun noBufferForASlowSellerOrUnderEightWeeks() {
        assertEquals(0.0, suggestLine(inp(flat(12, 0.0) + 3.0, 1.64)).buffer, 0.0)
        assertEquals(0.0, suggestLine(inp(listOf(0.0, 9.0, 0.0, 9.0, 0.0, 9.0, 0.0), 1.64)).buffer, 0.0)
    }

    @Test fun sameQuantitiesAsTheDatabase() {
        val lumpy = uneven; val tot = lumpy.map { it + 2.5 }
        fun qty(series: List<Double>, z: Double) = suggestLine(inp(series, z, 12, tot)).qty
        for ((z, want) in listOf(0.0 to 53.0, 1.04 to 63.0, 3.0 to 65.0)) assertEquals(want, qty(lumpy, z) + qty(flat(13, 2.5), z), 0.0)
    }

    // ---------- insights: ratesFrom ----------
    @Test fun ratesAverageOverTheWeeksLoaded() {
        val r = ratesFrom(listOf(RateRow("A", 6.0, 202701), RateRow("A", 2.0, 202702), RateRow("B", 4.0, 202702), RateRow("C", 0.0, 202703), RateRow("D", 0.0, 202704)))
        assertEquals(4, r.weeks)
        assertEquals(2.0, r.perWeek["A"]!!, 0.0)
        assertEquals(1.0, r.perWeek["B"]!!, 0.0)
        assertEquals(0.0, r.perWeek["C"]!!, 0.0)
    }

    @Test fun ratesIgnoreRefundsAndAreEmptyWithNoRows() {
        assertEquals(2.5, ratesFrom(listOf(RateRow("A", -3.0, 1), RateRow("A", 5.0, 2))).perWeek["A"]!!, 0.0)
        assertEquals(0, ratesFrom(emptyList()).weeks)
    }

    @Test fun ratesUseTheLatest13WeeksButKeepTheHistory() {
        val r = ratesFrom(List(20) { i -> RateRow("A", if (i < 7) 100.0 else 2.0, 202601 + i) })
        assertEquals(13, r.weeks)
        assertEquals(2.0, r.perWeek["A"]!!, 0.0)
        assertEquals(13, r.series!!["A"]!!.size)
        assertEquals(20, r.history!!["A"]!!.size)
        assertEquals(8.0, r.history!!["A"]!!.takeLast(4).sum(), 0.0)
    }

    // ---------- cover choices ----------
    @Test fun coverChoicesStartAt8AndStepBy4() {
        assertEquals(listOf(8, 9), coverChoices(9))
        assertEquals(listOf(8, 12), coverChoices(12))
        assertEquals(listOf(8, 12, 16, 19), coverChoices(19))
        assertEquals(listOf(8, 12, 16, 20), coverChoices(20))
        assertEquals(listOf(8, 12, 16, 20, 24, 26), coverChoices(26))
        assertEquals(listOf(8, 12, 16, 20, 24, 26), coverChoices(40))
        assertEquals(listOf(8, 12), coverChoices(0))
    }

    @Test fun aSavedTargetCountsAsTheFirstChoiceAtOrAboveIt() {
        assertEquals(8, coverFor(4, 19)); assertEquals(12, coverFor(9, 19)); assertEquals(16, coverFor(14, 19))
        assertEquals(19, coverFor(20, 19)); assertEquals(20, coverFor(19, 20)); assertEquals(9, coverFor(12, 9))
    }

    // ---------- stockInsight ----------
    private fun st(inventory: Double, onPo: Double, transferIn: Double = 0.0) = StockRow("A", inventory, onPo, transferIn)

    @Test fun insightCountsStockOnOrderAndTransfers() {
        val s = stockInsight(st(2.0, 1.0, 1.0), 3.0, 4, 6.0)
        assertEquals(4.0, s.have, 0.0)
        assertEquals(4 / 3.0, s.cover!!, 1e-9)
        assertTrue(s.low)
        assertEquals(12.0, s.suggest, 0.0)
    }

    @Test fun insightSuggestsNothingWhenCovered() {
        val s = stockInsight(st(20.0, 0.0), 2.0, 4, 1.0)
        assertFalse(s.low); assertEquals(0.0, s.suggest, 0.0)
    }

    @Test fun anItemThatDoesNotSellIsNeverLow() {
        val s = stockInsight(st(0.0, 0.0), 0.0, 4, 1.0)
        assertNull(s.cover); assertFalse(s.low); assertEquals(0.0, s.suggest, 0.0)
    }

    @Test fun insightCountsTheOpenOrder() {
        val s = stockInsight(st(0.0, 0.0), 3.5, 4, 6.0, 12.0)
        assertEquals(12.0, s.have, 0.0); assertEquals(6.0, s.suggest, 0.0)
        assertFalse(stockInsight(st(0.0, 0.0), 3.5, 4, 6.0, 18.0).low)
    }

    @Test fun insightTreatsMissingStockAsNoneAndABadMoqAsOne() {
        val s = stockInsight(null, 1.5, 2, 0.0)
        assertEquals(0.0, s.have, 0.0); assertEquals(3.0, s.suggest, 0.0)
    }

    // ---------- text ----------
    @Test fun wordsRatesAndCoverPlainly() {
        assertEquals("not selling", coverText(null))
        assertEquals("no stock left", coverText(0.0))
        assertEquals("1 week of stock", coverText(1.25))
        assertEquals("under 1 week of stock", coverText(0.4))
        assertEquals("7 weeks of stock", coverText(7.9))
        assertEquals("over a year of stock", coverText(60.0))
    }

    @Test fun lowWhyExplainsItself() {
        assertEquals("In stock 2, sold 10 in the last 13 weeks, on order 0. That lasts 2 weeks, and this store aims to hold 4 weeks.", lowWhy(2.0, 0.0, 10.0, 13, 2.5, 4))
        assertEquals("Low, 2 weeks left", lowLabel(2.5))
        assertEquals("Low, under 1 week left", lowLabel(0.4))
        assertEquals("Low, out of stock", lowLabel(0.0))
    }
}
