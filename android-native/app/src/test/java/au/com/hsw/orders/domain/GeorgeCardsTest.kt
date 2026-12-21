package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemRow
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's draft.test.ts and chartFor.test.ts, case for case. */
class GeorgeCardsTest {
    // ---------- draft.test.ts ----------

    private fun line(code: String, qty: Int = 10, cost: Double? = 5.0) = DraftLine(code, code, "V1", "D", qty, cost, "", emptyList())
    private fun choice(code: String, keep: Boolean = true, qty: Int = 10) = Choice(line(code), keep, qty)
    private fun item(code: String, status: String = "ACTIVE", blocked: Boolean = false) = ItemRow(code, code, "V1", division = "D", status = status, blocked = blocked)
    private class Conflict : Exception("conflict")

    private data class Saved(val orderId: String, val code: String, val qty: Int, val base: Int, val cost: Double)
    private class Fake(val costs: Map<String, Double> = emptyMap(), val existing: List<ExistingLine> = emptyList(), val items: List<ItemRow>? = null, val fail: Map<String, Exception> = emptyMap()) : DraftDeps {
        val saved = mutableListOf<Saved>(); var opened: Pair<String, String>? = null; var costsAsked: Pair<String, List<String>>? = null
        override suspend fun openOrder(storeId: String, vendor: String): Pair<String, List<ExistingLine>> { opened = storeId to vendor; return "o1" to existing }
        override suspend fun saveLine(orderId: String, item: ItemRow, qty: Int, unitCost: Double, baseRevision: Int) { fail[item.code]?.let { throw it }; saved += Saved(orderId, item.code, qty, baseRevision, unitCost) }
        override suspend fun items(codes: List<String>) = (items ?: codes.map { ItemRow(it, it, "V1", division = "D", status = "ACTIVE") }).filter { it.code in codes }
        override suspend fun costs(storeId: String, codes: List<String>): Map<String, Double> { costsAsked = storeId to codes; return costs.filterKeys { it in codes } }
        override fun isConflict(e: Exception) = e is Conflict
    }

    @Test fun acceptsWholeNumbersFrom1To99999Only() {
        assertEquals(listOf(5, 7, 2, 0, 0, 0, 0, 0), listOf(wholeQty(5), wholeQty("7"), wholeQty(2.9), wholeQty(0), wholeQty(-3), wholeQty("x"), wholeQty(100000), wholeQty(null)))
    }
    @Test fun countsOnlyTickedLinesWithAQuantity() { assertEquals(listOf("A"), chosen(listOf(choice("A"), choice("B", keep = false), choice("C", qty = 0))).map { it.line.itemCode }) }

    @Test fun addsNewLinesAtRevision0OnlyForTheLinesChosen() = runTest {
        val d = Fake()
        val r = applyDraft("s1", "V1", listOf(choice("A", qty = 12), choice("B", keep = false)), d)
        assertEquals(listOf(Saved("o1", "A", 12, 0, 5.0)), d.saved); assertEquals(listOf("A"), r.added); assertEquals("s1" to "V1", d.opened)
    }
    @Test fun addsToALineAlreadyThereAndSendsItsRevision() = runTest {
        val d = Fake(existing = listOf(ExistingLine("A", 4, 3)))
        val r = applyDraft("s1", "V1", listOf(choice("A", qty = 6)), d)
        assertEquals(listOf(Saved("o1", "A", 10, 3, 5.0)), d.saved); assertEquals(listOf("A"), r.changed)
    }
    @Test fun leavesOutALineSomeoneElseChanged() = runTest {
        val d = Fake(fail = mapOf("A" to Conflict()))
        val r = applyDraft("s1", "V1", listOf(choice("A"), choice("B")), d)
        assertEquals(listOf("B"), d.saved.map { it.code }); assertEquals(listOf("A" to "someone else changed it just now"), r.skipped)
    }
    @Test fun leavesOutAnItemGoneFromTheCatalogueOrBlocked() = runTest {
        val r = applyDraft("s1", "V1", listOf(choice("A"), choice("B")), Fake(items = listOf(item("B", blocked = true))))
        assertEquals(listOf("A" to "not in the catalogue", "B" to "blocked"), r.skipped)
    }
    @Test fun leavesOutAnItemWhoseStatusCannotBeOrdered() = runTest {
        val d = Fake(items = listOf(item("A", "EX-APL"), item("B", "TOS")))
        val r = applyDraft("s1", "V1", listOf(choice("A"), choice("B")), d)
        assertEquals(listOf("B"), d.saved.map { it.code }); assertEquals(listOf("A" to "status EX-APL cannot be ordered"), r.skipped)
    }
    @Test fun refusesALineOverTheMostOneLineHolds() = runTest {
        val d = Fake(existing = listOf(ExistingLine("A", 99990, 1)))
        val r = applyDraft("s1", "V1", listOf(choice("A", qty = 20)), d)
        assertEquals(emptyList<Saved>(), d.saved); assertTrue(r.skipped[0].second.contains("too many"))
    }
    @Test fun doesNotOpenAnOrderWhenNothingIsChosen() = runTest {
        val d = Fake()
        assertEquals(DraftResult(emptyList(), emptyList(), emptyList()), applyDraft("s1", "V1", listOf(choice("A", keep = false)), d)); assertNull(d.opened)
    }
    @Test fun takesTheCostFromStoreStock() = runTest {
        val d = Fake(costs = mapOf("A" to 7.5))
        applyDraft("s1", "V1", listOf(Choice(line("A", cost = null), true, 10)), d)
        assertEquals(7.5, d.saved[0].cost, 0.0); assertEquals("s1" to listOf("A"), d.costsAsked)
    }
    @Test fun saysWhatHappenedInOneSentence() {
        assertEquals("3 lines added to your order.", draftSummary(DraftResult(listOf("A", "B"), listOf("C"), emptyList())))
        assertEquals("1 line added to your order, 1 left out (B: blocked).", draftSummary(DraftResult(listOf("A"), emptyList(), listOf("B" to "blocked"))))
    }

