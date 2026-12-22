package au.com.hsw.orders.domain

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

/** The web app's src/lib/labels.test.ts, case for case, then checks that the label sheets match what the web's jsPDF draws. */
class LabelsTest {
    private fun item(code: String, qty: Int, description: String = "Item $code", price: Double? = 109.0, discount: String = "", category: String = "", barcode: String? = null) =
        QueueItem(code, description, price, barcode, qty, discount, category)

    // ---------- opening the Labels screen ----------
    @Test fun startsAtPosition1AgainWhateverTheLastPrintLeft() =
        assertEquals(LabelSettings(template = "clearance", barcode = true), freshSheet(LabelSettings(template = "clearance", startAt = 7, startBy = mapOf("shelf" to 12), barcode = true)))

    // ---------- label sheets ----------
    @Test fun matchesTheTemplates() = assertEquals(listOf(33, 36, 9, 18), TEMPLATES.map { perSheet(it) })

    @Test fun saysHowManySpacesAreLeftOnAPartFilledSheet() {
        sheetState(6, 9).let { assertEquals(listOf(1, 6, 3, 0), listOf(it.sheets, it.onLast, it.spaceLeft, it.fullSheets)) }
        sheetState(9, 9).let { assertEquals(listOf(1, 9, 0, 1), listOf(it.sheets, it.onLast, it.spaceLeft, it.fullSheets)) }
        sheetState(10, 9).let { assertEquals(listOf(2, 1, 8, 1), listOf(it.sheets, it.onLast, it.spaceLeft, it.fullSheets)) }
        sheetState(0, 9).let { assertEquals(listOf(0, 0), listOf(it.sheets, it.spaceLeft)) }
    }

    @Test fun startingPartWayDownAUsedSheetTakesThoseSpaces() {
        sheetState(5, 9, 5).let { assertEquals(listOf(1, 9, 0), listOf(it.sheets, it.onLast, it.spaceLeft)) }
        sheetState(6, 9, 5).let { assertEquals(listOf(2, 1), listOf(it.sheets, it.onLast)) }
    }

    @Test fun printsWholeSheetsOnlyAndKeepsTheRest() {
        val (print, keep) = splitFull(listOf(item("A", 7), item("B", 5)), 9)
        assertEquals(9, print.size)
        assertEquals(3, keep.size)
        assertEquals(listOf("B" to 3), regroup(keep).map { it.code to it.qty })
        assertEquals(0, splitFull(listOf(item("A", 6)), 9).print.size)
    }

    @Test fun countsCopies() {
        assertEquals(5, labelCount(listOf(item("A", 2), item("B", 3))))
        assertEquals(2, expand(listOf(item("A", 2))).size)
    }

    // ---------- the shared print queue ----------
    private val a = QueueItem("A", "Item A", 109.0)

    @Test fun addsANewLineThenCountsUpTheSameItem() {
        val once = addToQueue(emptyList(), a, 1)
        assertEquals(listOf(a.copy(qty = 1, discount = "")), once)
        assertEquals(listOf(a.copy(qty = 2, discount = "")), addToQueue(once, a, 1))
        assertEquals(MAX_QTY, addToQueue(once, a, 500)[0].qty)
    }

    @Test fun keepsWhatAnotherDeviceAddedWhilePrinting() {
        val now = listOf(item("A", 3), item("B", 2), item("C", 1)) // one more A and a new C arrived after A x2 and B x2 were sent to print
        assertEquals(listOf("A" to 1, "C" to 1), takeFromQueue(now, listOf(Taken("A", 2), Taken("B", 2))).map { it.code to it.qty })
    }

    @Test fun removesALineWithNoLabelsWhenItIsTaken() = assertEquals(emptyList<QueueItem>(), takeFromQueue(listOf(item("A", 0)), listOf(Taken("A", 0))))

    // ---------- categories (the web's "Multi categories") ----------
    private fun qtys(q: List<QueueItem>) = q.map { Triple(it.code, it.category, it.qty) }

    @Test fun keepsTheSameItemInTwoCategoriesAsTwoLines() {
        val q = addToQueue(addToQueue(addToQueue(emptyList(), a, 1), a.copy(category = "clearance"), 2), a.copy(category = "clearance"), 1)
        assertEquals(listOf(Triple("A", "", 1), Triple("A", "clearance", 3)), qtys(q))
        assertEquals(listOf(Triple("A", "", 1)), qtys(inCategory(q, "")))
    }

