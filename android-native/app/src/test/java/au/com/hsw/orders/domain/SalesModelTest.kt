package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemWeek
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's src/lib/sales/model.test.ts and src/lib/forecast.test.ts, case for case, with niceMax from Charts.tsx. */
class SalesModelTest {
    private fun item(
        code: String = "A", qty: Double = 0.0, net: Double = 0.0, groupQty: Double = 0.0, stocking: Int = 0, loss: Double = 0.0, inventory: Double = 0.0,
        vendor: String? = "V", division: String? = null,
    ) = ItemSale(itemCode = code, description = "a", vendorNo = vendor, division = division, qty = qty, netSales = net, groupQty = groupQty, storesStocking = stocking, potentialLoss = loss, inventory = inventory, moq = 1.0)
    private fun near(expected: Double, actual: Double?, eps: Double = 1e-9) { assertNotNull(actual); assertEquals(expected, actual!!, eps) }

    // ---------- numbers and wording ----------
    @Test fun worksOutTheChangeOnLastYear() {
        near(0.05, change(105.0, 100.0)); near(-0.5, change(50.0, 100.0)); assertNull(change(10.0, 0.0))
    }
    @Test fun writesPercentagesMoneyAndCompactNumbers() {
        assertEquals("+5.2%", pctText(0.052)); assertEquals("−6.1%", pctText(-0.0606)); assertEquals("0.0%", pctText(0.0)); assertEquals("no comparison", pctText(null))
        assertEquals("$31,562.64", money2(31562.64)); assertEquals("$243.68", money2(243.68)); assertEquals("$12.00", money2(12.0)); assertEquals("−$5.40", money2(-5.4))
        assertEquals("950", compact(950.0)); assertEquals("13K", compact(12900.0)); assertEquals("1.3K", compact(1250.0)); assertEquals("1.3M", compact(1250000.0))
    }
    @Test fun writesOrdinalsAndRanks() {
        assertEquals(listOf("1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th"), listOf(1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111).map(::ordinal))
        assertEquals("6th of 24", rankText(RankRow(RankMetric.Sales, 6, 24)))
    }
    @Test fun labelsWeeksAndDateRanges() {
        assertEquals("FY27 week 10", weekLabel(Wk(2027, 10))); assertEquals("31 Aug to 6 Sep", rangeText("2026-08-31", "2026-09-06"))
    }

    // ---------- item flags ----------
    @Test fun flagsAnItemWithNoStockThatSellsOrWhoseSalesWereLost() {
        assertEquals(ItemFlag.Out, itemFlag(item(inventory = 0.0, qty = 3.0)))
        assertEquals(ItemFlag.Out, itemFlag(item(inventory = -2.0, loss = 60.0)))
        assertEquals(ItemFlag.Out, itemFlag(item(inventory = 0.0, groupQty = 10.0, stocking = 5)))
    }
    @Test fun doesNotFlagAnItemWithNoStockThatNobodySells() { assertEquals(ItemFlag.Ok, itemFlag(item(inventory = 0.0))) }
    @Test fun flagsStockThatIsNotSellingWhileTheChainSellsIt() {
        assertEquals(ItemFlag.NotSelling, itemFlag(item(inventory = 6.0, qty = 0.0, groupQty = 12.0, stocking = 10)))
        assertEquals(ItemFlag.Ok, itemFlag(item(inventory = 6.0, qty = 0.0, groupQty = 0.0)))
    }
    @Test fun comparesSalesWithTheAverageStoreThatStocksTheItem() {
        fun base(qty: Double = 0.0) = item(inventory = 5.0, groupQty = 20.0, stocking = 10, qty = qty) // chain average 2
        assertEquals(2.0, chainAvg(base()), 0.0)
        assertEquals(ItemFlag.Below, itemFlag(base(1.0))); assertEquals(ItemFlag.Above, itemFlag(base(5.0))); assertEquals(ItemFlag.Ok, itemFlag(base(2.0)))
    }
    @Test fun countsTheFlags() {
        val c = flagCounts(listOf(item(inventory = 0.0, qty = 1.0), item(inventory = 0.0, qty = 2.0), item(inventory = 5.0, qty = 0.0, groupQty = 4.0, stocking = 2), item()))
        assertEquals(mapOf(ItemFlag.Out to 2, ItemFlag.NotSelling to 1, ItemFlag.Below to 0, ItemFlag.Above to 0, ItemFlag.Ok to 1), c)
    }
    @Test fun listsTheBiggestValuesIgnoringZeros() {
        val items = listOf(item("A", qty = 3.0), item("B", qty = 9.0), item("C", qty = 0.0), item("D", qty = 9.0))
        assertEquals(listOf("B", "D"), topBy(items, ItemKey.Qty, 2).map { it.itemCode })
        assertEquals(3, topBy(items, ItemKey.Qty, 10).size)
    }