    // ---------- chartFor.test.ts ----------

    private fun rows(json: String) = Json.parseToJsonElement(json) as JsonArray
    private fun result(json: String) = ToolResult(0, null, rows(json), null, null, null, null)
    private fun chart(tool: String, json: String) = chartFor(tool, result(json))
    private val trend = """[{"fy":2026,"week":45,"ty_sales":33440,"ly_sales":31100},{"fy":2026,"week":44,"ty_sales":39900,"ly_sales":35000},{"fy":2026,"week":43,"ty_sales":38000,"ly_sales":0}]"""

    @Test fun salesTrendOldestFirstWithATableThatMatches() {
        val c = chart("sales_trend", trend) as ChartSpec.Columns
        assertEquals(listOf("W43", "W44", "W45"), c.cats); assertEquals(listOf("This year", "Last year"), c.series.map { it.name })
        assertEquals(listOf(38000.0, 39900.0, 33440.0), c.series[0].values); assertEquals(listOf(0.0, 35000.0, 31100.0), c.series[1].values)
        assertEquals(listOf("Week 45", "$33,440", "$31,100"), c.table.rows[2])
    }
    @Test fun salesTrendWithoutLastYearIsOneSeriesAndOneWeekIsNoChart() {
        assertEquals(1, (chart("sales_trend", trend.replace(Regex("\"ly_sales\":\\d+"), "\"ly_sales\":0")) as ChartSpec.Columns).series.size)
        assertNull(chart("sales_trend", """[{"fy":2026,"week":45,"ty_sales":33440,"ly_sales":31100}]""")); assertNull(chart("sales_trend", "[]"))
    }
    @Test fun compareWeeksLeavesOutWhatIsMissing() {
        val c = chart("compare_weeks", """[{"ty_sales":33440,"prev_sales":39900,"ly_sales":31100}]""") as ChartSpec.Columns
        assertEquals(listOf("Same week last year", "Week before", "This week"), c.cats); assertEquals(listOf(31100.0, 39900.0, 33440.0), c.series[0].values)
        assertNull(chart("compare_weeks", """[{"ty_sales":100}]"""))
    }
    @Test fun itemMoversToldApartByToneAndSign() {
        val c = chart("item_movers", """[{"item_code":"Z1","description":"Zed tub","sales_change":600},{"item_code":"Z2","description":"Zee crate","sales_change":-500}]""") as ChartSpec.Bars
        assertEquals(listOf(listOf("Z1", 600.0, "+$600", "ty"), listOf("Z2", 500.0, "−$500", "ly")), c.rows.map { listOf(it.label, it.value, it.text, it.tone) })
    }
    @Test fun outlookIsTheWeeksSoFarThen13Expected() {
        val item = chart("item_outlook", """[{"item_code":"ECH100","rate_per_week":7.2,"weekly":[6,6,6,6,6,6,6,6,6,10,10,10,10]}]""") as ChartSpec.Columns
        assertEquals(listOf(26, "now", "+1", listOf(7.2, 7.2, 7.2), false), listOf(item.cats.size, item.cats[12], item.cats[13], item.series[1].values.subList(13, 16), item.money))
        assertTrue((chart("sales_outlook", """[{"average_weekly_sales":11538.46,"weekly":[10000,10000,10000,15000]}]""") as ChartSpec.Columns).money)
        assertNull(chart("sales_outlook", """[{"average_weekly_sales":5,"weekly":[1,2]}]"""))
    }
    @Test fun quoteSummarySkipsEmptyStates() {
        val c = chart("quote_summary", """[{"doc_type":"Quote","status":"open","count":3},{"doc_type":"Tax Invoice","status":"overdue","count":0},{"doc_type":"Tax Invoice","status":"unpaid","count":2}]""") as ChartSpec.Bars
        assertEquals(listOf(listOf("Quote", "open", 3.0), listOf("Tax Invoice", "unpaid", 2.0)), c.rows.map { listOf(it.label, it.sub, it.value) })
    }
    @Test fun badNumbersNeverMakeANaN() {
        assertNull(chart("get_stock", """[{"item_code":"A"}]"""))
        assertEquals(listOf(10.0, 0.0), (chart("sales_trend", """[{"week":2,"ty_sales":"oops"},{"week":3,"ty_sales":10}]""") as ChartSpec.Columns).series[0].values)
    }
    @Test fun rankedBarsOnlyWithTwoOrMoreToCompare() {
        val stock = chart("get_stock", """[{"item_code":"A1","actual_stock":2},{"item_code":"B2","actual_stock":0},{"item_code":"C3","actual_stock":9}]""") as ChartSpec.Bars
        assertEquals(listOf(listOf("A1", 2.0, "2"), listOf("C3", 9.0, "9")), stock.rows.map { listOf(it.label, it.value, it.text) })
        assertNull(chart("get_stock", """[{"item_code":"A1","actual_stock":5}]"""))
        val items = chart("get_item_sales", """[{"item_code":"Z1","description":"Zed","qty":1234},{"item_code":"Z2","description":"Zee","qty":12}]""") as ChartSpec.Bars
        assertEquals(listOf("1,234", "12"), items.rows.map { it.text })
        val orders = chart("get_orders", """[{"nav_ref":"PO1","status":"open","units":40},{"nav_ref":"","created_at":"2026-11-20T01:00:00Z","status":"copied","units":5}]""") as ChartSpec.Bars
        assertEquals(listOf(listOf("PO1", "open", 40.0), listOf("2026-11-20", "copied", 5.0)), orders.rows.map { listOf(it.label, it.sub, it.value) })
        assertNull(chart("analytics_by_store", """[{"store":"Artarmon","events":90},{"store":"Bondi","events":"x"}]"""))
    }
    @Test fun avgSalesOldestFirstWhateverTheOrder() {
        val c = chart("avg_sales", """[{"fy":2026,"week":45,"ty_sales":3},{"fy":2026,"week":43,"ty_sales":1},{"fy":2026,"week":44,"ty_sales":2}]""") as ChartSpec.Columns
        assertEquals(listOf("W43", "W44", "W45"), c.cats); assertEquals(listOf(1.0, 2.0, 3.0), c.series[0].values)
    }
    @Test fun dollarsAreWholeWithSeparators() { assertEquals("$1,234,568", wholeDollars(1234567.6)); assertEquals("−$500", wholeDollars(-500.0)) }

