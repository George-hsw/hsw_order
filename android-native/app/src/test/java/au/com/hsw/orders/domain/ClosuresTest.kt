package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ClosureLineRow
import au.com.hsw.orders.data.RequestLineRow
import au.com.hsw.orders.data.RequestRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import kotlin.math.abs

/** The web app's src/lib/closures/allocate.test.ts, status.test.ts and manual.test.ts, case for case. */
class ClosuresTest {
    private fun given(a: Alloc, store: String, code: String) = a[store]?.get(code) ?: 0
    private fun plain(r: Allocation) = r.alloc.entries.sortedBy { it.key }.map { (s, m) -> s to m.entries.sortedBy { it.key }.map { it.key to it.value } } to r.left.entries.sortedBy { it.key }.map { it.key to it.value }
    private fun need(store: String, code: String, shortfall: Int) = ShortNeed(store, code, shortfall.toDouble())
    private fun c(code: String, qty: Int) = ClosingLine(code, qty)
    private fun alloc(vararg stores: Pair<String, Map<String, Int>>): Alloc = linkedMapOf(*stores)

    /** The web test's seeded generator (mulberry32), so a failing run can be repeated. */
    private fun rng(seed: Int): () -> Double {
        var a = seed
        return {
            a += 0x6d2b79f5
            var t = a
            t = (t xor (t ushr 15)) * (t or 1)
            t = t xor (t + (t xor (t ushr 7)) * (t or 61))
            ((t xor (t ushr 14)).toLong() and 0xffffffffL) / 4294967296.0
        }
    }

    // ---------- allocate ----------
    @Test fun givesEachStoreItsFullShortfallWhenThereIsEnough() {
        val r = allocate(listOf(c("A", 20)), listOf(need("S1", "A", 5), need("S2", "A", 7)), listOf("S1", "S2"))
        assertEquals(5, given(r.alloc, "S1", "A")); assertEquals(7, given(r.alloc, "S2", "A")); assertEquals(8, r.left["A"])
    }

    @Test fun qtyEqualToTheTotalShortfallLeavesNothing() {
        assertEquals(0, allocate(listOf(c("A", 12)), listOf(need("S1", "A", 5), need("S2", "A", 7)), listOf("S1", "S2")).left["A"])
    }

    @Test fun sharesInProportion() {
        val r = allocate(listOf(c("A", 10)), listOf(need("S1", "A", 30), need("S2", "A", 20), need("S3", "A", 50)), listOf("S1", "S2", "S3"))
        assertEquals(listOf(3, 2, 5), listOf("S1", "S2", "S3").map { given(r.alloc, it, "A") }); assertEquals(0, r.left["A"])
    }

    @Test fun largestRemainderGetsTheSpareUnit() {
        val r = allocate(listOf(c("A", 5)), listOf(need("S1", "A", 3), need("S2", "A", 3), need("S3", "A", 6)), listOf("S1", "S2", "S3"))
        assertEquals(listOf(1, 1, 3), listOf("S1", "S2", "S3").map { given(r.alloc, it, "A") })
    }

    @Test fun tiesGoToTheLargerShortfallThenTheStoreId() {
        val a = allocate(listOf(c("A", 1)), listOf(need("S2", "A", 2), need("S1", "A", 2)), listOf("S1", "S2"))
        assertEquals(1, given(a.alloc, "S1", "A")); assertEquals(0, given(a.alloc, "S2", "A"))
        val b = allocate(listOf(c("A", 2)), listOf(need("S1", "A", 1), need("S2", "A", 2)), listOf("S1", "S2"))
        assertEquals(listOf(1, 1), listOf("S1", "S2").map { given(b.alloc, it, "A") })
        val cc = allocate(listOf(c("A", 3)), listOf(need("S1", "A", 2), need("S2", "A", 4), need("S3", "A", 6)), listOf("S1", "S2", "S3"))
        assertEquals(listOf(0, 1, 2), listOf("S1", "S2", "S3").map { given(cc.alloc, it, "A") })
    }

    @Test fun isDeterministic() {
        val closing = listOf(c("A", 7), c("B", 4))
        val rows = listOf(need("S1", "A", 2), need("S2", "A", 2), need("S3", "A", 2), need("S1", "B", 1), need("S3", "B", 5))
        val one = plain(allocate(closing, rows, listOf("S1", "S2", "S3")))
        assertEquals(one, plain(allocate(closing, rows, listOf("S1", "S2", "S3"))))
        assertEquals(one, plain(allocate(closing, rows, listOf("S3", "S1", "S2"))))
        assertEquals(one, plain(allocate(closing.reversed(), rows.reversed(), listOf("S2", "S3", "S1"))))
    }