    // ---------- weeks ----------
    @Test fun listsDistinctWeeksNewestFirst() {
        assertEquals(listOf(Wk(2027, 10), Wk(2027, 9), Wk(2026, 52)), weeksOf(listOf(Wk(2027, 9), Wk(2027, 10), Wk(2027, 9), Wk(2026, 52))))
    }

    // ---------- one item over the weeks ----------
    private fun w(week: Int, qty: Double) = ItemWeek(fy = 2027, week = week, qty = qty, netSales = qty * 10, storeRank = 5, businessRank = 40, groupQty = qty * 2, storesStocking = 4, potentialLoss = 0.0)
    @Test fun sortsTheWeeksTotalsThemAndSetsTheAverageStoreBesideEach() {
        val t = itemTrend(listOf(w(3, 6.0), w(1, 2.0), w(2, 4.0)))
        assertEquals(listOf(1, 2, 3), t.weeks.map { it.week })
        assertEquals(12.0, t.totalQty, 0.0); assertEquals(120.0, t.totalSales, 0.0)
        assertEquals(1.0, t.weeks[0].chainAvg, 0.0) // 4 units across 4 stores
        assertEquals(3, t.last?.week); assertEquals(6.0, t.best!!.qty, 0.0)
    }
    @Test fun worksOutGrowthOverTheLastFourWeeksAgainstTheFourBeforeAndWeekOnWeek() {
        val t = itemTrend(listOf(1, 1, 1, 1, 2, 2, 2, 3).mapIndexed { i, q -> w(i + 1, q.toDouble()) })
        near(1.25, t.growth4) // 2+2+2+3 = 9 units against 4
        near(0.5, t.growth1) // 3 against 2
    }
    @Test fun saysNothingWhenThereIsNothingToCompareWith() {
        val t = itemTrend(listOf(w(1, 5.0)))
        assertNull(t.growth4); assertNull(t.growth1); assertNull(itemTrend(emptyList()).last)
    }

    // ---------- topSellers ----------
    private val sellers = listOf(
        item("A", 10.0, 50.0, vendor = "V1", division = "HOME_DECOR"), item("B", 2.0, 200.0, vendor = "V1", division = "KITCHEN"),
        item("C", 7.0, 70.0, vendor = "V2", division = "KITCHEN"), item("D", 0.0, 0.0, vendor = "V2", division = "KITCHEN"),
    )
    @Test fun ranksBySalesOrByUnitsAndLeavesOutWhatDidNotSell() {
        assertEquals(listOf("B", "C", "A"), topSellers(sellers, TopFilter(10, ItemKey.NetSales)).map { it.itemCode })
        assertEquals(listOf("A", "C"), topSellers(sellers, TopFilter(2, ItemKey.Qty)).map { it.itemCode })
    }
    @Test fun narrowsToAVendorAndACategory() {
        assertEquals(listOf("A", "B"), topSellers(sellers, TopFilter(10, ItemKey.Qty, vendor = "V1")).map { it.itemCode })
        assertEquals(listOf("C"), topSellers(sellers, TopFilter(10, ItemKey.Qty, vendor = "V2", division = "KITCHEN")).map { it.itemCode })
    }
    @Test fun listsVendorsAndCategoriesOnceEachAndWordsADivision() {
        assertEquals(listOf("V1", "V2"), distinctOf(sellers) { it.vendorNo }); assertEquals("Home decor", divisionLabel("HOME_DECOR"))
    }

