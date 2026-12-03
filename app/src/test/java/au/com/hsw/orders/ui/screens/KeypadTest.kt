package au.com.hsw.orders.ui.screens

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class KeypadTest {
    private fun KeypadState.type(digits: String) = digits.fold(this) { s, d -> s.press(d) }

    @Test fun fourDigitsOfIdMoveOnToThePasscodeWhateverTheId() {
        val s = KeypadState().type("1001")
        assertEquals(KeypadStep.Passcode, s.step)
        assertEquals("1001", s.id)
        assertEquals("", s.passcode)
    }

    @Test fun thePasscodeStopsAtSixDigits() {
        val s = KeypadState().type("1001" + "48213977")
        assertEquals("482139", s.passcode)
    }

    @Test fun deleteGoesBackToTheIdFromAnEmptyPasscode() {
        val s = KeypadState().type("1001").delete()
        assertEquals(KeypadStep.Id, s.step)
        assertEquals("100", s.id)
        assertEquals("1", KeypadState().type("1001" + "12").delete().passcode)
    }

    @Test fun aKeyClearsTheMessageAndBusyIgnoresKeys() {
        assertNull(KeypadState(message = "Staff ID or passcode is not right").press('1').message)
        val busy = KeypadState(step = KeypadStep.Passcode, id = "1001", passcode = "482139", busy = true)
        assertEquals(busy, busy.press('1'))
        assertEquals(busy, busy.delete())
    }

    @Test fun restartKeepsTheShakeCount() {
        val s = KeypadState(step = KeypadStep.Passcode, id = "1001", passcode = "12", wrong = 2).restart("m")
        assertEquals(KeypadState(message = "m", wrong = 2), s)
    }
}