    @Test fun takesFromOneCategoryAndLeavesTheOther() {
        val q = listOf(item("A", 2), item("A", 3, category = "shelf"))
        assertEquals(listOf(Triple("A", "", 2)), qtys(takeFromQueue(q, listOf(Taken("A", 3, "shelf")))))
        assertEquals(listOf(Triple("A", "shelf", 3)), qtys(takeFromQueue(q, listOf(Taken("A", 2)))))
    }

    @Test fun movesALineJoiningOneAlreadyThere() {
        assertEquals(listOf(Triple("A", "hook", 2)), qtys(moveInQueue(listOf(item("A", 2)), "A", "", "hook")))
        assertEquals(listOf(Triple("A", "hook", 5)), qtys(moveInQueue(listOf(item("A", 2), item("A", 3, category = "hook")), "A", "", "hook")))
    }

    @Test fun movesOnlyWhatFitsAndLeavesTheRest() {
        val q = listOf(item("A", 10), item("A", 95, category = "shelf"))
        assertEquals(listOf(Triple("A", "", 6), Triple("A", "shelf", 99)), qtys(moveInQueue(q, "A", "", "shelf")))
        val full = listOf(item("A", 10), item("A", 99, category = "shelf"))
        assertEquals(full, moveInQueue(full, "A", "", "shelf"))
    }

    @Test fun aMovedLineKeepsItsDiscountWhereTheOtherHasNone() {
        val q = listOf(item("A", 2, discount = "30"), item("A", 1, category = "clearance"))
        assertEquals(listOf(item("A", 3, category = "clearance", discount = "30")), moveInQueue(q, "A", "", "clearance"))
    }

    // ---------- price updates ----------
    private val priceQueue = listOf(item("A", 2, category = PRICE), item("B", 1, category = PRICE), item("A", 3))

    @Test fun priceUpdatesWaitInTheirOwnListApartFromTheStoresOwn() {
        assertEquals(listOf("A", "B"), inCategory(priceQueue, PRICE).map { it.code })
        assertEquals(listOf("A"), inCategory(priceQueue, "").map { it.code })
    }

    @Test fun addingAPriceUpdateToTheStoresLabelsJoinsALineAlreadyThere() {
        val moved = moveInQueue(priceQueue, "A", PRICE, "")
        assertEquals(listOf("B"), inCategory(moved, PRICE).map { it.code })
        assertEquals(listOf("A" to 5), inCategory(moved, "").map { it.code to it.qty })
        assertEquals(listOf("B" to 1), inCategory(moveInQueue(priceQueue, "B", PRICE, "hook"), "hook").map { it.code to it.qty })
    }

    // ---------- your own item ----------
    @Test fun acceptsAnItemNumberADescriptionAndAPrice() {
        assertEquals("", customProblem("OWN1", "Hand made basket", "24.95"))
        assertEquals("", customProblem(" own1 ", "Basket", "$5"))
    }

    @Test fun namesWhatIsMissingOrWrong() {
        assertEquals("Enter an item number.", customProblem("  ", "Basket", "5"))
        assertTrue(customProblem("X".repeat(61), "Basket", "5").contains("too long"))
        assertEquals("Enter a description.", customProblem("OWN1", " ", "5"))
        assertTrue(customProblem("OWN1", "D".repeat(251), "5").contains("too long"))
        for (bad in listOf("", "0", "-5", "abc", "1,50")) assertEquals(bad, "Enter a price above 0, like 24.95.", customProblem("OWN1", "Basket", bad))
    }

    @Test fun readsATypedPriceToTheCent() {
        assertEquals(24.95, priceOf("24.95")!!, 0.0)
        assertEquals(5.0, priceOf(" $5 ")!!, 0.0)
        assertEquals(20.0, priceOf("19.999")!!, 0.0)
        assertNull(priceOf("0.001"))
    }

    @Test fun anOwnItemStaysMarkedThroughTheQueueAndAPastPrint() {
        val own = QueueItem("OWN1", "Hand made basket", 24.95, custom = true)
        val q = addToQueue(emptyList(), own, 2)
        assertTrue(q[0].custom)
        assertTrue(moveInQueue(q, "OWN1", "", "hook")[0].custom)
        assertTrue(takeFromQueue(q, listOf(Taken("OWN1", 1)))[0].custom)
        assertTrue(regroup(expand(q))[0].custom)
        val lines = ListSerializer(QueueItem.serializer())
        assertTrue(Json.decodeFromString(lines, Json.encodeToString(lines, regroup(expand(q))))[0].custom)
    }

