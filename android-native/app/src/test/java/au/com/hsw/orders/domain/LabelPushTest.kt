package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The web app's labelPush.test.ts, case for case. */
class LabelPushTest {
    private fun codes(rows: List<SheetRow?>) = pushLinesFromRows(rows)?.map { it.code }

    @Test fun readsTheItemNumbersUnderTheHeading() {
        assertEquals(listOf("A1", "00123"), codes(listOf(listOf("Price changes"), listOf("Item No", "Description"), listOf("A1", "Box"), listOf("00123", "Tub"), listOf(null, ""), listOf("Total", ""))))
    }

    @Test fun ignoresAQuantityColumn() {
        assertEquals(listOf("A1", "B2"), codes(listOf(listOf("SKU", "Qty"), listOf("A1", 3), listOf("B2", 0))))
    }

    @Test fun keepsARepeatedItemOnce() {
        assertEquals(listOf("A1"), codes(listOf(listOf("Code", "Qty"), listOf("A1", 2), listOf("A1", 5))))
    }

    @Test fun isNullWhenNoItemNumberColumnIsFound() {
        assertNull(pushLinesFromRows(listOf(listOf("Name", "Price"), listOf("Box", 4))))
        assertNull(pushLinesFromRows(emptyList()))
    }

    @Test fun addsAnItemOnce() {
        val one = addPushLine(emptyList(), PushLine("A1"))
        assertEquals(listOf(PushLine("A1")), one)
        assertEquals(one, addPushLine(one, PushLine("A1")))
        assertEquals(listOf(PushLine("A1"), PushLine("B2")), addPushLine(one, PushLine("B2")))
    }
}