    // ---------- periods ----------
    private fun wk(fy: Int, week: Int, end: String) = WeekDates(fy, week, end.substring(0, 8) + "01", end)
    private val pweeks = listOf(wk(26, 50, "2026-06-28"), wk(27, 1, "2026-07-05"), wk(27, 2, "2026-07-12"), wk(27, 3, "2026-07-19"), wk(27, 4, "2026-07-26"), wk(27, 5, "2026-08-02"), wk(27, 6, "2026-08-09"))
    private fun k(ws: List<WeekDates>) = ws.map { it.fy * 100 + it.week }
    @Test fun picksTheNewestWeeksAMonthTheYearToDateAndTheLastYear() {
        assertEquals(listOf(2703, 2704, 2705, 2706), k(resolvePeriod(PeriodKey.Last4, pweeks)))
        assertEquals(listOf(2705, 2706), k(resolvePeriod(PeriodKey.Month, pweeks))) // newest is week 6, in the second retail month (weeks 5 to 8)
        assertEquals(listOf(2701, 2702, 2703, 2704), k(resolvePeriod(PeriodKey.LastMonth, pweeks)))
        assertEquals(listOf(2701, 2702, 2703, 2704, 2705, 2706), k(resolvePeriod(PeriodKey.Fytd, pweeks)))
        assertEquals(listOf(2650), k(resolvePeriod(PeriodKey.LastFy, pweeks)))
        assertEquals(listOf(2702, 2703, 2704), k(resolvePeriod(PeriodKey.Custom, pweeks, from = 2704, to = 2702)))
        assertEquals(listOf(2702), k(resolvePeriod(PeriodKey.Week, pweeks, one = Wk(27, 2))))
        assertEquals(emptyList<WeekDates>(), resolvePeriod(PeriodKey.Last4, emptyList()))
    }
    @Test fun wordsAPeriod() {
        assertTrue(periodText(resolvePeriod(PeriodKey.Custom, pweeks, from = 2702, to = 2704)).contains("FY27 weeks 2 to 4"))
        assertEquals("no weeks", periodText(emptyList()))
    }
    private fun sw(week: Int, ty: Double, ly: Double, trans: Long, gp: Double, basket: Double, name: String = "A") = StoreWeek(
        fy = 27, week = week, storeId = "s", storeName = name, coFran = "Company", state = "NSW", retailSqm = 100.0, tySales = ty, lySales = ly, tyTrans = trans, lyTrans = trans,
        memberSales = ty / 2, stock = week.toDouble(), gpTy = gp, gpLy = gp, basket = basket,
    )
    @Test fun addsWeeksWeightingMarginBySalesAndItemsPerSaleBySalesMade() {
        val c = combineWeeks(listOf(sw(1, 100.0, 80.0, 10, 0.5, 2.0), sw(2, 300.0, 120.0, 30, 0.3, 4.0)))!!
        assertEquals(400.0, c.tySales, 0.0); assertEquals(200.0, c.lySales, 0.0)
        assertEquals(0.35, c.gpTy, 1e-9); assertEquals(3.5, c.basket, 1e-9)
        assertEquals(2.0, c.stock, 0.0) // the latest week's
        assertNull(combineWeeks(emptyList()))
    }
    @Test fun addsEachStoreAcrossWeeks() {
        val r = combineLeague(listOf(listOf(sw(1, 100.0, 0.0, 1, 0.0, 0.0, "A"), sw(1, 50.0, 0.0, 1, 0.0, 0.0, "B")), listOf(sw(2, 10.0, 0.0, 1, 0.0, 0.0, "A"))))
        assertEquals(110.0, r.first { it.storeName == "A" }.tySales, 0.0)
        assertEquals(2, r.size)
    }

