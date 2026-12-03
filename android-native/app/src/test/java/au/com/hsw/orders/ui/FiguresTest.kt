package au.com.hsw.orders.ui

import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.pctText
import au.com.hsw.orders.ui.components.figureBetween
import au.com.hsw.orders.ui.components.parseFigure
import au.com.hsw.orders.ui.theme.ENTRANCE_WINDOW_MS
import au.com.hsw.orders.ui.theme.ListEntrance
import au.com.hsw.orders.ui.theme.staggerDelay
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The figures that count to a new value: they are read back exactly as the app writes them, and every step is written the same way. */
class FiguresTest {
    @Test fun readsTheAppsForms() {
        assertEquals(1234.5, parseFigure("$1,234.50")!!.value, 0.0)
        assertEquals(-3.1, parseFigure("$-3.10")!!.value, 0.0)
        assertEquals(-12.0, parseFigure("−$12.00")!!.value, 0.0)
        assertEquals(5.2, parseFigure("+5.2%")!!.value, 0.0)
        assertEquals(12900.0, parseFigure("12,900")!!.value, 0.0)
        assertEquals(45.0, parseFigure("45%")!!.value, 0.0)
    }

    @Test fun leavesWordsAndDatesAlone() {
        listOf("n/a", "no comparison", "–", "12 / 20", "3 Dec", "Week 48", "Not yet", "PO-004512", "1,23", "", "9312345678901", "10234", "0042").forEach { assertNull(it, parseFigure(it)) }
    }

    @Test fun writesBackExactlyWhatItRead() {
        listOf("$1,234.50", "$-3.10", "−$12.00", "+5.2%", "−0.4%", "12,900", "45%", "2.34", "0", "$0.00").forEach { t ->
            val f = parseFigure(t)!!
            assertEquals(t, f.format(f.value))
        }
    }

    @Test fun matchesTheFormatters() {
        listOf(0L, 5L, 99_999L, -123_456L, 100_000_000L).forEach { c -> assertEquals(money(c), parseFigure(money(c))!!.format(c / 100.0)) }
        listOf(0.0, 243.68, -1234.5, 99999.99).forEach { n -> assertEquals(money2(n), parseFigure(money2(n))!!.format(n)) }
        listOf(0.052, -0.004, 0.0, 1.5).forEach { f -> assertEquals(pctText(f), parseFigure(pctText(f))!!.format(f * 100)) }
    }

    @Test fun stepsStayInTheSameForm() {
        assertEquals("$1,049.25", figureBetween("$999.00", "$1,200.00", 0.25f))
        assertEquals("$1,200.00", figureBetween("$999.00", "$1,200.00", 1f))
        assertEquals("+1.0%", figureBetween("+5.0%", "−3.0%", 0.5f))
        assertEquals("0.0%", figureBetween("+1.0%", "−1.0%", 0.5f)) // zero has no sign, never "−0.0%"
        assertEquals("−2.0%", figureBetween("+2.0%", "−6.0%", 0.5f))
        assertEquals("6", figureBetween("2", "10", 0.5f))
        assertEquals("$-1.00", figureBetween("$1.00", "$-3.00", 0.5f))
    }

    @Test fun differentKindsDoNotCount() {
        assertNull(figureBetween("$5.00", "5", 0.5f))
        assertNull(figureBetween("5%", "5", 0.5f))
        assertNull(figureBetween("2.34", "2.3", 0.5f))
        assertNull(figureBetween("n/a", "2.34", 0.5f))
    }

    @Test fun reducedMotionHasNoStagger() {
        assertEquals(0, staggerDelay(3, reduced = true))
        assertEquals(96, staggerDelay(3, reduced = false))
        assertEquals(staggerDelay(6, false), staggerDelay(40, false))
    }

    @Test fun aListRisesInOnlyOnItsFirstFill() {
        val e = ListEntrance()
        assertTrue(e.claim(1_000))
        assertTrue(e.claim(1_000 + ENTRANCE_WINDOW_MS))
        assertFalse(e.claim(1_001 + ENTRANCE_WINDOW_MS)) // a row scrolled into view later is simply there
    }
}
