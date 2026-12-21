package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

/** The web app's offers.test.ts, case for case, and the store cost display (Order). */
class OffersTest {
    private fun o(no: String = "X", price: Double = 10.0, priority: Int = 100, starts: String? = null, ends: String? = null, member: Boolean = false) =
        ItemOffer(no, "Offer", price, priority, starts, ends, member)

    @Test fun usesTheRrpWhenTheItemIsInNoOffer() {
        assertEquals(22.95, priceOn(22.95, null, "2026-12-08")!!, 0.0)
        assertEquals(22.95, priceOn(22.95, emptyList(), "2026-12-08")!!, 0.0)
    }

    @Test fun usesTheOfferPriceOnlyBetweenItsDatesBothDaysIncluded() {
        val offers = listOf(o(price = 16.95, starts = "2026-11-24", ends = "2026-12-01"))
        assertEquals(22.95, priceOn(22.95, offers, "2026-11-23")!!, 0.0)
        assertEquals(16.95, priceOn(22.95, offers, "2026-11-24")!!, 0.0)
        assertEquals(16.95, priceOn(22.95, offers, "2026-12-01")!!, 0.0)
        assertEquals(22.95, priceOn(22.95, offers, "2026-12-02")!!, 0.0)
    }

    @Test fun neverUsesAMemberOfferAsThePriceButFindsItWhenAsked() {
        val offers = listOf(o(no = "MAS2425", price = 6.35, member = true))
        assertEquals(7.95, priceOn(7.95, offers, "2026-12-08")!!, 0.0)
        assertEquals("MAS2425", offerOn(offers, "2026-12-08", member = true)?.no)
    }

    @Test fun theLowestPriorityNumberWinsThenTheLowerPrice() {
        assertEquals("B", offerOn(listOf(o(no = "A", priority = 1310, price = 5.0), o(no = "B", priority = 640, price = 9.0)), "2026-12-08")?.no)
        assertEquals("B", offerOn(listOf(o(no = "A", price = 9.0), o(no = "B", price = 5.0)), "2026-12-08")?.no)
    }

    @Test fun formatsDays() {
        assertEquals("2026-01-05", dayOf(LocalDate.of(2026, 1, 5)))
        assertEquals("until 24 Dec", untilText(o(ends = "2026-12-24")))
        assertEquals("", untilText(o()))
    }

    @Test fun groupsOfferLinesByItem() {
        val m = groupOffers(listOf(
            OfferLineRow("TAN009", 48.95, OfferHead("PANTRY26", "Pantry sale", 100, "2026-12-01", "2026-12-20")),
            OfferLineRow("TAN009", 45.0, OfferHead("MAS2425", "Members", 50, member = true)),
        ))
        assertEquals(2, m["TAN009"]!!.size)
        assertEquals(48.95, priceOn(54.95, m["TAN009"], "2026-12-08")!!, 0.0)
    }

    // ---------- store cost on Order (the web's Cost column) ----------
    @Test fun costIsTheUnitCostExceptUnderOnOrderWhereItIsTheLineCost() {
        assertEquals(62.9, costShown(62.9, null, onOrderView = false)!!, 0.0)
        assertEquals(62.9, costShown(62.9, 3, onOrderView = false)!!, 0.0)
        assertEquals(188.7, costShown(62.9, 3, onOrderView = true)!!, 0.001)
        assertEquals(null, costShown(0.0, 3, onOrderView = true)) // no cost
    }

    @Test fun aPromoCostSaysWhenItEndsAndTheNormalCost() {
        assertEquals("Promo cost until 18 Dec. Normal cost $72.28 each, ex GST.", promoCostTip("2026-12-18", 72.28))
        assertEquals("Promo cost until 18 Dec.", promoCostTip("2026-12-18", null))
    }
}