    // ---------- periods and totals ----------
    private fun wk2(fy: Int, week: Int, end: String) = WeekDates(fy, week, end, end)
    private val tweeks = listOf(wk2(2026, 52, "2026-06-28"), wk2(2027, 1, "2026-07-05"), wk2(2027, 2, "2026-07-12"), wk2(2027, 3, "2026-07-19"), wk2(2027, 4, "2026-07-26"), wk2(2027, 5, "2026-08-02"))
    @Test fun onlyOffersPeriodsThatHaveWeeksAndAreWhatTheirNameSays() {
        val ks = availablePeriods(tweeks)
        listOf(PeriodKey.Week, PeriodKey.Last4, PeriodKey.Fytd, PeriodKey.Custom, PeriodKey.LastFy).forEach { assertTrue(it in ks) }
        assertFalse(PeriodKey.Last13 in ks) // only six weeks loaded
        assertFalse(PeriodKey.LastFy in availablePeriods(tweeks.filter { it.fy == 2027 })) // nothing loaded from last year
        assertEquals(listOf(PeriodKey.Week, PeriodKey.Month, PeriodKey.Fytd), availablePeriods(listOf(tweeks[0])))
        assertEquals(emptyList<PeriodKey>(), availablePeriods(emptyList()))
    }
    @Test fun findsTheWeeksStraightBeforeAPeriodOrNone() {
        assertEquals(listOf(1, 2), priorWeeks(tweeks, tweeks.subList(3, 5)).map { it.week })
        assertEquals(emptyList<WeekDates>(), priorWeeks(tweeks, tweeks.subList(1, 3))) // only one week before, two needed
        assertEquals(emptyList<WeekDates>(), priorWeeks(tweeks, emptyList()))
    }
    @Test fun addsDaysAcrossWeeks() {
        fun d(weekday: Int, ty: Double, ly: Double) = StoreDay(2027, 1, "s", weekday, ty, ly)
        assertEquals(listOf(DayTotal(1, 40.0, 10.0), DayTotal(2, 20.0, 5.0), DayTotal(3, 1.0, 1.0)), sumDays(listOf(listOf(d(1, 10.0, 5.0), d(2, 20.0, 5.0)), listOf(d(1, 30.0, 5.0), d(3, 1.0, 1.0)))))
    }
    @Test fun combinesTheChainOnlyWhenEveryWeekHasItMarginWeightedBySales() {
        fun c(ty: Double, gp: Double) = ChainWeek(40, ty, ty, ty / 40, gp, 2.0)
        val both = combineChain(listOf(c(400.0, 0.4), c(1200.0, 0.6)))!!
        assertEquals(40.0, both.avgStoreSales, 1e-9)
        assertEquals((400 * 0.4 + 1200 * 0.6) / 1600, both.avgGp, 1e-9)
        assertNull(combineChain(listOf(c(400.0, 0.4), null))); assertNull(combineChain(emptyList()))
    }
    @Test fun memberSharesAlwaysAddUpTo100() {
        fun w(m: Double, t: Double) = StoreWeek(fy = 0, week = 0, memberSales = m, tySales = t)
        assertEquals(34 to 66, memberPct(w(335.0, 1000.0))) // each rounded alone would give 34 and 67
        assertEquals(100 to 0, memberPct(w(2000.0, 1000.0))) // more member sales than sales is clamped, never negative
        assertEquals(0 to 0, memberPct(w(0.0, 0.0)))
    }
    @Test fun aChangeTooSmallToShowHasNoSign() { assertEquals("0.0%", pctText(-0.00001)); assertEquals("0.0%", pctText(0.00004)) }

    // ---------- retail months, 4-4-5 ----------
    private fun m(week: Int, fy: Int = 27) = retailMonth(Wk(fy, week))
    @Test fun puts4And4And5WeeksInEachQuarterAndStartsAgainEvery13Weeks() {
        fun idx(w: Int) = m(w) % 100
        assertEquals(listOf(0, 0, 1, 1, 2, 2), listOf(1, 4, 5, 8, 9, 13).map(::idx))
        assertEquals(listOf(3, 3, 4, 4, 5, 5), listOf(14, 17, 18, 21, 22, 26).map(::idx))
        assertEquals(listOf(9, 9, 10, 10, 11, 11), listOf(40, 43, 44, 47, 48, 52).map(::idx))
        val sizes = LinkedHashMap<Int, Int>(); for (w in 1..52) sizes[idx(w)] = (sizes[idx(w)] ?: 0) + 1
        assertEquals(listOf(4, 4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5), sizes.values.toList())
    }
    @Test fun week53JoinsTheLastMonth() { assertEquals(m(52), m(53)) }
    @Test fun lastMonthWrapsToTheEndOfTheYearBefore() {
        fun wd(fy: Int, week: Int) = WeekDates(fy, week, "2026-07-01", "2026-07-07")
        val all = listOf(wd(26, 49), wd(26, 52), wd(27, 1), wd(27, 3))
        assertEquals(listOf(2701, 2703), k(resolvePeriod(PeriodKey.Month, all)))
        assertEquals(listOf(2649, 2652), k(resolvePeriod(PeriodKey.LastMonth, all)))
    }

