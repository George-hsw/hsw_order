package au.com.hsw.orders.domain

import au.com.hsw.orders.data.StoreRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's src/lib/sales/parse.test.ts, import.test.ts, validate.test.ts, reference.test.ts and folder.test.ts, case for case. */
class SalesParseTest {
    // ---------- parse.test.ts ----------
    @Test fun tellsTheReportsApartAndFindsTheYear() {
        assertEquals(ReportKind.Detailed, kindOf("Detailed Sales Report_FY2027_Week10_ValueOnly.xlsx"))
        assertEquals(ReportKind.Weekly, kindOf("Australian Weekly Sales_FY2027-Week 10.xlsx"))
        assertEquals(ReportKind.Daily, kindOf("Daily Sales_FY2027-Week10.xlsx"))
        assertNull(kindOf("notes.xlsx"))
        assertEquals(2027, fyOf("Daily Sales_FY2027-Week10.xlsx")); assertEquals(2027, fyOf("x_FY27.xlsx"))
    }
    @Test fun matchesStoreNamesLoosely() {
        assertEquals(storeKey("Mount Gravatt"), storeKey("Mt. Gravatt")); assertEquals(storeKey("Mt. Gravatt"), storeKey("Mt Gravatt"))
    }

    private val head = listOf("No.", "Order QTY", "Store PO Qty", "Item Description", "MOQ", "Item Vendor No.", "Business Rank", "Item Division Code", "Item Category", "Item Status Code",
        "Item Store Cost Ex GST", "Item RRP Ex GST", "Store Margin", "Inventory", "13W Qty Sold", "Inventory Cost", "COGS", "Net Sales", "QTY Sold", "Ranking", "COGS", "Net Sales", "QTY Sold",
        "Store Rank YTD", "Net Sales", "QTY Sold", "No Stores Stocking", "Potential Sales", "Potential Sales Growth", "Potential Ranking", "Potential Loss")
    private fun pitem(code: String, net: Double = 0.0, qty: Double = 0.0, rank: Double = 0.0, gnet: Double = 0.0, gqty: Double = 0.0, n: Double = 0.0, loss: Double = 0.0): List<Any?> {
        val r = MutableList<Any?>(31) { 0 }
        r[0] = code; r[3] = "$code thing"; r[4] = "6"; r[5] = "V1"; r[6] = 100; r[7] = "BATH"
        r[17] = net; r[18] = qty; r[19] = rank; r[24] = gnet; r[25] = gqty; r[26] = n; r[30] = loss
        return r
    }
    private fun detailedBook() = makeXlsx(listOf(
        TestSheet("ARTA", listOf(row("Artarmon", "Week10"), row(), row(), head, pitem("A1", net = 50.0, qty = 3.0, rank = 4.0, gqty = 60.0, n = 20.0), pitem("A2"), pitem("A3", loss = 12.0))),
        TestSheet("CAMB", listOf(row("Bundall", "Week10"), row(), row(), head, pitem("C1", qty = 1.0, net = 9.0, rank = 2.0))),
        TestSheet("GLEN", listOf(row("Glen", "Week10"), row(), row(), head, pitem("G1", qty = 1.0))),
        TestSheet("APL ITEMS", listOf(row("x")), hidden = true),
    ))

    @Test fun readsTheWeekFromTheFileAndKeepsOnlyItemsThatSoldRankedOrLostSales() {
        val r = parseDetailed(detailedBook(), "Detailed Sales Report_FY2027_Week10_ValueOnly.xlsx")
        assertEquals(Wk(2027, 10), r.week)
        val arta = r.sheets.first { it.tab == "ARTA" }
        assertEquals("Artarmon", arta.storeName)
        assertEquals(listOf("A1", "A3"), arta.items.map { it.itemCode })
        val a1 = arta.items[0]
        assertEquals(listOf(3.0, 50.0, 4.0, 60.0, 20.0, 6.0), listOf(a1.qty, a1.netSales, a1.storeRank.toDouble(), a1.groupQty, a1.storesStocking.toDouble(), a1.moq))
        assertEquals("V1", a1.vendorNo)
    }
    @Test fun warnsAboutUnknownSheetsAndAStoreNameThatDisagreesWithTheTab() {
        val r = parseDetailed(detailedBook(), "Detailed Sales Report_FY2027_Week10_ValueOnly.xlsx")
        assertEquals(listOf("ARTA", "CAMB"), r.sheets.map { it.tab })
        assertTrue(r.warnings.any { "GLEN" in it })
        assertTrue(r.warnings.any { "CAMB" in it && "Bundall" in it })
        assertEquals("Cambridge", r.sheets.first { it.tab == "CAMB" }.storeName)
    }
    @Test fun needsAYearInTheFileName() {
        val e = assertThrows(ReportError::class.java) { parseDetailed(detailedBook(), "detailed sales.xlsx") }
        assertTrue(e.message!!.contains("financial year"))
    }