    @Test fun aStoreWithNoNeedRowGetsNone() {
        val r = allocate(listOf(c("A", 10)), listOf(need("S1", "A", 4)), listOf("S1", "S2"))
        assertEquals(0, given(r.alloc, "S2", "A")); assertEquals(4, given(r.alloc, "S1", "A")); assertEquals(6, r.left["A"])
    }

    @Test fun storesNotTakingPartAreIgnored() {
        val r = allocate(listOf(c("A", 10)), listOf(need("S1", "A", 4), need("S9", "A", 100)), listOf("S1"))
        assertFalse(r.alloc.containsKey("S9")); assertEquals(6, r.left["A"])
    }

    @Test fun zeroShortfallEverywhereLeavesEverythingOver() {
        val r = allocate(listOf(c("A", 9)), listOf(need("S1", "A", 0), need("S2", "A", 0)), listOf("S1", "S2"))
        assertEquals(9, r.left["A"]); assertEquals(0, given(r.alloc, "S1", "A") + given(r.alloc, "S2", "A"))
    }

    @Test fun anItemNobodyNeedsIsLeftOver() { assertEquals(3, allocate(listOf(c("A", 3)), emptyList(), listOf("S1")).left["A"]) }

    @Test fun aSingleStoreTakesUpToItsShortfall() {
        assertEquals(3, allocate(listOf(c("A", 3)), listOf(need("S1", "A", 8)), listOf("S1")).alloc.getValue("S1")["A"])
        val r = allocate(listOf(c("A", 30)), listOf(need("S1", "A", 8)), listOf("S1"))
        assertEquals(8, r.alloc.getValue("S1")["A"]); assertEquals(22, r.left["A"])
    }

    @Test fun ignoresItemsWithNoQuantity() {
        val r = allocate(listOf(c("A", 0), c("B", -2)), listOf(need("S1", "A", 5), need("S1", "B", 5)), listOf("S1"))
        assertEquals(0, r.left.size); assertEquals(0, r.alloc.getValue("S1").size)
    }

    @Test fun randomisedInvariantsHoldOver300SeededInputs() {
        for (seed in 1..300) {
            val rand = rng(seed)
            fun int(lo: Int, hi: Int) = lo + Math.floor(rand() * (hi - lo + 1)).toInt()
            val stores = List(int(1, 8)) { "S${it + 1}" }
            val codes = List(int(1, 6)) { "C${it + 1}" }
            val closing = codes.map { c(it, int(-1, 60)) }
            val rows = mutableListOf<ShortNeed>()
            for (code in codes) for (store in stores) if (rand() < 0.7) rows += need(store, code, int(0, 40))
            val r = allocate(closing, rows, stores)
            val ctx = "seed $seed"
            assertEquals(ctx, plain(r), plain(allocate(closing, rows, stores.reversed())))
            assertEquals(ctx, emptyList<Problem>(), reconcile(r.alloc, closing))
            for ((code, qty) in closing) {
                if (qty <= 0) { assertFalse(ctx, r.left.containsKey(code)); continue }
                val sf = HashMap<String, Int>()
                for (n in rows) if (n.code == code) sf[n.store] = (sf[n.store] ?: 0) + n.shortfall.toInt()
                val total = sf.values.sum()
                var sum = 0
                for (store in stores) {
                    val q = given(r.alloc, store, code)
                    val s = sf[store] ?: 0
                    assertTrue(ctx, q in 0..s)
                    if (total > 0 && qty >= total) assertEquals(ctx, s, q)
                    if (total > 0 && qty < total) assertTrue(ctx, abs(q - qty.toDouble() * s / total) < 1)
                    sum += q
                }
                assertTrue(ctx, sum <= qty)
                assertEquals(ctx, qty, sum + (r.left[code] ?: 0))
                assertEquals(ctx, minOf(qty, total), sum)
            }
        }
    }

    // ---------- summary ----------
    @Test fun summaryCountsItemsUnitsValueAndPercent() {
        val closing = listOf(c("A", 10), c("B", 5))
        val r = allocate(closing, listOf(need("S1", "A", 4), need("S1", "B", 5)), listOf("S1"))
        assertEquals(ClosureSummary(2, 15, 9, 6, 58.0, 12.0, 70.0, 60.0), summary(r.alloc, closing, mapOf("A" to 2.0, "B" to 10.0)))
    }

    @Test fun anItemWithNoCostCountsAsNothingAndAnEmptySheetIs0() {
        val r = allocate(listOf(c("Z", 4)), listOf(need("S1", "Z", 4)), listOf("S1"))
        assertEquals(0.0, summary(r.alloc, listOf(c("Z", 4)), emptyMap()).valueAllocated, 0.0)
        assertEquals(0.0, summary(emptyMap(), emptyList(), mapOf("A" to 2.0)).pctAllocated, 0.0)
    }