    @Test fun reportCsvMakesFormulasPlainText() {
        val csv = reportCsv(rows("""[{"key":"=1+1","label":"Bins, tubs","net_sales":10,"share_pct":50,"qty":2}]"""), false)
        assertEquals("Code,Name,Sales,Share %,Units\r\n'=1+1,\"Bins, tubs\",10,50,2", csv)
    }

    // ---------- asking for the chart just shown in another shape (chartFor.test.ts) ----------

    @Test fun chartAskReadsRedrawRequests() {
        listOf("Line chart?", "line chart", "show that as a line", "Can you show it as a line graph please?", "make it a line chart", "can yoiu create a line cahrt?", "could you plot it as a line").forEach { assertEquals(it, "line", chartAsk(it)) }
        listOf("bar chart", "show it as bars", "column chart please", "switch to columns").forEach { assertEquals(it, "columns", chartAsk(it)) }
        listOf("line", "bars", "what were my sales last week", "how many lines are on the order", "show me the line items", "which bar stools sold best").forEach { assertNull(it, chartAsk(it)) }
    }

    @Test fun reshapeRedrawsWeeklyChartsAndNeverOffersALineItCannotDraw() {
        val weekly = ChartSpec.Columns("Weekly sales", null, listOf("W1", "W2"), listOf(ChartSeries("Sales", "ty", listOf(1.0, 2.0))), true, "Weekly sales", ChartTable(emptyList(), emptyList()))
        val (say, line) = reshape(weekly, "line")
        assertEquals("Here it is as a line.", say); assertEquals(weekly.copy(shape = "line"), line)
        assertEquals(weekly.copy(shape = "columns"), reshape(line, "columns").second)
        val ranked = ChartSpec.Bars("Sales", null, emptyList(), ChartTable(emptyList(), emptyList()))
        val (why, none) = reshape(ranked, "line")
        assertTrue(why.contains("can only be shown as bars")); assertNull(none)
        assertNull(reshape(null, "line").second)
    }

    @Test fun aQuestionAskingForALineGetsItsWeeklyChartAsALine() {
        val weekly = ChartSpec.Columns("Weekly sales", null, listOf("W1"), listOf(ChartSeries("Sales", "ty", listOf(1.0))), true, "Weekly sales", ChartTable(emptyList(), emptyList()))
        assertTrue(asksLine("can yoiu create a line cahrt? with sales over 1 month for items starting with HSW"))
        assertTrue(!asksLine("how many lines are on the order"))
        assertEquals(weekly.copy(shape = "line"), shaped(weekly, "a line chart of weekly sales"))
        assertEquals(weekly, shaped(weekly, "weekly sales"))
        val ranked = ChartSpec.Bars("Top", null, emptyList(), ChartTable(emptyList(), emptyList()))
        assertEquals(ranked, shaped(ranked, "a line chart of the top items"))
    }
}