    private val weeklyHead = listOf("Store", "RM", "Co/Fran", "State", "Data", "Retail SQM", "Centre Type", "Week No", "L4L Adjust", "TY Sales", "LY Sales", "No. of transactions", "No. of transactions LY",
        "Member Sales", "Member Trans", "Stock", "SYS", "GP Wk", "GP Wk LY", "Qty Sold", "Basket Size", "Comment")
    private fun weeklyRow(store: String, wk: Int, ty: Int, ly: Int) = row(store, "NSW", "Company", "NSW", "LS", 400, "Homemaker", wk, 0, ty, ly, 100, 90, 500, 40, 9000, 300, 0.45, 0.46, 200, 2.5)
    private val weeklyBook = makeXlsx(listOf(
        TestSheet("Summary-Wk", listOf(row("Current Week Report", "", "Week beg", 46264, "", "", "Week No.", 10))),
        TestSheet("Database", listOf(row(), row("x"), weeklyHead, weeklyRow("Artarmon", 9, 1000, 900), weeklyRow("Artarmon", 10, 1200, 1000), weeklyRow("Bondi", 10, 2000, 1500))),
    ))
    @Test fun readsEveryWeekAndStoreThisYearBesideLast() {
        val r = parseWeekly(weeklyBook, "Australian Weekly Sales_FY2027-Week 10.xlsx")
        assertEquals(3, r.rows.size)
        val x = r.rows[1]
        assertEquals(listOf<Any?>(2027, 10, "Artarmon", 1200.0, 1000.0, 100L, 500.0, 0.45, 2.5), listOf(x.fy, x.week, x.storeName, x.tySales, x.lySales, x.tyTrans, x.memberSales, x.gpTy, x.basket))
        assertEquals(Wk(2027, 10), r.current)
    }
    @Test fun worksOutEachWeeksMondayToSundayFromTheCurrentWeek() {
        val r = parseWeekly(weeklyBook, "Australian Weekly Sales_FY2027-Week 10.xlsx")
        assertEquals(listOf(WeekDates(2027, 9, "2026-08-24", "2026-08-30"), WeekDates(2027, 10, "2026-08-31", "2026-09-06")), r.weeks)
    }

