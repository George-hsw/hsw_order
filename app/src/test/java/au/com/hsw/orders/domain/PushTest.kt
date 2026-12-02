package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PushTest {
    @Test fun readsAPushWithWhereItGoes() {
        val m = pushMessage(mapOf("title" to " 3 items to order ", "body" to "From Acme.", "group" to "Stock", "view" to "order", "storeId" to "s1", "vendor" to "V100", "show" to "low"))
        assertEquals(PushMessage("3 items to order", "From Acme.", "Stock", Target("order", "s1", "V100", "low")), m)
        assertEquals("notices-stock", pushChannelId(m!!.group))
    }

    @Test fun dropsAPushWithNoTitleOrAnUnknownGroup() {
        assertNull(pushMessage(mapOf("title" to " ", "group" to "Stock")))
        assertNull(pushMessage(mapOf("title" to "Hi", "group" to "Marketing")))
        assertNull(pushMessage(mapOf("title" to "Hi")))
    }

    @Test fun anUnknownViewOpensNothingAndOddFieldsAreDropped() {
        assertNull(pushMessage(mapOf("title" to "Hi", "group" to "Admin", "view" to "settings"))!!.go)
        assertEquals(Target("stores"), pushTarget(mapOf("view" to "stores", "storeId" to "", "show" to "all")::get))
    }

    @Test fun extrasRoundTrip() {
        val t = Target("order", "s1", "V100", "new")
        assertEquals(t, pushTarget(pushExtras(t)::get))
        assertEquals(mapOf("view" to "docs"), pushExtras(Target("docs")))
    }

    @Test fun aTapOnlyOpensWhatThePersonMayOpen() {
        val areas = setOf(AreaId.Order, AreaId.Quote)
        assertNull(allowedTarget(Target("stores"), areas, setOf("s1")))
        assertEquals(Target("order", "s1", "V1"), allowedTarget(Target("order", "s1", "V1"), areas, setOf("s1")))
        assertEquals(Target("order", null, "V1"), allowedTarget(Target("order", "s9", "V1"), areas, setOf("s1"))) // not their store
    }
}
