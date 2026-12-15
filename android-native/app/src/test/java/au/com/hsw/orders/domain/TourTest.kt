package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web has no tests for its tour; these check the port keeps the web's steps for each kind of person, and the bell's step. */
class TourTest {
    @Test fun staffSeeTheCommonStepsOnly() {
        val s = tourSteps(isAdmin = false, manager = false)
        assertEquals(18, s.size)
        assertEquals("Welcome to HSW", s.first().title)
        assertEquals("You are ready", s.last().title)
        assertFalse(s.any { it.title == "Payments and reports" || it.tab == "analytics" || it.tab == "stores" })
    }

    @Test fun aManagerAlsoSeesPaymentsAndReports() {
        val s = tourSteps(isAdmin = false, manager = true)
        assertEquals(19, s.size)
        assertTrue(s.any { it.title == "Payments and reports" && it.tab == "new" })
    }

    @Test fun theAdminAlsoSeesUploadsAnalyticsAndStores() {
        val s = tourSteps(isAdmin = true, manager = true)
        assertEquals(22, s.size)
        assertEquals(listOf("Load the weekly reports", "Analytics", "Stores and users", "You are ready"), s.takeLast(4).map { it.title })
    }

    @Test fun theBellHasItsOwnStepAndEveryTabIsOneThisAppOpens() {
        val s = tourSteps(isAdmin = true, manager = true)
        assertEquals("bell", s.first { it.title == "The bell" }.target)
        val views = setOf("new", "order", "orders", "tansel", "price", "labels", "count", "transfers", "closures", "sales", "analytics", "stores")
        assertTrue(s.mapNotNull { it.tab }.all { it in views })
        assertEquals("hsw-orders-tour-v1:a@hsw.com.au", tourKey("a@hsw.com.au"))
    }

    @Test fun storeStaffSeeNoOrderSalesOrTransferSteps() {
        val s = tourSteps(isAdmin = false, manager = false, orders = false)
        assertFalse(s.any { it.tab == "order" || it.tab == "orders" || it.tab == "sales" || it.tab == "transfers" || it.title == "Copy into LS" })
        assertTrue(s.any { it.tab == "count" })
        assertEquals("You are ready", s.last().title)
    }

    @Test fun operationsAndGeorgeHaveTheirOwnSteps() {
        val s = tourSteps(isAdmin = false, manager = true, ops = true, george = true)
        assertEquals("closures", s.first { it.title == "Send to stores" }.tab)
        assertEquals("george", s.first { it.title == "Ask George" }.target)
        assertFalse(tourSteps(isAdmin = false, manager = true).any { it.title == "Send to stores" || it.title == "Ask George" })
    }
}
