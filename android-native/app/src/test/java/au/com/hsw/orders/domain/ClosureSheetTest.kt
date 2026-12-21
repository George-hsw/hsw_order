package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** The web app's src/lib/closures/csv.test.ts, parse.test.ts and validate.test.ts, case for case, with its testXlsx.ts workbook maker. */
class ClosureSheetTest {
    // ---------- testXlsx.ts: a tiny .xlsx in memory ----------
    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    private fun colName(i0: Int): String { var s = ""; var i = i0 + 1; while (i > 0) { val m = (i - 1) % 26; s = ('A' + m) + s; i = (i - 1) / 26 }; return s }

    private fun makeXlsx(name: String, rows: List<List<Any?>>): ByteArray {
        val files = linkedMapOf(
            "[Content_Types].xml" to "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>",
            "xl/workbook.xml" to "<?xml version=\"1.0\"?><workbook xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"${esc(name)}\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
            "xl/_rels/workbook.xml.rels" to "<?xml version=\"1.0\"?><Relationships><Relationship Id=\"rId1\" Type=\"worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>",
        )
        val body = rows.mapIndexed { r, row ->
            val cells = row.mapIndexed { c, v ->
                if (v == null || v == "") "" else {
                    val ref = "${colName(c)}${r + 1}"
                    if (v is Number) "<c r=\"$ref\"><v>${jsNum(v.toDouble())}</v></c>" else "<c r=\"$ref\" t=\"inlineStr\"><is><t>${esc(v.toString())}</t></is></c>"
                }
            }.joinToString("")
            "<row r=\"${r + 1}\">$cells</row>"
        }.joinToString("")
        files["xl/worksheets/sheet1.xml"] = "<?xml version=\"1.0\"?><worksheet><sheetData>$body</sheetData></worksheet>"
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip -> files.forEach { (n, t) -> zip.putNextEntry(ZipEntry(n)); zip.write(t.toByteArray()); zip.closeEntry() } }
        return out.toByteArray()
    }

    private fun sheet(rows: List<List<Any?>>) = readWorkbook(makeXlsx("Stock", rows))[0].rows
    private fun read(rows: List<List<Any?>>) = parseClosure(sheet(rows))
    private fun r(vararg v: Any?): List<Any?> = v.toList()
    private fun cl(code: String, qty: Long, description: String = "") = ClosureLine(code, qty, description)

    // ---------- csv ----------
    @Test fun csvReadsPlainRowsWithLfAndCrlf() {
        assertEquals(listOf(r("a", "b"), r("1", "2")), parseCsv("a,b\n1,2\n"))
        assertEquals(listOf(r("a", "b"), r("1", "2")), parseCsv("a,b\r\n1,2\r\n"))
    }
    @Test fun csvReadsALastLineWithNoNewline() { assertEquals(listOf(r("a", "b"), r("1", "2")), parseCsv("a,b\n1,2")) }
    @Test fun csvHandlesQuotedCommasNewlinesAndDoubledQuotes() {
        assertEquals(listOf(r("a", "b"), r("x, y", "line1\nline2"), r("say \"hi\"", "z")), parseCsv("a,b\n\"x, y\",\"line1\nline2\"\n\"say \"\"hi\"\"\",z"))
    }
    @Test fun csvStripsABom() { assertEquals(r("Item No", "Qty"), parseCsv("﻿Item No,Qty\n1,2")[0]) }
    @Test fun csvUsesSemicolonsWhenTheFirstLineHasNoComma() { assertEquals(listOf(r("Item No", "Qty"), r("A1", "5")), parseCsv("Item No;Qty\nA1;5")) }
    @Test fun csvKeepsCommasWhenTheFirstLineHasOne() { assertEquals(listOf(r("a", "b"), r("x;y", "2")), parseCsv("a,b\n\"x;y\",2")) }
    @Test fun csvLeavesEmptyFieldsNullAndKeepsBlankLines() {
        assertEquals(listOf(r("a", "b", "c"), r("1", null, "3"), r(), r("4", "5")), parseCsv("a,b,c\n1,,3\n\n4,5,"))
    }
    @Test fun csvReturnsNoRowsForEmptyText() { assertEquals(emptyList<SheetRow>(), parseCsv("")); assertEquals(listOf(r("a"), r("1")), parseCsv("a\n1")) }
    @Test fun csvKeepsLeadingZeros() { assertEquals("00123", parseCsv("Code,Qty\n00123,4")[1][0]) }

    @Test fun decodesCleanUtf8WithoutAWarning() { assertEquals("Café" to false, decodeUtf8("Café".toByteArray())) }
    @Test fun flagsBytesThatAreNotUtf8() {
        val (text, suspect) = decodeUtf8(byteArrayOf(0x43, 0x61, 0x66, 0xe9.toByte()))
        assertTrue(suspect); assertTrue(text.contains('�'))
    }

    // ---------- parse ----------
    @Test fun colOfAnyIgnoresCaseAndSpacesAndReturnsTheFirstMatch() {
        assertEquals(1, colOfAny(r("x", "  ITEM   no. "), CODE_ALIASES))
        assertEquals(0, colOfAny(r("qty", "Quantity"), QTY_ALIASES))
        assertEquals(-1, colOfAny(r("x", "y"), CODE_ALIASES))
    }
    @Test fun matchesEveryAlias() {
        for (a in CODE_ALIASES) assertEquals(listOf(cl("A1", 2)), read(listOf(r(a, "Qty"), r("A1", 2))).lines)
        for (a in QTY_ALIASES) assertEquals(listOf(cl("A1", 2)), read(listOf(r("Code", a), r("A1", 2))).lines)
        for (a in DESC_ALIASES) assertEquals("Widget", read(listOf(r("Code", "Qty", a), r("A1", 2, "Widget"))).lines[0].description)
    }
    @Test fun readsCodeQuantityAndDescription() {
        val p = read(listOf(r("Item No.", "Description", "Qty"), r("A1", "Box", 3), r("A2", "Lid", 10)))
        assertEquals(listOf(cl("A1", 3, "Box"), cl("A2", 10, "Lid")), p.lines)
        assertEquals(0, p.headerRow); assertEquals(2, p.dataRows); assertEquals(emptyList<Check>(), p.checks)
    }
    @Test fun findsAHeaderThatIsNotOnRow1() {
        val p = read(listOf(r("Closing store stock"), r(), r("Printed 1 July"), r("Code", "Quantity"), r("A1", 4)))
        assertEquals(3, p.headerRow); assertEquals(listOf(cl("A1", 4)), p.lines)
    }
    @Test fun doesNotLookPastRow30ForTheHeader() {
        val rows = MutableList(30) { r("junk") }
        rows += r("Code", "Qty"); rows += r("A1", 1)
        assertEquals(-1, read(rows).headerRow)
    }
    @Test fun reportsNoHeaderWhenColumnsAreMissing() {
        val p = read(listOf(r("Code", "Colour"), r("A1", "red")))
        assertEquals(-1, p.headerRow); assertEquals(emptyList<ClosureLine>(), p.lines)
    }
    @Test fun keepsLeadingZerosInTextCodes() {
        val p = read(listOf(r("Code", "Qty"), r("00123", 2), r("00456", 1)))
        assertEquals(listOf("00123", "00456"), p.lines.map { it.code }); assertEquals(emptyList<Check>(), p.checks)
    }
    @Test fun turnsNumericCodesIntoTextAndWarnsWhenZerosMayBeLost() {
        val p = read(listOf(r("Code", "Qty"), r(123, 2), r("00456", 1)))
        assertEquals(listOf("123", "00456"), p.lines.map { it.code })
        assertEquals(1, p.checks.size); assertFalse(p.checks[0].ok); assertFalse(p.checks[0].blocking)
        assertEquals(emptyList<Check>(), read(listOf(r("Code", "Qty"), r(12345, 2), r(67890, 1))).checks)
        assertEquals(1, read(listOf(r("Code", "Qty"), r(12345, 2), r(678, 1))).checks.size)
    }
    @Test fun skipsBlankRowsAndATotalsRow() {
        val p = read(listOf(r("Code", "Qty"), r("A1", 2), r(), r("A2", 3), r("Total", 5), r(null, 5)))
        assertEquals(listOf("A1", "A2"), p.lines.map { it.code })
        assertEquals(listOf(Skipped(5, "Total", "totals row"), Skipped(6, "", "no item code")), p.skipped)
        assertEquals(2, p.dataRows)
    }
    @Test fun dropsZeroQuantitiesButRemembersThem() {
        val p = read(listOf(r("Code", "Qty"), r("A1", 0), r("A2", 2)))
        assertEquals(listOf("A2"), p.lines.map { it.code }); assertEquals(listOf(Skipped(2, "A1", "zero quantity")), p.skipped); assertEquals(2, p.dataRows)
    }
    @Test fun recordsBadQuantitiesWithTheirRow() {
        val p = read(listOf(r("Code", "Qty"), r("A1", ""), r("A2", "lots"), r("A3", -1), r("A4", 1.5), r("A5", "1,250"), r("A6", "7")))
        assertEquals(listOf(BadQty(2, "A1", "blank"), BadQty(3, "A2", "not a number"), BadQty(4, "A3", "negative"), BadQty(5, "A4", "not a whole number")), p.badQty)
        assertEquals(listOf("A5" to 1250L, "A6" to 7L), p.lines.map { it.code to it.qty })
    }
    @Test fun keepsRepeatedCodesSoValidateCanReportThem() { assertEquals(2, read(listOf(r("Code", "Qty"), r("A1", 1), r("A1", 2))).lines.size) }
    @Test fun readsTheSameFromACsv() {
        val p = parseClosure(parseCsv("﻿Item Code;Qty;Desc\r\n00123;4;\"Box, large\"\r\n;;\r\nTOTAL;4;\r\n"))
        assertEquals(listOf(cl("00123", 4, "Box, large")), p.lines)
        assertEquals(listOf(Skipped(4, "TOTAL", "totals row")), p.skipped)
    }

    // ---------- validate ----------
    private val head = r("Code", "Qty")
    private fun check(rows: List<List<Any?>>, knownCodes: Set<String>? = null, systemQty: Map<String, Double>? = null) = checkClosure(read(rows), knownCodes, systemQty)
    private fun failing(c: List<Check>) = c.filter { !it.ok }.map { it.label }

    @Test fun passesACleanSheet() { val c = check(listOf(head, r("A1", 2), r("A2", 5))); assertEquals(emptyList<String>(), failing(c)); assertFalse(blocked(c)) }
    @Test fun blocksWhenThereIsNoHeader() { val c = check(listOf(r("Colour", "Size"), r("red", 1))); assertEquals(listOf("Header row found"), failing(c)); assertTrue(blocked(c)) }
    @Test fun blocksWhenThereAreNoItemRows() { val c = check(listOf(head, r("Total", 0))); assertTrue("Sheet has items" in failing(c)); assertTrue(blocked(c)) }
    @Test fun blocksRepeatedItemCodesAndNamesThem() {
        val c = check(listOf(head, r("A1", 1), r("A1", 2), r("B2", 1), r("B2", 1)))
        assertTrue(blocked(c)); assertTrue(c.first { it.label == "No repeated item codes" }.detail.contains("A1, B2"))
    }
    @Test fun blocksUnusableQuantitiesListingTheFirstFewRows() {
        val c = check(listOf(head, r("A1", ""), r("A2", "x"), r("A3", -2), r("A4", 0.5), r("A5", 1)))
        assertTrue(blocked(c))
        val d = c.first { it.label.startsWith("Quantities") }.detail
        assertTrue(d.contains("4 rows")); assertTrue(d.contains("row 2 (A1, blank)")); assertTrue(d.contains("row 4 (A3, negative)"))
        assertTrue(d.contains("and 1 more")); assertFalse(d.contains("A4"))
    }
    @Test fun warnsAboutZeroQuantitiesWithoutBlocking() { val c = check(listOf(head, r("A1", 0), r("A2", 3))); assertEquals(listOf("Zero quantities left out"), failing(c)); assertFalse(blocked(c)) }
    @Test fun blocksMoreThan20000Lines() {
        val rows = mutableListOf(head)
        for (i in 0..MAX_SHEET_LINES) rows += r("C$i", 1)
        assertEquals(listOf("Not too many lines"), failing(check(rows))); assertTrue(blocked(check(rows)))
        assertFalse(blocked(check(rows.subList(0, MAX_SHEET_LINES + 1))))
    }
    @Test fun blocksUnknownCodesWhenASetIsSupplied() {
        val rows = listOf(head, r("A1", 1), r("Z9", 1), r("Y8", 1))
        val c = check(rows, knownCodes = setOf("A1"))
        assertTrue(blocked(c)); assertTrue(c.first { it.label == "Item codes are known" }.detail.contains("Z9, Y8"))
        assertFalse(blocked(check(rows)))
        assertFalse(blocked(check(rows, knownCodes = setOf("A1", "Z9", "Y8"))))
    }
    @Test fun onlyWarnsWhenTheSheetHasMoreThanTheSystem() {
        val c = check(listOf(head, r("A1", 5), r("A2", 1), r("A3", 9)), systemQty = mapOf("A1" to 3.0, "A2" to 1.0))
        assertEquals(listOf("Sheet quantities are within system stock"), failing(c))
        assertTrue(c.first { !it.ok }.detail.contains("A1 (sheet 5, system 3)")); assertFalse(blocked(c))
    }
    @Test fun includesTheLeadingZeroWarningFromParsing() {
        val c = check(listOf(head, r(123, 1), r("00456", 1)))
        assertEquals(listOf("Item codes may have lost leading zeros"), failing(c)); assertFalse(blocked(c))
    }
}
