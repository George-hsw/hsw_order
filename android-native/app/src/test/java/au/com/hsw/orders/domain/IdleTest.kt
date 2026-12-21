package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Test

/** The web app's idle.test.ts, case for case, and the warning's minutes. */
class IdleTest {
    private val t0 = 1_000_000L

    @Test fun isActiveWhileTheDeviceIsInUse() {
        assertEquals(IdleStatus.Active, idleStatus(t0, t0))
        assertEquals(IdleStatus.Active, idleStatus(t0, t0 + IDLE_LIMIT_MS - IDLE_WARN_MS - 1))
    }

    @Test fun warnsInTheLastMinutesThenSignsOutAtTheLimit() {
        assertEquals(IdleStatus.Warn, idleStatus(t0, t0 + IDLE_LIMIT_MS - IDLE_WARN_MS))
        assertEquals(IdleStatus.Warn, idleStatus(t0, t0 + IDLE_LIMIT_MS - 1))
        assertEquals(IdleStatus.Expired, idleStatus(t0, t0 + IDLE_LIMIT_MS))
    }

    @Test fun isTwoHoursWithAFiveMinuteWarning() {
        assertEquals(7_200_000L, IDLE_LIMIT_MS)
        assertEquals(300_000L, IDLE_WARN_MS)
    }

    @Test fun theWarningSaysTheMinutesLeftAtLeastOne() {
        assertEquals(5, idleMinutesLeft(t0, t0 + IDLE_LIMIT_MS - IDLE_WARN_MS))
        assertEquals(1, idleMinutesLeft(t0, t0 + IDLE_LIMIT_MS - 1))
        assertEquals("This device has been idle. You will be signed out in about 1 minute. Tap or press anything to stay signed in.", idleWarning(1))
        assertEquals("This device has been idle. You will be signed out in about 5 minutes. Tap or press anything to stay signed in.", idleWarning(5))
    }
}
