package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's tansel.test.ts, case for case. Expected answers were taken from the workbook itself. */
class TanselTest {
    private fun line(r: TanselResult) = r.codes.map { "${it.code}x${it.qty}" }

    @Test fun theWorkbookExampleAPantry568WideHinge22OnTheRight() {
        val r = fit(EXAMPLE_CABINET)
        assertTrue(r.fits)
        assertEquals("500mm wide basket, 485mm deep  -  5 baskets high: 4 x 100mm high + 1 x 150mm high", r.pick)
        assertTrue(r.slides.contains("Side mount slides with ADJUSTABLE spacer (TAN070)"))
        assertEquals("None", r.packersLeft)
        assertEquals("None (spacer clears the hinge)", r.packersRight)
        assertEquals("40 kg per drawer", r.weight)
        assertEquals(listOf("TAN009x4", "TAN029x1", "TAN088x5", "TAN070x5"), line(r))
        assertEquals("S/S basket 500W x 100H x 485D", r.codes[0].description)
    }

    @Test fun asksForTheMissingMeasurementsOneAtATime() {
        assertEquals("Enter the internal cabinet width (step 2)", fit(BLANK_CABINET).headline)
        assertEquals("Enter the internal cabinet depth (step 2)", fit(CabinetInput(width = 568.0)).headline)
        assertEquals("Enter the cabinet height (step 2)", fit(CabinetInput(width = 568.0, depth = 560.0)).headline)
    }

    @Test fun warnsWhenCentimetresWereTyped() {
        assertTrue(fit(CabinetInput(width = 56.8, depth = 560.0, heightFree = 1400.0)).headline.contains("type millimetres"))
        assertTrue(fit(CabinetInput(width = 568.0, depth = 56.0, heightFree = 1400.0)).headline.contains("type millimetres"))
    }

    @Test fun saysACabinetIsTooShallowAndNotEnoughHeight() {
        val shallow = fit(CabinetInput(width = 568.0, depth = 390.0, heightFree = 1400.0))
        assertFalse(shallow.fits)
        assertEquals("✗ Cabinet too shallow - need at least 400mm deep. Call Tansel 02 9440 9800", shallow.headline)
        assertEquals("✗ Not enough height - needs 250mm, cabinet has 200mm", fit(CabinetInput(width = 568.0, depth = 560.0, heightFree = 200.0)).headline)
    }

    @Test fun splitsAWideSpaceIntoBasketsSideBySideWithBottomMount() {
        val r = fit(CabinetInput(width = 991.0, depth = 520.0, heightFree = 1400.0, hinges = Hinges.None, across = 2, count = 5, tall = 3))
        assertTrue(r.fits)
        assertTrue(r.slides.contains("Bottom mount slides (TAN072)"))
        assertTrue(r.slides.contains("(2 pairs per level)"))
        assertTrue(r.pick.startsWith("2 x 450mm baskets side by side, 485mm deep"))
    }

    @Test fun treats400And600DeepBasketsAsSpecialOrder() {
        val r = fit(CabinetInput(width = 520.0, depth = 420.0, heightFree = 1400.0, hinges = Hinges.None, depthChoice = 400))
        assertTrue(r.fits)
        assertTrue(r.pick.contains("(SPECIAL ORDER)"))
        assertTrue(r.notes.contains("SPECIAL ORDER"))
    }

    @Test fun neverListsACodeMissingFromTheTableAndNeverAZeroQuantity() {
        for (c in listOf(EXAMPLE_CABINET, EXAMPLE_CABINET.copy(product = TanselProduct.Laundry, width = 560.0, heightFree = 900.0), EXAMPLE_CABINET.copy(product = TanselProduct.UnderSink, width = 400.0, heightFree = 600.0))) {
            for (l in fit(c).codes) { assertTrue(l.qty > 0); assertNotEquals("", l.description) }
        }
    }

    @Test fun fitsALaundryHamperAndSaysToCheckThePipesForAnUnderSinkRack() {
        val l = fit(CabinetInput(product = TanselProduct.Laundry, width = 560.0, depth = 560.0, heightFree = 900.0, hinges = Hinges.None))
        assertTrue(l.fits)
        assertTrue(l.pick.contains("laundry hamper"))
        val u = fit(CabinetInput(product = TanselProduct.UnderSink, width = 400.0, depth = 560.0, heightFree = 600.0, hinges = Hinges.None))
        assertTrue(u.notes.contains("Check the sink plumbing"))
    }

    @Test fun theMultiFrameNeedsItsMinimumHeightAndDepth() {
        assertTrue(fit(CabinetInput(product = TanselProduct.Frame, width = 400.0, depth = 500.0, heightFree = 500.0)).headline.contains("Not enough height - frame needs 580mm"))
        val ok = fit(CabinetInput(product = TanselProduct.Frame, width = 400.0, depth = 500.0, heightFree = 700.0, hinges = Hinges.None, mf100 = 2))
        assertTrue(ok.fits)
        assertEquals("TAN055x1", line(ok)[0])
    }
}