    @Test fun anOwnItemPrintsLikeAnyOtherLabel() {
        val q = listOf(QueueItem("OWN1", "Hand made basket", 24.95, qty = 1, custom = true))
        assertEquals("", problemOf(q[0], templateOf("shelf")))
        val pdf = String(buildLabelsPdf(expand(q), templateOf("shelf"), PrintOptions(1, barcode = false, teal = false)).bytes(), Charsets.ISO_8859_1)
        assertTrue(pdf.contains("OWN1"))
    }

    // ---------- label prices ----------
    @Test fun worksOutTheClearancePriceToTheCent() {
        assertEquals(65.4, nowPrice(109.0, 40.0), 0.0)
        assertEquals(16.96, nowPrice(19.95, 15.0), 0.0)
    }

    @Test fun readsTheDiscount() {
        assertEquals(40.0, discountOf("40")!!, 0.0)
        assertEquals(40.0, discountOf("40%")!!, 0.0)
        assertNull(discountOf(""))
        assertNull(discountOf("0"))
        assertNull(discountOf("150"))
        // As JavaScript's Number reads it.
        assertEquals(12.5, discountOf(" 12.5 % ")!!, 0.0)
        assertNull(discountOf("40d"))
        assertNull(discountOf("4 0"))
        assertEquals(16.0, discountOf("0x10")!!, 0.0)
    }

    @Test fun flagsItemsThatCannotBePrinted() {
        assertEquals("No price", problemOf(item("A", 1, price = null), templateOf("shelf")))
        assertEquals("Add a discount %", problemOf(item("A", 1), templateOf("clearance")))
        assertEquals("", problemOf(item("A", 1, discount = "30"), templateOf("clearance")))
        assertEquals("", problemOf(item("A", 1), templateOf("shelf")))
    }

    // ---------- label pdf ----------
    @Test fun drawsASheetOfEachType() {
        for (t in TEMPLATES) {
            val labels = expand(listOf(item("A", 3, discount = "40", barcode = "9310583095210")))
            assertEquals(t.name, 1, buildLabelsPdf(labels, t, PrintOptions(startAt = 2, barcode = true, teal = true)).pageCount)
        }
    }

    @Test fun addsAPageWhenTheLabelsOverflowTheSheet() =
        assertEquals(2, buildLabelsPdf(expand(listOf(item("A", 10, discount = "10"))), templateOf("clearance"), PrintOptions(1, barcode = false, teal = false)).pageCount)

    // ---------- a kept print can be printed again ----------
    @Test fun survivesBeingSavedAsJsonAndPrintsTheSameLabels() {
        val printed = expand(listOf(item("A", 4), item("B", 2)))
        val json = Json { ignoreUnknownKeys = true }
        val kept = json.decodeFromString(ListSerializer(QueueItem.serializer()), json.encodeToString(ListSerializer(QueueItem.serializer()), regroup(printed)))
        assertEquals(listOf("A" to 4, "B" to 2), kept.map { it.code to it.qty })
        assertEquals(printed.size, expand(kept).size)
        val again = buildLabelsPdf(expand(kept), templateOf("shelf"), PrintOptions(3, barcode = false, teal = false))
        val first = buildLabelsPdf(printed, templateOf("shelf"), PrintOptions(3, barcode = false, teal = false))
        assertEquals(first.pageCount, again.pageCount)
    }

    // ---------- label colours match the Excel templates ----------
    private fun pdfOf(id: String, teal: Boolean) =
        String(buildLabelsPdf(expand(listOf(item("A", 1, discount = "40"))), templateOf(id), PrintOptions(1, barcode = false, teal = teal)).bytes(), Charsets.ISO_8859_1)
    private val yellow = Regex("""1\. 0\.82 0\. rg""") // FFD100
    private val charcoal = Regex("""0\.1 g""") // 1A1A1A
    private val tealBand = Regex("""0\.09 0\.42 0\.45 rg""") // 176A72

    @Test fun aClearanceLabelHasTheYellowBackgroundAndThe1A1A1ABand() {
        assertTrue(yellow.containsMatchIn(pdfOf("clearance", false)))
        assertTrue(charcoal.containsMatchIn(pdfOf("clearance", false)))
    }

    @Test fun aClearanceStripHasTheYellowBackgroundAndThe1A1A1ABlock() {
        assertTrue(yellow.containsMatchIn(pdfOf("strip", false)))
        assertTrue(charcoal.containsMatchIn(pdfOf("strip", false)))
    }

