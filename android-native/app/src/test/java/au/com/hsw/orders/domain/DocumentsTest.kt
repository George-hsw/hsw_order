package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** The rules of the web's Documents list and PaymentDialog. */
class DocumentsTest {
    private fun doc(type: String = DocType.INVOICE, total: Long = 10000, status: String = "open", due: String? = "2026-12-01", pays: List<PaymentRow> = emptyList(), number: String = "INV-MOR-1001", customer: String = "Jo Smith", store: String? = "Mornington") =
        DocRow("id", "s1", type, null, number, customer, total, due, status, null, "2026-11-30T23:30:00Z", null, store, pays)
    private fun pay(c: Long, kind: String = "payment") = PaymentRow(c, kind, "2026-12-01")
    private val today = LocalDate.of(2026, 12, 2)

    @Test fun saysWhereEachDocumentIsUpTo() {
        assertEquals("Quote", statusLabel(doc(DocType.QUOTE)))
        assertEquals("Customer order", statusLabel(doc(DocType.ORDER)))
        assertEquals("Measurements", statusLabel(doc(DocType.MEASURE)))
        assertEquals("Open", statusLabel(doc()))
        assertEquals("Void", statusLabel(doc(status = "void", pays = listOf(pay(100)))))
        assertEquals("Deposit received", statusLabel(doc(DocType.QUOTE, pays = listOf(pay(100, "deposit")))))
        assertEquals("Part paid", statusLabel(doc(pays = listOf(pay(100, "deposit"), pay(100)))))
        assertEquals("Paid in full", statusLabel(doc(pays = listOf(pay(10000)))))
    }

    @Test fun anUnpaidInvoicePastItsDueDateIsOverdue() {
        docFacts(doc(), today).let { assertTrue(it.overdue); assertEquals("Overdue", it.chip); assertEquals(ChipTone.Bad, it.tone) }
        assertFalse(docFacts(doc(due = "2026-12-02"), today).overdue)
        assertFalse(docFacts(doc(pays = listOf(pay(10000))), today).overdue)
        docFacts(doc(DocType.QUOTE), today).let { assertFalse(it.hasMoney); assertEquals(ChipTone.Quote, it.tone) }
        docFacts(doc(DocType.QUOTE, status = "part_paid", pays = listOf(pay(500, "deposit"))), today).let { assertTrue(it.hasMoney); assertEquals(9500L, it.balance); assertEquals(ChipTone.Warn, it.tone) }
    }

    @Test fun searchesNumberCustomerAndStoreAndFiltersByTypeAndStore() {
        val docs = listOf(doc(), doc(DocType.QUOTE, number = "Q-FYS-1002", customer = "Pat Lee", store = "Fyshwick"))
        assertEquals(1, filterDocs(docs, " pat ", "", "").size)
        assertEquals(1, filterDocs(docs, "fyshwick", "", "").size)
        assertEquals(0, filterDocs(docs, "", DocType.ORDER, "").size)
        assertEquals(1, filterDocs(docs, "", "", "Mornington").size)
        assertEquals(listOf("Fyshwick", "Mornington"), storeNamesOf(docs))
    }

    @Test fun readsTheAmountTypedLikeTheWeb() {
        assertEquals(123450L, amountCents("$1,234.50"))
        assertEquals(0L, amountCents(""))
        assertNull(amountCents("abc"))
        assertTrue(validAmount(100, 100))
        assertFalse(validAmount(101, 100))
        assertFalse(validAmount(0, 100))
    }

    @Test fun anInvoiceCanBeMarkedOrderedOnceAndUndone() {
        val inv = doc(DocType.INVOICE)
        assertEquals(Fulfilment.Ordered to "Mark as ordered", nextOf(inv))
        val ordered = inv.copy(fulfilment = Fulfilment.Ordered)
        assertNull(nextOf(ordered))
        assertTrue(canUndoOrdered(ordered))
        assertNull(undoOrdered(DocType.INVOICE))
        assertEquals(Fulfilment.ToOrder, undoOrdered(DocType.ORDER))
        assertFalse(canUndoOrdered(inv))
        assertEquals(Fulfilment.Arrived to "Mark arrived", nextOf(doc(DocType.ORDER).copy(fulfilment = Fulfilment.Ordered)))
        assertNull(nextOf(doc(DocType.QUOTE)))
    }

    @Test fun onlyAnUnpaidOpenInvoiceCanBeArchived() {
        assertTrue(canArchive(doc(DocType.INVOICE)))
        assertFalse(canArchive(doc(DocType.INVOICE, pays = listOf(pay(100)))))
        assertFalse(canArchive(doc(DocType.INVOICE, status = "part_paid")))
        assertFalse(canArchive(doc(DocType.QUOTE)))
        assertFalse(canArchive(doc(DocType.INVOICE).copy(archivedAt = "2026-12-16T00:00:00Z")))
    }

    @Test fun archivedInvoicesLeaveTheListAndShowUnderArchived() {
        val live = doc(DocType.INVOICE, number = "A")
        val gone = doc(DocType.INVOICE, number = "B").copy(archivedAt = "2026-12-16T00:00:00Z")
        assertEquals(listOf("A"), filterDocs(listOf(live, gone), "", "", "").map { it.docNumber })
        assertEquals(listOf("A"), filterDocs(listOf(live, gone), "", DocType.INVOICE, "").map { it.docNumber })
        assertEquals(listOf("B"), filterDocs(listOf(live, gone), "", ARCHIVED, "").map { it.docNumber })
    }
}
