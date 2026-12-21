package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    @Test fun aReminderPushHasItsOwnGroupAndCarriesItsId() {
        val m = pushMessage(mapOf("title" to "Reminder: ring the Acme rep", "group" to "reminder", "ref" to " r7 "))!!
        assertEquals("Reminders", m.group)
        assertEquals("r7", m.ref)
        assertEquals("notices-reminders", pushChannelId(m.group))
        assertEquals("Stock", pushGroup("stock"))
        assertNull(pushGroup("reminders-old"))
        assertNull(pushMessage(mapOf("title" to "Hi", "group" to "Stock"))!!.ref)
    }

    @Test fun aPushIsShownOnlyToSomeoneSignedInAndAReminderThisPhoneNotifiesIsNotShownTwice() {
        val stock = mapOf("title" to "3 items to order", "group" to "Stock")
        val reminder = mapOf("title" to "Reminder: count the drawers", "group" to "reminder", "ref" to "r1")
        assertNull(pushToShow(stock, signedIn = false, localReminders = emptySet()))
        assertEquals("3 items to order", pushToShow(stock, signedIn = true, localReminders = setOf("r1"))?.title)
        assertNull(pushToShow(reminder, signedIn = true, localReminders = setOf("r1")))
        assertEquals("r1", pushToShow(reminder, signedIn = true, localReminders = setOf("r2"))?.ref)
        assertEquals("Reminders", pushToShow(reminder - "ref", signedIn = true, localReminders = setOf("r1"))?.group) // no id: cannot match, so shown
        assertNull(pushToShow(mapOf("title" to "Hi", "group" to "Marketing"), signedIn = true, localReminders = emptySet()))
    }

    @Test fun aMissingDatabaseFunctionIsRecognised() {
        assertTrue(missingRpc(404, "PGRST202"))
        assertTrue(missingRpc(null, "PGRST202"))
        assertTrue(missingRpc(404, null))
        assertFalse(missingRpc(401, "42501"))
        assertFalse(missingRpc(500, null))
    }
}
