package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Test

class HomeBarTest {
    private fun ids(isAdmin: Boolean, works: Boolean, isOps: Boolean, storeDevice: Boolean, manages: Boolean) =
        barAreas(visibleAreas(isAdmin, works, isOps, storeDevice, manages)).map { it.id }

    @Test fun aManagerGetsCustomerOrderOrderAndSales() =
        assertEquals(listOf(AreaId.Quote, AreaId.Order, AreaId.Sales), ids(isAdmin = false, works = true, isOps = false, storeDevice = false, manages = true))

    @Test fun storeStaffGetWhatTheyCanOpenAndNeverOrderOrSales() =
        assertEquals(listOf(AreaId.Quote, AreaId.StockTake, AreaId.Labels), ids(isAdmin = false, works = true, isOps = false, storeDevice = false, manages = false))

    @Test fun aStoreDeviceKeepsToItsFourAreas() =
        assertEquals(listOf(AreaId.Quote, AreaId.StockTake, AreaId.Labels), ids(isAdmin = false, works = true, isOps = false, storeDevice = true, manages = false))

    @Test fun operationsWithNoStoreGetTransfersOnly() =
        assertEquals(listOf(AreaId.Transfer), ids(isAdmin = false, works = false, isOps = true, storeDevice = false, manages = false))

    @Test fun theGreetingFollowsTheHourAndUsesTheFirstName() {
        assertEquals("Good morning, Sam", greeting(9, "Sam Lee"))
        assertEquals("Good afternoon, Sam", greeting(12, " Sam  Lee "))
        assertEquals("Good evening", greeting(18, ""))
    }
}
