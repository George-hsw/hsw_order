package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.ui.screens.PromoLoad
import au.com.hsw.orders.ui.screens.promoGroups
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** The web app's promo.test.ts, case for case, plus what the Promo tab hides. */
class PromoTest {
    private fun p(code: String, vendor: String?, until: String?, cost: Double = 5.0, status: String = "ACTIVE") =
        Product(ItemRow(code = code, description = "Desc $code", status = status), StockRow(itemCode = code, vendorNo = vendor, costPromoUntil = until, storeCost = cost))

    @Test fun aPromotionEndingTodayStillRunsOneThatEndedYesterdayDoesNot() {
        assertTrue(onPromo(p("A", "V1", "2026-12-16"), "2026-12-16"))
        assertFalse(onPromo(p("A", "V1", "2026-12-15"), "2026-12-16"))
        assertFalse(onPromo(p("A", "V1", null), "2026-12-16"))
        assertFalse(onPromo(p("A", "V1", "2026-12-20", 0.0), "2026-12-16"))
    }

    @Test fun groupsBySupplierMostItemsFirstThenByNameWithTheEarliestAndLatestEnd() {
        val g = groupPromos(listOf(p("B2", "ZED", "2026-12-30"), p("A1", "ZED", "2026-12-20"), p("C1", "ABC", "2026-12-25"), p("D1", "MID", "2026-12-25"), p("X", null, "2026-12-25")))
        assertEquals(listOf("ZED" to 2, "ABC" to 1, "MID" to 1), g.map { it.vendor to it.products.size })
        assertEquals(listOf("A1", "B2"), g[0].products.map { it.item.code })
        assertEquals("2026-12-20" to "2026-12-30", g[0].firstEnd to g[0].lastEnd)
    }

    @Test fun todayIsTheMelbourneDate() {
        assertEquals("2026-12-16", promoToday(Instant.parse("2026-12-15T14:30:00Z"))) // 1:30am in Melbourne
    }

    @Test fun daysReadLikeTheWeb() {
        assertEquals("24 Dec", promoDay("2026-12-24"))
        assertEquals("3 Jan", promoDay("2027-01-03"))
    }

    @Test fun leavesOutAStatusTheSupplierMayNotBeOrderedUnderAndABlockedItemExceptForTheAdmin() {
        val load = PromoLoad.Ready(listOf(p("OK", "V1", "2026-12-30"), p("OLD", "V1", "2026-12-30", status = "OBSOLETE"), p("BLK", "V1", "2026-12-30")), setOf("BLK"))
        assertEquals(listOf("OK"), promoGroups(load, "", false).flatMap { it.products }.map { it.item.code })
        assertEquals(listOf("BLK", "OK"), promoGroups(load, "", true).flatMap { it.products }.map { it.item.code })
    }

    @Test fun searchMatchesSupplierItemOrDescription() {
        val load = PromoLoad.Ready(listOf(p("AAA1", "V1", "2026-12-30"), p("BBB2", "ZED9", "2026-12-30")), emptySet())
        assertEquals(listOf("ZED9"), promoGroups(load, "zed", false).map { it.vendor })
        assertEquals(listOf("V1"), promoGroups(load, "aaa", false).map { it.vendor })
        assertEquals(listOf("V1", "ZED9"), promoGroups(load, "desc", false).map { it.vendor }.sorted())
    }

    @Test fun promoSitsInTheOrderArea() {
        assertEquals(AreaId.Order, areaOfView("promo"))
        assertEquals("Order stock, find past orders, and see what is on promo.", AREAS.first { it.id == AreaId.Order }.blurb)
    }
}
