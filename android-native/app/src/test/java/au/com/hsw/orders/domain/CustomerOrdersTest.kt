package au.com.hsw.orders.domain

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The web app's customerOrders.test.ts, case for case. */
class CustomerOrdersTest {
    @Test fun readsCodesAndQuantitiesFromTheSavedForm() {
        val payload = Json.parseToJsonElement("""{"lines":[{"code":" ANA01093 ","qty":"2"},{"code":"","qty":"5","ownDescription":"Custom shelf"},{"code":"ANA01096","qty":""},{"code":"ANA01093","qty":"1"}]}""")
        assertEquals(listOf("ANA01093" to 3, "ANA01096" to 1), codeLines(payload))
    }

    @Test fun copesWithAFormThatHasNoLines() {
        assertEquals(emptyList<Pair<String, Int>>(), codeLines(Json.parseToJsonElement("{}")))
        assertEquals(emptyList<Pair<String, Int>>(), codeLines(JsonNull))
        assertEquals(emptyList<Pair<String, Int>>(), codeLines(null))
    }

    // ---------- finding customer orders by supplier ----------
    private val vendor = mapOf("A1" to "TANS001", "A2" to "MYHO001", "A3" to "TANS001", "A4" to null)
    private val orderPayload = Json.parseToJsonElement("""{"lines":[{"code":"A2","qty":"1"},{"code":"A1","qty":"2"},{"code":"A3","qty":""},{"code":"A4","qty":"1"},{"code":"ZZ","qty":"1"},{"code":"","ownDescription":"Custom shelf"}]}""")

    @Test fun listsEachSupplierOnceLeavingOutItemsWithNoSupplier() {
        assertEquals(listOf("MYHO001", "TANS001"), suppliersOf(orderPayload) { vendor[it] })
        assertEquals(emptyList<String>(), suppliersOf(Json.parseToJsonElement("{}")) { vendor[it] })
    }

    @Test fun matchesPartOfTheSupplierNumberInAnyCaseAndABlankSearchMatchesEverything() {
        assertEquals(true, fromSupplier(listOf("MYHO001", "TANS001"), "tans"))
        assertEquals(false, fromSupplier(listOf("MYHO001"), "TANS"))
        assertEquals(false, fromSupplier(null, "TANS"))
        assertEquals(true, fromSupplier(null, "  "))
    }

    private fun need(id: String, store: String, code: String, qty: Int) = CustomerOrderNeed(id, store, "CO-1-$id", "Cust $id", "", listOf(NeedLine(code, qty, "", "V")))

    @Test fun groupsByItemForOneStoreOnly() {
        val m = needsByItem(listOf(need("1", "s1", "A", 2), need("2", "s1", "A", 1), need("3", "s2", "A", 9)), "s1")
        assertEquals(listOf(2, 1), m["A"]?.map { it.qty })
        assertEquals(1, m.size)
    }

    @Test fun stepsGoToOrderOrderedArrivedCollectedAndStop() {
        assertEquals(Fulfilment.Ordered, NEXT_STEP[Fulfilment.ToOrder]?.first)
        assertEquals(Fulfilment.Collected, NEXT_STEP[Fulfilment.Arrived]?.first)
        assertNull(NEXT_STEP[Fulfilment.Collected])
    }
}