    // ---------- Charts.tsx niceMax ----------
    @Test fun niceMaxLandsOnRoundNumbers() {
        assertEquals(1.0, niceMax(0.0), 0.0); assertEquals(1000.0, niceMax(1000.0), 1e-9); assertEquals(4000.0, niceMax(2500.0), 1e-9)
        assertEquals(10000.0, niceMax(8500.0), 1e-9); assertEquals(60.0, niceMax(51.0), 1e-9)
    }

    // ---------- forecast.test.ts ----------
    private fun flat(n: Int, q: Double) = List(n) { q }
    @Test fun projectRateNeedsAtLeast4Weeks() { assertNull(projectRate(listOf(5.0, 5.0, 5.0), Method.Rate13)) }
    @Test fun rate13IsTheAverageOfTheLast13Weeks() {
        near(10.0, projectRate(flat(10, 100.0) + flat(13, 10.0), Method.Rate13))
        near(5.0, projectRate(listOf(2.0, 4.0, 6.0, 8.0), Method.Rate13)) // fewer than 13: all of them
    }
    @Test fun blendIs60PercentTheLast4WeeksAnd40PercentTheLast13() {
        val h = flat(9, 10.0) + flat(4, 20.0) // last 13: nine 10s and four 20s = 170 / 13
        near(0.6 * 20 + 0.4 * (170.0 / 13), projectRate(h, Method.Blend), 1e-10)
    }
    @Test fun treatsNegativeOrBadNumbersAsNothingSold() { near(3.0, projectRate(listOf(-5.0, 4.0, 4.0, 4.0), Method.Rate13)) }
    @Test fun aSteadyItemIsForecastExactly() {
        val b = backtest(listOf(flat(20, 6.0)), Method.Rate13)
        near(0.0, b.wape); near(0.0, b.bias); assertEquals(9, b.checks) // origins 8..16
    }
    @Test fun measuresErrorAndBiasAgainstWhatSold() {
        val b = backtest(listOf(flat(8, 10.0) + flat(4, 20.0)), Method.Rate13) // one check: predicts 4 x 10 = 40 against 4 x 20 = 80
        assertEquals(1, b.checks); near(0.5, b.wape, 1e-6); near(-0.5, b.bias, 1e-6)
    }
    @Test fun backtestHasNothingToSayWithTooLittleHistoryOrNothingSold() {
        assertEquals(0, backtest(listOf(flat(10, 5.0)), Method.Rate13).checks)
        assertNull(backtest(listOf(flat(20, 0.0)), Method.Rate13).wape)
    }
    @Test fun prefersTheBlendWhenSalesKeepSteppingUpAndThe13WeekAverageWhenShortBurstsWouldMisleadIt() {
        val rising = List(26) { i -> 10.0 + i * 2 }
        assertEquals(Method.Blend, pickMethod(listOf(rising)).method)
        val bursts = List(26) { i -> if (i in listOf(4, 5, 6, 7, 12, 13, 14, 15, 20, 21, 22, 23)) 30.0 else 10.0 } // four-week promotions on a steady 10
        val p = pickMethod(listOf(bursts))
        assertEquals(Method.Rate13, p.method); near(0.319, p.wape, 0.0005)
    }
    @Test fun fallsBackToThe13WeekAverageWhenThereIsNotEnoughHistory() { assertEquals(Method.Rate13, pickMethod(listOf(flat(6, 3.0))).method) }
    @Test fun outlookGives13WeeksOfUnitsHowLongStockLastsAndASuggestionInBoxesOfTheMoq() {
        val o = outlook(flat(13, 6.0), Method.Rate13, 15.0, 5.0, 4, 6.0)!!
        assertEquals(78L, o.next13); assertEquals(3, o.runsOutIn) // 20 / 6 = 3.3 weeks
        assertEquals(6.0, o.suggest, 0.0) // needs 24 - 20 = 4, rounded up to one box of 6
    }
    @Test fun anItemThatDoesNotSellHasNoRunOutWeekAndNothingToOrder() {
        val o = outlook(flat(13, 0.0), Method.Rate13, 5.0, 0.0, 4, 1.0)!!
        assertNull(o.runsOutIn); assertEquals(0.0, o.suggest, 0.0); assertEquals(0L, o.next13)
    }
    @Test fun outlookSaysNothingWithTooFewWeeks() { assertNull(outlook(listOf(1.0, 2.0), Method.Rate13, null, 0.0, 4, 1.0)) }
}