    @Test fun aShelfLabelIsTeal176A72OnlyWhenTealIsChosen() {
        assertTrue(tealBand.containsMatchIn(pdfOf("shelf", true)))
        assertFalse(tealBand.containsMatchIn(pdfOf("shelf", false)))
    }

    // ---------- the same sheets as the web's jsPDF, operator for operator ----------
    // The golden files are the content streams jsPDF 4.2.1 wrote for these labels through the web's own buildLabelsPdf.
    private val sample = expand(listOf(
        item("101234", 2, "Stackable Clear Storage Box with Lid Large 32 Litre Extra Long Name That Wraps", 19.95, "15", barcode = "9310583095210"),
        item("A-2", 1, "Supercalifragilisticexpialidociousandmorewordsthatgoon short", 1234.5, "33.3"),
        item("C9", 1, "Hook · rail “brass” – café…", 7.0, "40%"),
    ))

    private fun golden(name: String) = String(javaClass.getResourceAsStream("/labels/$name.txt")!!.readBytes(), Charsets.ISO_8859_1)

    @Test fun eachSheetMatchesTheWebPdf() {
        for (t in TEMPLATES) for ((suffix, o) in listOf("plain" to PrintOptions(1, barcode = false, teal = false), "tb" to PrintOptions(5, barcode = true, teal = true))) {
            val pdf = buildLabelsPdf(sample, t, o)
            assertEquals("${t.id}-$suffix pages", 1, pdf.pageCount)
            assertEquals("${t.id}-$suffix", golden("${t.id}-$suffix.p1"), pdf.pages[0])
        }
    }

    @Test fun aSecondPageMatchesTheWebPdf() {
        val pdf = buildLabelsPdf(expand(listOf(item("A", 10, discount = "10"))), templateOf("clearance"), PrintOptions(1, barcode = false, teal = false))
        assertEquals(listOf(golden("clearance-2pages.p1"), golden("clearance-2pages.p2")), pdf.pages)
    }

    @Test fun theFileIsAWellFormedPdf() {
        val bytes = buildLabelsPdf(sample, templateOf("clearance"), PrintOptions(1, barcode = false, teal = false)).bytes()
        val text = String(bytes, Charsets.ISO_8859_1)
        assertTrue(text.startsWith("%PDF-1.3"))
        assertTrue(text.endsWith("%%EOF"))
        // Every object the cross-reference table lists starts where it says.
        val xrefAt = text.substringAfterLast("startxref\n").substringBefore('\n').toInt()
        val rows = text.substring(xrefAt).lines().drop(3).takeWhile { it.endsWith(" n ") }
        rows.forEachIndexed { i, row -> assertTrue(text.startsWith("${i + 1} 0 obj", row.take(10).toInt())) }
    }

    // ---------- screen text ----------
    @Test fun showsPricesAndTimesAsTheWebDoes() {
        assertEquals("$1234.50", dollars(1234.5))
        assertEquals("$16.95", dollars(16.955)) // toFixed works on the exact double, 16.95499…
        val sydney = ZoneId.of("Australia/Sydney")
        assertEquals("2 Dec 2026, 5:05 pm", printedWhen("2026-12-02T06:05:00Z", sydney))
        assertEquals("16 Sept 2026, 9:45 am", printedWhen("2026-09-15T23:45:00+00:00", sydney))
        assertEquals("1 Jan 2027, 12:00 am", printedWhen("2026-12-31T13:00:00Z", sydney))
    }

    // ---------- finding an item (src/lib/items.ts) ----------
    @Test fun findsAnItemByScanOrSearch() {
        val items = listOf(PriceItem("ANA0001", "TOWEL TO GO BALI", 59.95, "ACTIVE", "8595734100000"), PriceItem("B12", "Box small", 5.0, "ACTIVE", "0012345678905"))
        val ix = PriceIndex(items)
        assertEquals("ANA0001", findByScan("8595734100000", ix)?.code)
        assertEquals("ANA0001", findByScan("ana0001", ix)?.code)
        assertEquals("B12", findByScan("12345678905", ix)?.code) // UPC-A read without its leading zeros
        assertNull(findByScan("999", ix))
        assertEquals(listOf("ANA0001"), searchItems(items, "towel bali").map { it.code })
        assertEquals(emptyList<PriceItem>(), searchItems(items, "b"))
    }
}
