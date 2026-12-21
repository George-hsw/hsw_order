package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashTest {
    @Test fun keepsTheFirstCauseAndWhereItHappenedButNotItsMessage() {
        val stack = crashStack(RuntimeException("outer", IllegalStateException("customer 0400 000 000")))
        assertTrue(stack.startsWith("java.lang.IllegalStateException\n"))
        assertTrue(stack.contains("CrashTest.keepsTheFirstCause"))
        assertFalse(stack.contains("0400"))
    }

    @Test fun aLongStackStillFitsTheDatabaseLimit() {
        val e = Exception("x".repeat(5000)).apply { stackTrace = Array(500) { StackTraceElement("au.com.hsw.orders.${"Long".repeat(20)}", "method", null, it) } }
        assertTrue(Crash(errorText(e), "0.1.15", crashStack(e)).toJson().length < 1700) // app_events.detail: 2,000 bytes
    }

    @Test fun comesBackAsItWasSaved() {
        val c = Crash("it \"broke\"", "0.1.15", "a.B.c:1\nd.E.f:2")
        assertEquals(c, crashFrom(c.toJson()))
    }

    @Test fun readsTheOldPlainMessage() {
        assertEquals(Crash("null pointer"), crashFrom("null pointer"))
        assertEquals(Crash("42"), crashFrom("42"))
    }
}