    // ---------- views ----------
    private val vClosing = listOf(c("A", 10), c("B", 3))
    private val vRows = listOf(need("S1", "A", 4), need("S2", "A", 8), need("S1", "B", 2))
    private val vr = allocate(vClosing, vRows, listOf("S1", "S2"))

    @Test fun byStoreListsEachStoresLines() {
        val v = byStore(vr.alloc, vRows)
        assertEquals(listOf("S1", "S2"), v.map { it.store })
        assertEquals(listOf(StoreLine("A", 3, 4, 3, false), StoreLine("B", 2, 2, 2, false)), v[0].lines)
        assertEquals(5, v[0].units)
    }

    @Test fun byStoreFlagsAQuantityAboveTheShortfallAndKeepsTheSuggestion() {
        val edited = alloc("S1" to mapOf("A" to 6), "S2" to emptyMap())
        assertEquals(StoreLine("A", 6, 4, 3, true), byStore(edited, vRows, vr.alloc)[0].lines[0])
    }

    @Test fun byItemShowsClosingEachStoreAndWhatIsLeft() {
        val v = byItem(vr.alloc, vRows, vClosing)
        assertEquals(listOf("A", "B"), v.map { it.code })
        assertEquals(listOf(10, 10, 0), listOf(v[0].closing, v[0].allocated, v[0].left)); assertFalse(v[0].overAllocated); assertFalse(v[0].anyOver)
        assertEquals(listOf(3, 2, 1), listOf(v[1].closing, v[1].allocated, v[1].left))
    }

    @Test fun byItemFlagsAnOverAllocatedItemAndAStoreOverItsShortfall() {
        val a = byItem(alloc("S1" to mapOf("A" to 9), "S2" to mapOf("A" to 4)), vRows, vClosing)[0]
        assertTrue(a.overAllocated); assertTrue(a.anyOver); assertEquals(-3, a.left)
        assertTrue(a.stores.first { it.store == "S1" }.over)
    }

    // ---------- reconcile ----------
    @Test fun reconcileIsEmptyForAFairAllocation() { assertEquals(emptyList<Problem>(), reconcile(alloc("S1" to mapOf("A" to 5)), listOf(c("A", 5)))) }

    @Test fun reconcileReportsAnOverAllocatedItem() {
        val p = reconcile(alloc("S1" to mapOf("A" to 3), "S2" to mapOf("A" to 3)), listOf(c("A", 5)))
        assertEquals(1, p.size); assertEquals("over-allocated", p[0].kind); assertEquals("A", p[0].code)
    }

    @Test fun reconcileReportsNegativeQuantities() {
        // The web also tests 1.5; quantities here are whole numbers by type, so two negatives stand in for it.
        assertEquals(listOf("bad-qty", "bad-qty"), reconcile(alloc("S1" to mapOf("A" to -2), "S2" to mapOf("A" to -1)), listOf(c("A", 5))).map { it.kind })
    }

    @Test fun reconcileReportsAnItemNotOnTheSheet() {
        val p = reconcile(alloc("S1" to mapOf("Q" to 1)), listOf(c("A", 5)))[0]
        assertEquals("over-allocated", p.kind); assertEquals("Q", p.code)
    }

    // ---------- status ----------
    private fun req(id: String, status: String) = RequestRow(id, status = status)
    private fun line(requestId: String, code: String, requested: Int, accepted: Int? = null) = RequestLineRow(requestId, code, "", requested, accepted)

    @Test fun countsTheRequestsByWhatTheyAreUpTo() {
        assertEquals(Progress(1, 1, 1, 1, 1, 5, false), closureProgress(listOf("sent", "accepted", "declined", "received", "cancelled")))
    }

    @Test fun isAnsweredOnceNothingIsWaiting() {
        assertTrue(closureProgress(listOf("accepted", "cancelled")).allAnswered)
        assertFalse(closureProgress(emptyList()).allAnswered)
    }

    @Test fun answeringAndTakingBackOnlyWhileWaiting() {
        assertTrue(awaitingAnswer("sent")); assertFalse(awaitingAnswer("accepted"))
        assertTrue(canTakeBack("sent")); assertFalse(canTakeBack("received"))
    }

    private val sheet = listOf(ClosureLineRow(itemCode = "I1", qty = 20), ClosureLineRow(itemCode = "I2", qty = 10), ClosureLineRow(itemCode = "I3", qty = 5))