    private val dailyBook = makeXlsx(listOf(
        TestSheet("Daily Sales Report_Value", listOf(
            row(null, "Daily Sales Report"),
            row(null, null, "2025-26", null, null, null, null, null, null, null, "2026-27"),
            row(null, null, "01/09/25", 45902, 45903, 45904, 45905, 45906, 45907, "2025-26 Week 10", "31/08/2026", 46266, 46267, 46268, 46269, 46270, 46271, "2026-27 Week 10"),
        )),
        TestSheet("FY27", listOf(row(), row(null, "Location", "Store Name", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Total"),
            row(null, 12064, "Artarmon", 1, 2, 3, 4, 5, 6, 7, 28), row(null, "4217F", "Bundall", 10, 10, 10, 10, 10, 10, 10, 70)), hidden = true),
        TestSheet("FY26", listOf(row(), row(), row(null, "Location", "Store Name", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Total"),
            row(null, 12064, "Artarmon", 7, 6, 5, 4, 3, 2, 1, 28)), hidden = true),
    ))
    @Test fun readsTheWeekItsDatesAndEachStoresDaysBesideLastYears() {
        val r = parseDaily(dailyBook, "Daily Sales_FY2027-Week10.xlsx")
        assertEquals(WeekDates(2027, 10, "2026-08-31", "2026-09-06"), r.dates)
        assertEquals(14, r.days.size)
        assertEquals(DailyRow("12064", "Artarmon", 1, 1.0, 7.0), r.days[0])
        val last = r.days[13]
        assertEquals(listOf<Any>("4217F", 7, 10.0, 0.0), listOf(last.location, last.weekday, last.ty, last.ly))
        assertTrue(r.warnings.any { "Bundall" in it })
    }
    @Test fun matchesLocationsToStoresAndReportsTheRest() {
        val r = parseDaily(dailyBook, "Daily Sales_FY2027-Week10.xlsx")
        val out = toStoreDays(r.week, r.days) { l, _ -> if (l == "12064") "id-1" else null }
        assertEquals(7, out.rows.size); assertEquals(listOf("Bundall"), out.unmatched)
    }

    // ---------- import.test.ts ----------
    private val ix = indexStores(listOf(StoreRow("1", "Artarmon", "12064"), StoreRow("2", "Mt. Gravatt", "14122"), StoreRow("3", "South Wharf", "13006C")))
    private val zeroTotals = SheetTotals(sheetWeek = 10)
    @Test fun findsAStoreByNameHoweverItIsWrittenThenByCode() {
        assertEquals("2", findStore(ix, "Mt Gravatt")?.id); assertEquals("3", findStore(ix, "Wharf South", "13006c")?.id); assertNull(findStore(ix, "Nowhere"))
    }
    @Test fun keepsClosedStoresAndTheEShopOutOfTheUnmatchedList() {
        val base = StoreWeek(fy = 2027, week = 10, storeId = null, coFran = "Company", tySales = 1.0, lySales = 1.0, tyTrans = 1, lyTrans = 1)
        val r = weeklyRows(WeeklyResult(emptyList(), listOf(base.copy(storeName = "Artarmon"), base.copy(storeName = "Glen Waverley"), base.copy(storeName = "Bondi", coFran = "Closed"), base.copy(storeName = "EShop", coFran = "eShop")),
            Wk(2027, 10), emptyList(), emptyList(), null), ix)
        assertEquals(listOf("1", null, null, null), r.rows.map { it.storeId })
        assertEquals(1, r.preview.matched); assertEquals(2, r.preview.total); assertEquals(listOf("Glen Waverley"), r.preview.unmatched)
    }
    @Test fun putsEachDetailedSheetsItemsOnItsStoreAndNamesTheStoresItCouldNotPlace() {
        val it1 = ParsedItem("A", qty = 1.0, netSales = 1.0, storeRank = 1, groupQty = 1.0, groupNet = 1.0, storesStocking = 1, businessRank = 1)
        val r = detailedRows(DetailedResult(Wk(2027, 10), listOf(DetailedSheet("ARTA", "Artarmon", "", listOf(it1, it1), zeroTotals), DetailedSheet("RHOD", "Rhodes", "", listOf(it1), zeroTotals)), emptyList(), emptyList()), ix)
        assertEquals(2, r.rows.size)
        assertEquals(listOf<Any>("1", 2027, 10), listOf(r.rows[0].storeId, r.rows[0].fy, r.rows[0].week))
        assertEquals(1, r.preview.matched); assertEquals(2, r.preview.total); assertEquals(listOf("Rhodes"), r.preview.unmatched)
    }
    @Test fun matchesDailyLocationsByNameOrCode() {
        val r = dailyRows(DailyResult(Wk(2027, 10), WeekDates(2027, 10), listOf(DailyRow("12064", "Artarmon", 1, 1.0, 1.0), DailyRow("3006C", "Unknown", 1, 1.0, 1.0), DailyRow("13006C", "", 2, 1.0, 1.0)), emptyList(), emptyList(), emptyList()), ix)
        assertEquals(listOf("1", "3"), r.rows.map { it.storeId })
    }

    // ---------- validate.test.ts ----------
    private val vhead = listOf("No.", "x", "x", "Item Description", "MOQ", "Item Vendor No.", "Business Rank", "Item Division Code", "x", "x", "x", "x", "x", "Inventory", "13W", "x", "COGS", "Net Sales", "QTY Sold", "Ranking",
        "COGS", "Net Sales", "QTY Sold", "Store Rank YTD", "Net Sales", "QTY Sold", "No Stores Stocking", "Potential Sales", "Potential Sales Growth", "Potential Ranking", "Potential Loss")
    private fun vitem(code: String, net: Double, qty: Double): List<Any?> { val r = MutableList<Any?>(31) { 0 }; r[0] = code; r[3] = code; r[17] = net; r[18] = qty; r[19] = if (qty != 0.0) 5 else 0; return r }
    private fun labels(): List<Any?> { val r = MutableList<Any?>(25) { null }; r[16] = "STORE WEEKLY"; r[20] = "STORE YTD"; r[24] = "GROUP WEEKLY"; return r }
    private fun good(c: List<Check>) = failures(c).filter { !it.label.startsWith("All store sheets") } // a one-sheet fixture is never all 23
    private fun top(net: Double, qty: Double): List<Any?> { val r = MutableList<Any?>(19) { null }; r[0] = "Artarmon"; r[1] = "Week10"; r[17] = net; r[18] = qty; return r }
    private fun detailed(headNet: Double, headQty: Double, rows: List<List<Any?>> = listOf(vitem("A1", 50.0, 3.0), vitem("A2", 25.5, 2.0), vitem("A3", 0.0, 0.0))) =
        parseDetailed(makeXlsx(listOf(TestSheet("ARTA", listOf(top(headNet, headQty), row(), labels(), vhead) + rows))), "Detailed Sales Report_FY2027_Week10.xlsx")

    @Test fun passesWhenTheRowsAddUpToTheSheetsOwnTotals() {
        val c = checkDetailed(detailed(75.5, 5.0))
        assertEquals(emptyList<Check>(), good(c)); assertFalse(blocked(good(c)))
    }
    @Test fun keepsARefundRowThatHasNoUnitsSoTheTotalsStillAddUp() {
        val d = detailed(70.5, 5.0, listOf(vitem("A1", 50.0, 3.0), vitem("A2", 25.5, 2.0), vitem("R1", -5.0, 0.0)))
        assertTrue("R1" in d.sheets[0].items.map { it.itemCode })
        assertEquals(emptyList<Check>(), good(checkDetailed(d)))
    }
    @Test fun blocksWhenNetSalesOrUnitsDisagreeWithTheHeader() {
        assertTrue(blocked(checkDetailed(detailed(80.0, 5.0)))); assertTrue(blocked(checkDetailed(detailed(75.5, 6.0))))
    }
    @Test fun blocksARepeatedItemCode() {
        val c = checkDetailed(detailed(125.5, 8.0, listOf(vitem("A1", 50.0, 3.0), vitem("A1", 50.0, 3.0), vitem("A2", 25.5, 2.0))))
        assertTrue(failures(c).any { "repeated" in it.label && it.blocking })
    }

    private val wh = listOf("Store", "RM", "Co/Fran", "State", "Data", "Retail SQM", "Centre Type", "Week No", "L4L Adjust", "TY Sales", "LY Sales", "No. of transactions", "No. of transactions LY", "Member Sales", "Member Trans", "Stock", "SYS", "GP Wk", "GP Wk LY", "Qty Sold", "Basket Size")
    private fun wrow(store: String, wk: Int, ty: Double, ly: Double) = row(store, "R", "Company", "NSW", "LS", 400, "C", wk, 0, ty, ly, 10, 10, 1, 1, 1, 1, 0.4, 0.4, 5, 2)
    private fun weekly(groupTy: Double, groupLy: Double) = parseWeekly(makeXlsx(listOf(
        TestSheet("Summary-Wk", listOf(row("Current Week Report", "", "Week beg", 46264, "", "", "Week No.", 2), row(), row(), row("Group Turnover", "", groupLy, groupTy))),
        TestSheet("Database", listOf(row(), row(), wh, wrow("Artarmon", 1, 90.0, 80.0), wrow("Artarmon", 2, 100.0, 90.0), wrow("Bondi", 2, 50.25, 40.0))),
    )), "Australian Weekly Sales_FY2027-Week 2.xlsx")

    private fun sheetWith(h: List<Any?>, lab: List<Any?> = labels()) =
        parseDetailed(makeXlsx(listOf(TestSheet("ARTA", listOf(top(75.5, 5.0), row(), lab, h, vitem("A1", 50.0, 3.0), vitem("A2", 25.5, 2.0))))), "Detailed Sales Report_FY2027_Week10.xlsx")
    @Test fun blocksADetailedFileWhoseColumnsWereRenamed() {
        val c = checkDetailed(sheetWith(vhead.map { if (it == "Potential Loss") "Lost Sales" else it }))
        assertTrue(failures(c).any { "expected columns" in it.label && "Potential Loss" in it.detail }); assertTrue(blocked(c))
    }
    @Test fun blocksADetailedFileWhoseBlocksHaveMoved() {
        val moved = MutableList<Any?>(19) { null }; moved[16] = "STORE WEEKLY"; moved[18] = "GROUP WEEKLY"
        assertTrue(failures(checkDetailed(sheetWith(vhead, moved))).any { "blocks in place" in it.label })
    }
    @Test fun namesTheStoreSheetsThatAreMissing() {
        assertTrue(failures(checkDetailed(detailed(75.5, 5.0))).first { it.label.startsWith("All store sheets") }.detail.contains("ASPL"))
    }
    @Test fun passesWhenTheWeeksStoresAddUpToTheReportsGroupTurnover() { assertEquals(emptyList<Check>(), failures(checkWeekly(weekly(150.25, 130.0)))) }
    @Test fun blocksWhenTheyDoNot() { assertTrue(blocked(checkWeekly(weekly(999.0, 130.0)))); assertTrue(blocked(checkWeekly(weekly(150.25, 1.0)))) }

    private val full = row(null, null, "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Full Week", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Full Week")
    private fun daily(total: Int, ty: List<Int> = listOf(1, 2, 3, 4, 5, 6, 7), ly: List<Int> = listOf(1, 1, 1, 1, 1, 1, 1)) = parseDaily(makeXlsx(listOf(
        TestSheet("Daily Sales Report_Value", listOf(row(), row(null, null, "2025-26"), row(null, null, "01/09/25", 45902, 45903, 45904, 45905, 45906, 45907, "2025-26 Week 2", "31/08/2026", 46266, 46267, 46268, 46269, 46270, 46271, "2026-27 Week 2"), full)),
        TestSheet("FY27", listOf(row(), row(null, "Location", "Store Name", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Total"), listOf<Any?>(null, 12064, "Artarmon") + ty + total)),
        TestSheet("FY26", listOf(row(), row(), row(null, "Location", "Store Name", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Total"), listOf<Any?>(null, 12064, "Artarmon") + ly + ly.sum())),
    )), "Daily Sales_FY2027-Week2.xlsx")

    @Test fun passesWhenSevenDaysEqualTheSheetsTotal() { assertEquals(emptyList<Check>(), failures(checkDaily(daily(28)))) }
    @Test fun blocksWhenSevenDaysDoNot() { assertTrue(blocked(checkDaily(daily(30)))) }
    @Test fun blocksWhenTheDailyWeekDisagreesWithTheWeeklyReport() {
        val w = weekly(150.25, 130.0) // Artarmon week 2: 100 this year, 90 last year
        assertTrue(blocked(crossCheck(w, daily(28))))
        assertTrue(blocked(crossCheck(w, daily(100, listOf(10, 10, 10, 10, 20, 20, 20), listOf(10, 10, 10, 10, 10, 15, 15))))) // last year adds to 80, the weekly report says 90
    }
    @Test fun passesWhenTheDaysEqualTheWeekThisYearAndLast() {
        val w = weekly(150.25, 130.0)
        assertEquals(emptyList<Check>(), failures(crossCheck(w, daily(100, listOf(10, 10, 10, 10, 20, 20, 20), listOf(10, 10, 10, 10, 20, 15, 15)))).filter { it.blocking })
    }

    private fun stockSheet(name: String, stock: Double) = DetailedResult(Wk(2027, 2), listOf(DetailedSheet("X", name, "Some other store", emptyList(), SheetTotals(headerStock = stock, sheetWeek = 2))), emptyList(), emptyList())
    @Test fun passesWhenTheSheetsStockEqualsTheWeeklyReportsForThatStoreWhateverA1Says() { assertEquals(emptyList<Check>(), failures(crossDetailed(weekly(150.25, 130.0), stockSheet("Artarmon", 1.0)))) }
    @Test fun blocksASheetWhoseStockBelongsToAnotherStore() {
        val c = crossDetailed(weekly(150.25, 130.0), stockSheet("Artarmon", 9999.0))
        assertTrue(blocked(c)); assertTrue(c[0].detail.contains("different store"))
    }
    @Test fun blocksASheetForAStoreTheWeeklyReportDoesNotHave() { assertTrue(blocked(crossDetailed(weekly(150.25, 130.0), stockSheet("Nowhere", 1.0)))) }

    // ---------- reference.test.ts ----------
    // A small Power BI "Export data" workbook, written the way Power BI writes it: x: prefix, inline strings, empty cells as <x:c />.
    private fun s(t: String) = "<x:c t=\"inlineStr\"><x:is><x:t>$t</x:t></x:is></x:c>"
    private fun n(v: Number?) = if (v == null) "<x:c />" else "<x:c><x:v>$v</x:v></x:c>"
    private fun xrow(cells: List<String>) = "<x:row>${cells.joinToString("")}</x:row>"
    private fun exportFile(filters: String = "FinancialWeekLabel_AU is FY2027 Week 9"): ByteArray {
        val h = xrow(listOf(s("Col_Name")) + listOf("Alpha", "Beta", "Total").flatMap { listOf(s(it), s(it), s(it)) })
        val sub = xrow(listOf(s("No.")) + List(3) { listOf(s("Store Sales LCY"), s("Store Sales Qty"), s("Store Rank")) }.flatten())
        val items = listOf(
            xrow(listOf(s("A1"), n(10), n(1), n(1), n(20), n(2), n(1), n(30), n(3), n(null))),
            xrow(listOf(s("A2"), n(5), n(1), n(2), n(null), n(null), n(null), n(5), n(1), n(null))),
            xrow(listOf(s("A3"), n(null), n(null), n(null), n(7), n(1), n(3), n(7), n(1), n(null))),
        )
        val total = xrow(listOf(s("Total"), n(15), n(2), n(null), n(27), n(3), n(null), n(42), n(5), n(null)))
        val last = xrow(listOf(s("Applied filters:\r\n$filters")))
        val sheet = "<?xml version=\"1.0\"?><x:worksheet xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><x:sheetData>${(listOf(h, sub) + items + listOf(total, last)).joinToString("")}</x:sheetData></x:worksheet>"
        val book = "<?xml version=\"1.0\"?><x:workbook xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><x:sheets><x:sheet name=\"Export\" sheetId=\"1\"/></x:sheets></x:workbook>"
        return zipOf(linkedMapOf("xl/workbook.xml" to book, "xl/worksheets/sheet1.xml" to sheet))
    }
    private fun ritem(code: String, net: Double, qty: Double) = ParsedItem(code, netSales = net, qty = qty)
    private fun rsheet(name: String, items: List<ParsedItem>, headerStock: Double = 100.0) = DetailedSheet(name.take(4).uppercase(), name, "", items, SheetTotals(headerStock = headerStock))
    private fun rdetailed(vararg sheets: DetailedSheet) = DetailedResult(Wk(2027, 9), sheets.toList(), emptyList(), emptyList())

    @Test fun anExportIsRecognisedByWhatIsInsideAndSaysItsYearAndWeek() {
        val r = parseReference(exportFile())
        assertNotNull(r); r!!
        assertEquals(listOf(2027, 9), listOf(r.fy, r.week))
        assertEquals(listOf("Alpha", "Beta"), r.stores.keys.toList()) // the Total columns are not a store
        assertEquals(3, r.items)
        assertEquals(RefItem(10.0, 1.0), r.stores.getValue("Alpha")["A1"])
        assertFalse(r.stores.getValue("Alpha").containsKey("A3")) // an item the store did not sell is not listed for it
    }
    @Test fun saysNoToAnyOtherWorkbookOrFile() {
        assertNull(parseReference("not a zip".toByteArray()))
        assertNull(parseReference(zipOf(linkedMapOf("xl/workbook.xml" to "<workbook><sheets><sheet name=\"Summary\"/></sheets></workbook>", "xl/worksheets/sheet1.xml" to "<worksheet/>"))))
    }
    @Test fun provesAStoreWhoseItemsAgreeAndNotesAnItemTheSheetLeavesOutWithoutBlocking() {
        val ref = parseReference(exportFile())!!
        val (checks, proven) = crossReference(ref, rdetailed(rsheet("Alpha", listOf(ritem("A1", 10.0, 1.0))), rsheet("Beta", listOf(ritem("A1", 20.0, 2.0), ritem("A3", 7.0, 1.0)))))
        assertTrue("alpha" in proven); assertTrue("beta" in proven)
        val left = failures(checks).first { it.label.startsWith("Alpha: items the sheet leaves out") }
        assertFalse(left.blocking); assertTrue(left.detail.contains("A2 (sales 5.00, units 1)"))
        assertFalse(blocked(checks))
    }
    @Test fun blocksAStoreWhoseFiguresDifferWithTheExactItems() {
        val ref = parseReference(exportFile())!!
        val (checks, proven) = crossReference(ref, rdetailed(rsheet("Alpha", listOf(ritem("A1", 1.0, 10.0), ritem("A2", 5.0, 1.0)))))
        assertFalse("alpha" in proven); assertTrue(blocked(checks))
        assertTrue(failures(checks)[0].detail.contains("A1: sheet sales 1.00 and units 10, export sales 10.00 and units 1"))
    }
    @Test fun doesNothingForAnotherWeek() {
        val ref = parseReference(exportFile())!!
        assertEquals(emptyList<Check>(), crossReference(ref, DetailedResult(Wk(2027, 10), listOf(rsheet("Alpha", listOf(ritem("A1", 1.0, 10.0)))), emptyList(), emptyList())).checks)
    }
    private fun partChecks(): List<Check> {
        val ref = parseReference(exportFile())!!
        return crossReference(ref, rdetailed(rsheet("Alpha", listOf(ritem("A1", 10.0, 1.0), ritem("A2", 5.0, 1.0))), rsheet("Beta", listOf(ritem("A1", 99.0, 9.0))))).checks
    }
    @Test fun listsTheStoresToLoadAndTheStoresToSkipWithTheReason() {
        val p = loadableStores(partChecks(), listOf("Alpha", "Beta"))!!
        assertEquals(listOf("Alpha"), p.load); assertEquals(listOf("Beta"), p.skip.map { it.name }); assertTrue(p.skip[0].why.contains("disagree"))
    }
    @Test fun isNotOfferedWhenSomethingThatIsNotAboutOneStoreBlocksTheFile() {
        assertNull(loadableStores(partChecks() + Check("Expected columns", false, "x", true), listOf("Alpha", "Beta")))
    }
    @Test fun isNotOfferedWhenEveryStoreFails() {
        val ref = parseReference(exportFile())!!
        assertNull(loadableStores(crossReference(ref, rdetailed(rsheet("Beta", listOf(ritem("A1", 99.0, 9.0))))).checks, listOf("Beta")))
    }
    private fun bareWeekly(fy: Int, week: Int, vararg rows: StoreWeek) = WeeklyResult(emptyList(), rows.toList(), Wk(fy, week), emptyList(), emptyList(), null)
    @Test fun aStockFigureThatDiffersBlocksOnItsOwnButIsOnlyNotedWhenTheExportProvesTheStore() {
        val w = bareWeekly(2027, 9, StoreWeek(fy = 2027, week = 9, storeName = "Alpha", coFran = "Company", tySales = 100.0, stock = 50.0))
        val d = rdetailed(rsheet("Alpha", listOf(ritem("A1", 10.0, 1.0)), 80.0))
        assertTrue(blocked(crossDetailed(w, d)))
        val c = crossDetailed(w, d, setOf("alpha"))
        assertFalse(blocked(c)); assertTrue(failures(c).first { "stock matches" in it.label }.detail.contains("proves the sheet is Alpha"))
    }

    // ---------- folder.test.ts ----------
    private data class F(override val name: String, override val lastModified: Long = 1) : Named
    @Test fun companyAndPlainNamesAreTheSameStoreAsAreMtAndMount() {
        assertEquals(storeKey("Artarmon"), storeKey("Artarmon (Company)")); assertEquals(storeKey("Mount Gravatt"), storeKey("Mt. Gravatt (Company)"))
        assertTrue(storeKey("Moore Park") != storeKey("Moore Park (Franchise) East"))
    }
    @Test fun aStoreWithSalesButNoItemSheetIsShownAndDoesNotStopTheStoresThatAreThere() {
        val w = bareWeekly(2027, 1, StoreWeek(fy = 2027, week = 1, storeName = "Cambridge (Company)", coFran = "Company", tySales = 100.0, stock = 5.0), StoreWeek(fy = 2027, week = 1, storeName = "Artarmon (Company)", coFran = "Company", tySales = 10.0, stock = 1.0))
        val d = DetailedResult(Wk(2027, 1), listOf(DetailedSheet("ARTA", "Artarmon", "", emptyList(), SheetTotals(headerStock = 1.0, sumNet = 5.0))), emptyList(), emptyList())
        val c = crossDetailed(w, d)
        val missing = failures(c).filter { "items missing" in it.label }
        assertEquals(1, missing.size); assertTrue(missing[0].detail.contains("Cambridge")); assertFalse(blocked(c))
    }
    private val plan = planFolder(listOf(
        F("Australian Weekly Sales_FY2027-Week 01.xlsx"), F("Australian Weekly Sales_FY2027-Week 01 (1).xlsx", 5), F("Australian Weekly Sales_FY2027-Week 04.xlsx"),
        F("Detailed Sales Report_FY2027_Week01_ValueOnly.xlsx"), F("Detailed Sales Report_FY2027_Week04_ValueOnly.xlsx"),
        F("~\$Detailed Sales Report_FY2027_Week02_ValueOnly.xlsx"), F("notes.xlsx"), F("Detailed Sales Report_ValueOnly.xlsx"), F("readme.txt"),
    ))
    @Test fun listsEachWeekOnceWithTheWeeksInsideTheNewestWeeklyReportThatHaveNoFileOfTheirOwn() {
        assertEquals(listOf(1 to false, 2 to true, 3 to true, 4 to false), plan.weeks.map { it.week to it.covered })
    }
    @Test fun importsOnlyTheNewestWeeklyReportOfTheYear() { assertEquals("Australian Weekly Sales_FY2027-Week 04.xlsx", plan.latestWeekly[2027]?.name) }
    @Test fun keepsTheNewerOfTwoCopiesAndSaysWhichOneItLeftOut() {
        val w1 = plan.weeks[0]
        assertEquals("Australian Weekly Sales_FY2027-Week 01 (1).xlsx", w1.files[ReportKind.Weekly]?.name)
        assertEquals(listOf("Australian Weekly Sales_FY2027-Week 01.xlsx"), w1.ignored)
    }
    @Test fun namesTheFilesItCannotPlaceAndSkipsOfficeTempFiles() { assertEquals(listOf("notes.xlsx", "Detailed Sales Report_ValueOnly.xlsx"), plan.unknown.map { it.name }) }
    @Test fun equalRowsAndTotalsToTheCentMatchOneCentOrOneRowOffDoesNot() {
        assertTrue(sameTotals(BulkTotals(3, 10.1, 2.0), BulkTotals(3, 10.1, 2.0)))
        assertTrue(sameTotals(BulkTotals(3, 0.1 + 0.2, 2.0), BulkTotals(3, 0.3, 2.0))) // floating point noise is not a difference
        assertFalse(sameTotals(BulkTotals(3, 10.1, 2.0), BulkTotals(3, 10.11, 2.0)))
        assertFalse(sameTotals(BulkTotals(3, 10.1, 2.0), BulkTotals(2, 10.1, 2.0)))
    }
    @Test fun theCsvHasOneLinePerReportWithBothSidesAndTheVerdict() {
        val state = listOf(WeekState(2027, 1, Step(Status.Loaded, file = "a, b.xlsx", source = BulkTotals(2, 1.5, 2.0), saved = BulkTotals(2, 1.5, 2.0), verified = true), Step(Status.None), Step(Status.Blocked, why = listOf("x"))))
        val lines = resultsCsv(state).split("\n")
        assertEquals(3, lines.size)
        assertTrue(lines[1].contains("\"a, b.xlsx\"")); assertTrue(lines[1].contains(",yes,")); assertTrue(lines[2].contains("blocked"))
    }
    @Test fun itemSalesCannotExceedTheStoresWholeWeek() {
        val w = bareWeekly(2027, 1, StoreWeek(fy = 2027, week = 1, storeName = "Robina", coFran = "Company", tySales = 100.0, stock = 5.0))
        fun sheet(net: Double) = DetailedResult(Wk(2027, 1), listOf(DetailedSheet("ROBI", "Robina", "", emptyList(), SheetTotals(headerStock = 5.0, sumNet = net))), emptyList(), emptyList())
        assertFalse(blocked(crossDetailed(w, sheet(80.0))))
        val c = crossDetailed(w, sheet(487.0))
        assertTrue(blocked(c)); assertTrue(failures(c)[0].detail.contains("another week or another store"))
    }
    @Test fun aNegativeTotalInTheCsvCannotRunAsAFormula() {
        val state = listOf(WeekState(2027, 1, Step(Status.Ok, file = "=x.xlsx", source = BulkTotals(1, -5.0, 1.0)), Step(Status.None), Step(Status.None)))
        val line = resultsCsv(state).split("\n")[1]
        assertTrue(line.contains(",'=x.xlsx,")); assertTrue(line.contains(",'-5.00,"))
    }
}
