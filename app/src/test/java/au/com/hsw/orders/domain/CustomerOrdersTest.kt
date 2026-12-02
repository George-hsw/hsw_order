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