    @Test fun holdsWhatAWaitingRequestAskedAndWhatAnAnsweredOneTook() {
        assertEquals(8, heldBy("sent", line("a", "I1", 8)))
        assertEquals(5, heldBy("accepted", line("a", "I1", 8, 5)))
        assertEquals(8, heldBy("received", line("a", "I1", 8, 8)))
        assertEquals(0, heldBy("declined", line("a", "I1", 8, 0)))
        assertEquals(0, heldBy("cancelled", line("a", "I1", 8)))
    }

    @Test fun leavesOverWhatNoLiveRequestHolds() {
        val reqs = listOf(req("b", "received"), req("c", "declined"), req("d", "sent"), req("e", "cancelled"))
        val lines = listOf(line("b", "I1", 12, 9), line("c", "I1", 8, 0), line("c", "I2", 10, 0), line("d", "I3", 3), line("e", "I3", 2))
        val left = leftOverAfter(sheet, reqs, lines)
        assertEquals(11, left["I1"]); assertEquals(10, left["I2"]); assertEquals(2, left["I3"])
    }

    @Test fun neverGoesBelowZero() {
        assertEquals(0, leftOverAfter(listOf(ClosureLineRow(itemCode = "I1", qty = 4)), listOf(req("a", "sent")), listOf(line("a", "I1", 9)))["I1"])
        assertEquals(10, leftOverAfter(sheet, emptyList(), emptyList())["I2"])
    }

    @Test fun navTextWritesItemAndAcceptedQuantityInOrderWithoutZeros() {
        assertEquals("A1\t4\nB2\t3", transferNavText(listOf(line("a", "B2", 5, 3), line("a", "A1", 4, 4), line("a", "C3", 6, 0))))
    }

    @Test fun navTextUsesTheAskedQuantityAndKeepsLeadingZeros() {
        assertEquals("00123\t7", transferNavText(listOf(line("a", "00123", 7))))
        assertEquals("", transferNavText(emptyList()))
    }

    private val day = LocalDate.of(2026, 11, 17)
    private fun ln(code: String, requested: Int, accepted: Int? = null, description: String = "Box") = RequestLineRow("a", code, description, requested, accepted)

    @Test fun journalUsesTheStockTakeColumnsWithAPositiveQuantity() {
        assertEquals("17/11/2026\t\tA1\tBox\tEA\t4\t\n17/11/2026\t\tB2\tBox\tEA\t3\t", transferJournalText(listOf(ln("B2", 5, 3), ln("A1", 4)), day))
    }

    @Test fun journalLeavesOutZerosKeepsLeadingZerosAndCanAddTheHeader() {
        assertEquals("17/11/2026\t\t00123\tBox\tEA\t2\t", transferJournalText(listOf(ln("00123", 2), ln("C3", 6, 0)), day))
        assertEquals("Posting Date\tBarcode\tItem No.\tDescription\tUnit of Measure\tQuantity\tReason Code", transferJournalText(listOf(ln("A1", 1)), day, true).split("\n")[0])
        assertEquals("", transferJournalText(emptyList(), day))
    }

    @Test fun storeSeesToCopyThenCopiedThenDone() {
        assertEquals("To copy into NAV", storeStatus("sent", null).first)
        assertEquals("Copied, to mark done", storeStatus("accepted", "2026-11-17").first)
        assertEquals("Done", storeStatus("received", "2026-11-17").first)
    }

    // ---------- manual ----------
    private fun read(lines: List<HandLine>) = parseClosure(rowsFromLines(lines), FIRST_ROW)
    private fun l(code: String, qty: Int, description: String = "") = HandLine(code, description, qty)

    @Test fun handLinesReadLikeASheet() {
        val p = read(listOf(l("00123", 4, "Box"), l("A2", 7)))
        assertEquals(listOf(ClosureLine("00123", 4, "Box"), ClosureLine("A2", 7, "")), p.lines)
        assertEquals(0, p.headerRow)
    }

    @Test fun addingAnItemAlreadyOnTheListAddsToItsQuantity() {
        val lines = addHandLine(addHandLine(emptyList(), l("A1", 2)), l("B2", 1))
        assertEquals(listOf(l("A1", 5), l("B2", 1)), addHandLine(lines, l("A1", 3)))
        assertEquals(listOf(l("A1", 2), l("B2", 1)), lines)
    }

    @Test fun handLinesAreCheckedLikeASheet() {
        assertTrue(blocked(checkClosure(read(listOf(l("A1", 1), l("Z9", 2))), knownCodes = setOf("A1"))))
        assertFalse(blocked(checkClosure(read(listOf(l("A1", 1), l("B2", 2))), knownCodes = setOf("A1", "B2"))))
        assertTrue(blocked(checkClosure(read(emptyList()))))
    }
}
