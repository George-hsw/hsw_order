package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's orderview.test.ts, vendorRules.test.ts and mov.test.ts, case for case. */
class OrderViewTest {
    // ---------- gross profit ----------
    @Test fun gpIsWorkedOnThePriceBeforeGst() {
        assertEquals(50.0, gpPercent(110.0, 50.0)!!, 0.0)
        assertEquals(39.9, gpPercent(54.95, 30.0)!!, 0.0)
    }

    @Test fun gpIsNullWhenMissingAndCanBeNegative() {
        assertNull(gpPercent(null, 10.0))
        assertNull(gpPercent(0.0, 10.0))
        assertNull(gpPercent(110.0, 0.0))
        assertEquals(-20.0, gpPercent(110.0, 120.0)!!, 0.0)
    }

    // ---------- sales windows ----------
    @Test fun addsTheLastNWeeks() {
        assertEquals(9.0, soldOver(listOf(1.0, 2.0, 3.0, 4.0, 5.0), 2), 0.0)
        assertEquals(3.0, soldOver(listOf(1.0, 2.0), 12), 0.0)
        assertEquals(0.0, soldOver(null, 4), 0.0)
        assertEquals(6.0, soldOver(listOf(5.0, -2.0, 1.0), 3), 0.0) // a return does not take units off
    }

    // ---------- stock colour ----------
    @Test fun redYellowGreen() {
        assertEquals(Cover.Short, coverStatus(3.0, 2.0, 10.0))
        assertEquals(Cover.Even, coverStatus(6.0, 4.0, 10.0))
        assertEquals(Cover.Covered, coverStatus(8.0, 4.0, 10.0))
    }

    @Test fun shortWhenUnpostedSalesTookStockBelowZero() {
        assertEquals(Cover.Short, coverStatus(-1.0, 0.0, 2.0))
        assertEquals(Cover.Short, coverStatus(-1.0, 10.0, 0.0))
        assertEquals(Cover.Short, coverStatus(null, null, 2.0))
    }

    @Test fun anItemThatHasNotSold() {
        assertEquals(Cover.Covered, coverStatus(5.0, 5.0, 0.0))
        assertEquals(Cover.Covered, coverStatus(0.0, 4.0, 0.0))
        assertNull(coverStatus(0.0, 0.0, 0.0))
    }

    @Test fun shownStockAndNoStock() {
        assertEquals(0.0, shownStock(-1.0)!!, 0.0)
        assertEquals(4.0, shownStock(4.0)!!, 0.0)
        assertNull(shownStock(null))
        assertTrue(noStock(0.0))
        assertFalse(noStock(null))
        assertFalse(noStock(-1.0))
        assertFalse(noStock(3.0))
    }

    // ---------- which items can be ordered ----------
    @Test fun allowsActiveNewAndTosFromAnyVendor() {
        for (s in listOf("ACTIVE", "NEW", "TOS", " tos ", "new")) assertNull(noOrderReason("ANAS001", s))
        assertNull(noOrderReason(null, "TOS"))
    }

    @Test fun refusesEveryOtherStatus() {
        for (s in listOf("XNRX", "EX-APL", "DRAFT", "NON-APL", "DELETED", "", null)) {
            assertEquals("Items can be ordered only with status ACTIVE, NEW or TOS.", noOrderReason("ANAS001", s))
        }
    }

    @Test fun allowsOnlyActiveAndNewFromMyHomeStorage() {
        assertNull(noOrderReason("MYHO001", "ACTIVE"))
        assertNull(noOrderReason("myho001", " new "))
        assertEquals("My Home Storage items can be ordered only with status ACTIVE or NEW.", noOrderReason("MYHO001", "TOS"))
        assertNotNull(noOrderReason("MYHO001", "XNRX"))
        assertNotNull(noOrderReason("MYHO001", null))
    }

    // ---------- minimum order value ----------
    @Test fun movBelongsToTheExactLsVendorNumber() {
        assertEquals(750.0, movFor("ANAS001")?.mov)
        assertEquals(300.0, movFor(" kest001 ")?.mov)
        assertEquals(275.0, movFor("EHIA001")?.mov) // FIS: its vendor number does not start with its HSW code
        assertEquals(300.0, movFor("EVOL001")?.mov) // Evolve Lifewares (EvoVac), not EVO Lifestyle's $350
        assertEquals(400.0, movFor("SMCI001")?.mov) // Seymours, HSW code STE
        assertEquals(350.0, movFor("COMB001")?.mov) // EVO Lifestyle, HSW code CRS
        assertEquals(150.0, movFor("PHIL001")?.mov) // Shelta (SHL)
        assertEquals(400.0, movFor("SHEL001")?.mov) // Sheldon & Hammond (BRB)
        assertEquals(350.0, movFor("FRID002")?.mov)
        assertEquals(300.0, movFor("3P001")?.mov)
        assertNull(movFor("ANAS002")) // another vendor number with the same letters is a different vendor
        assertNull(movFor("BLOO001")) // in LS but not on the terms list
        assertEquals(500.0, movFor("JOSE001")?.mov)
        assertEquals(500.0, movFor("VERG001")?.mov)
        assertEquals(2000.0, movFor("MYHO001")?.mov)
    }

    @Test fun movIsNullForAVendorWithNone() {
        assertNull(movFor("ZZZ0001"))
        assertNull(movFor(""))
        assertNull(movFor(null))
        assertNull(movFor("constructor"))
        assertNull(movCheck("ZZZ0001", 10.0))
    }

    @Test fun movSaysHowMuchIsMissingInExactCents() {
        assertEquals(MovCheck(750.0, 120.1, false, null), movCheck("ANAS001", 629.9))
        movCheck("ANAS001", 750.0)!!.let { assertEquals(0.0, it.short, 0.0); assertTrue(it.met) }
        movCheck("ANAS001", 1200.0)!!.let { assertEquals(0.0, it.short, 0.0); assertTrue(it.met) }
        movCheck("BUDE001", 323.99)!!.let { assertEquals(0.01, it.short, 0.0); assertFalse(it.met) }
    }

    @Test fun movCarriesTheSuppliersFee() {
        assertEquals("$24.95 shipping fee if under", movCheck("TANS001", 700.0)?.note)
        assertNull(movCheck("ANAS001", 700.0)?.note)
    }
}
