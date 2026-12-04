package au.com.hsw.orders.domain

import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.buildAccess
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/** Staff logins: the web branch's src/lib/staff.ts rules, staff_unlock's answers and the contract's words, area gating and whose draft is whose. */
class StaffTest {
    private val sydney = ZoneId.of("Australia/Sydney")
    private fun o(s: String) = Json.parseToJsonElement(s) as JsonObject

    @Test fun staffIdsAreFourDigitsAndPasscodesSix() {
        assertTrue(isStaffCode("1001")); assertTrue(isStaffCode("0000"))
        assertFalse(isStaffCode("101")); assertFalse(isStaffCode("10011")); assertFalse(isStaffCode("10a1")); assertFalse(isStaffCode(" 1001"))
        assertTrue(isPasscode("482913"))
        assertFalse(isPasscode("48291")); assertFalse(isPasscode("4829134")); assertFalse(isPasscode("48291x"))
    }

    @Test fun weakPasscodesAreTheDatabasesOnes() {
        listOf("000000", "777777", "123456", "456789", "012345", "654321", "987654", "543210").forEach { assertTrue(it, isWeakPasscode(it)) }
        listOf("482913", "112233", "123455", "135790", "121212").forEach { assertFalse(it, isWeakPasscode(it)) }
    }

    @Test fun theAddFormSaysWhatIsWrongInTheDatabasesWords() {
        assertEquals("The staff ID must be 4 digits", staffCodeProblem("12"))
        assertNull(staffCodeProblem("1234"))
        assertEquals("Enter the staff member’s name (up to 80 characters)", staffNameProblem("  "))
        assertEquals("Enter the staff member’s name (up to 80 characters)", staffNameProblem("x".repeat(81)))
        assertNull(staffNameProblem(" Ann Smith "))
        assertEquals("The passcode must be 6 digits", passcodeProblem("12345", "12345"))
        assertEquals("That passcode is too easy to guess. Avoid one repeated digit and runs like 123456", passcodeProblem("111111", "111111"))
        assertEquals("The two passcodes are not the same", passcodeProblem("482913", "482914"))
        assertNull(passcodeProblem("482913", "482913"))
    }

    @Test fun unlockAnswersAreRead() {
        assertEquals(UnlockResult.Ok("s-1", "st-1", "Ann Smith", "store-1"),
            unlockResult(o("""{"ok":true,"session_id":"s-1","staff_id":"st-1","name":"Ann Smith","store_id":"store-1","idle_expires_at":"2026-12-03T10:05:00+11:00","expires_at":"2026-12-03T22:00:00+11:00"}""")))
        assertEquals(UnlockResult.Invalid, unlockResult(o("""{"ok":false,"error":"invalid"}""")))
        assertEquals(UnlockResult.Inactive, unlockResult(o("""{"ok":false,"error":"inactive"}""")))
        assertEquals(UnlockResult.Locked(Instant.parse("2026-12-02T23:20:00Z")), unlockResult(o("""{"ok":false,"error":"locked","locked_until":"2026-12-03T10:20:00+11:00"}""")))
        assertEquals(UnlockResult.TooMany(Instant.parse("2026-12-02T23:35:00Z")), unlockResult(o("""{"ok":false,"error":"too_many_attempts","retry_after":"2026-12-02T23:35:00+00:00"}""")))
        // Never unlocked by something it cannot read.
        assertEquals(UnlockResult.Invalid, unlockResult(o("""{"ok":true}""")))
        assertEquals(UnlockResult.Invalid, unlockResult(o("""{"ok":false,"error":"something_new"}""")))
        assertEquals(UnlockResult.Invalid, unlockResult(null))
    }

    @Test fun theKeypadSaysTheContractsWordsAndNeverWhetherTheIdExists() {
        assertEquals("Staff ID or passcode is not right", unlockMessage(UnlockResult.Invalid, sydney))
        assertEquals("This staff ID is turned off. Ask a manager.", unlockMessage(UnlockResult.Inactive, sydney))
        assertEquals("Locked until 10:20 am. Ask a manager to reset the passcode.", unlockMessage(UnlockResult.Locked(Instant.parse("2026-12-02T23:20:00Z")), sydney))
        assertEquals("Too many tries. Wait until 3:05 pm.", unlockMessage(UnlockResult.TooMany(Instant.parse("2026-12-03T04:05:00Z")), sydney))
        assertEquals("This staff ID is locked for 15 minutes. Ask a manager to reset the passcode.", unlockMessage(UnlockResult.Locked(null), sydney))
        assertNull(unlockMessage(UnlockResult.Ok("a", "b", "c", "d"), sydney))
    }

    @Test fun clockTimesReadAsTheStoreSaysThem() {
        assertEquals("12:00 am", clockTime(Instant.parse("2026-12-02T13:00:00Z"), sydney))
        assertEquals("12:30 pm", clockTime(Instant.parse("2026-12-03T01:30:00Z"), sydney))
        assertEquals("9:07 am", clockTime(Instant.parse("2026-12-02T22:07:00Z"), sydney))
    }

    @Test fun errorCodesMapToWhatTheAppDoes() {
        assertEquals(StaffError.SessionEnded, staffError("HSW01"))
        assertEquals(StaffError.WrongStore, staffError("HSW02"))
        assertEquals(StaffError.NotOnDevice, staffError("HSW03"))
        assertEquals(StaffError.BadInput, staffError("HSW04"))
        assertEquals(StaffError.IdTaken, staffError("HSW05"))
        assertEquals(StaffError.TwoStep, staffError("HSW06"))
        assertEquals(StaffError.StoreIsManager, staffError("HSW07"))
        assertEquals(StaffError.NoAccess, staffError("42501"))
        assertEquals(StaffError.NotSwitchedOn, staffError("PGRST202"))
        assertEquals(StaffError.NotSwitchedOn, staffError("PGRST205"))
        assertEquals(StaffError.NotSwitchedOn, staffError(null, 404))
        assertEquals(StaffError.SessionEnded, staffError("staff_session_required"))
        assertEquals(StaffError.WrongStore, staffError("staff_wrong_store"))
        assertEquals(StaffError.Other, staffError("23505", 409))
        assertEquals("That staff ID is already used in this store", staffErrorMessage(StaffError.IdTaken, "That staff ID is already used in this store"))
        assertEquals("Ask the admin to set this store login to Store.", staffErrorMessage(StaffError.StoreIsManager, "ignored"))
        assertEquals(STAFF_NOT_ON, staffErrorMessage(StaffError.NotSwitchedOn, null))
    }

    @Test fun onlyAnEndedSessionLocksTheDevice() {
        assertTrue(endsStaffSession(400, "HSW01")); assertTrue(endsStaffSession(400, "HSW02"))
        assertTrue(endsStaffSession(403, "staff_session_required")); assertTrue(endsStaffSession(403, "staff_wrong_store"))
        assertFalse(endsStaffSession(400, "HSW03")); assertFalse(endsStaffSession(400, "23505")); assertFalse(endsStaffSession(500, "HSW01"))
    }

    @Test fun aMissingColumnIsKnownByItsCodes() {
        assertTrue(missingColumn("42703")); assertTrue(missingColumn("PGRST204"))
        assertFalse(missingColumn("42501")); assertFalse(missingColumn(null))
    }

    @Test fun idleAndTouchTiming() {
        assertFalse(staffIdle(0, 4 * 60_000L + 59_999)); assertTrue(staffIdle(0, 5 * 60_000L))
        assertFalse(touchDue(0, 59_999)); assertTrue(touchDue(0, 60_000))
    }

    @Test fun aStoreDeviceOpensOnlyTheFourAreas() {
        assertEquals(listOf(AreaId.Quote, AreaId.StockTake, AreaId.Price, AreaId.Labels), visibleAreas(isAdmin = false, works = true, isOps = false, storeDevice = true).map { it.id })
        assertEquals(setOf(AreaId.Quote, AreaId.StockTake, AreaId.Price, AreaId.Labels), openableAreas(false, true, false, storeDevice = true))
        // Personal logins: store staff get the same four; a store manager also gets Order, Stock transfers and Sales.
        assertEquals(listOf(AreaId.Quote, AreaId.StockTake, AreaId.Price, AreaId.Labels), visibleAreas(false, true, false).map { it.id })
        assertEquals(listOf(AreaId.Quote, AreaId.Order, AreaId.Transfer, AreaId.StockTake, AreaId.Price, AreaId.Labels, AreaId.Sales), visibleAreas(false, true, false, manages = true).map { it.id })
    }

    @Test fun aStoreDeviceFollowsATapOnlyIntoTheFourAreas() {
        val mine = setOf("s1")
        assertEquals(Target("docs", "s1", null, null), storeDeviceTarget(Target("docs", "s1", null, null), mine))
        assertEquals(Target("labels", null, null, null), storeDeviceTarget(Target("labels", "s9", null, null), mine))
        assertNull(storeDeviceTarget(Target("order", "s1", "V100", "low"), mine))
        assertNull(storeDeviceTarget(Target("transfers", "s1", null, null), mine))
        assertNull(storeDeviceTarget(Target("sales", "s1", null, null), mine))
        assertNull(storeDeviceTarget(Target("users", null, null, null), mine))
    }

    @Test fun eachStaffMemberHasTheirOwnDraftOnThePhone() {
        assertEquals("sam.lee@hsw.com.au", draftOwner("sam.lee@hsw.com.au", null))
        assertEquals("fyshwick@hsw.com.au#staff:st-1", draftOwner("fyshwick@hsw.com.au", "st-1"))
        assertTrue(draftOwner("fyshwick@hsw.com.au", "st-1") != draftOwner("fyshwick@hsw.com.au", "st-2"))
    }

    @Test fun aStoreLoginIsNeverAnAdminAreaOrOperationsLogin() {
        val fys = StoreRow("s1", "Fyshwick", "FYS")
        val me = AppUser("u1", "fyshwick@hsw.com.au", "Fyshwick Store", isAdmin = true, seesAllSales = true, isOperations = true)
        val a = buildAccess("fyshwick@hsw.com.au", "u1", listOf(me), listOf(fys), storeAccount = true)
        assertTrue(a.isStoreAccount)
        assertFalse(a.isAdmin); assertFalse(a.isOps)
        assertEquals("Fyshwick Store", a.displayName)
        val personal = buildAccess("fyshwick@hsw.com.au", "u1", listOf(me), listOf(fys))
        assertFalse(personal.isStoreAccount); assertTrue(personal.isAdmin)
        // The main admin can never be a store login.
        assertFalse(buildAccess(au.com.hsw.orders.data.ADMIN_EMAIL, "u9", emptyList(), listOf(fys), storeAccount = true).isStoreAccount)
    }

    @Test fun theLogReadsPlainly() {
        assertEquals("Wrong passcode", staffEventText(StaffEvent(null, "st1", "unlock_failed", "wrong_passcode", null)))
        assertEquals("Tried an unknown staff ID (4321)", staffEventText(StaffEvent(null, null, "unlock_failed", "unknown_id", "4321")))
        assertEquals("Locked for 15 minutes after 5 wrong passcodes", staffEventText(StaffEvent(null, "st1", "locked_out", null, null)))
        assertEquals("Turned back on", staffEventText(StaffEvent(null, "st1", "reactivated", null, null)))
    }

    @Test fun aStoreDeviceStaysSignedInWhilePersonalLoginsKeepTheTwoHourSignOut() {
        assertFalse(twoHourSignOut(storeAccount = true))
        assertTrue(twoHourSignOut(storeAccount = false))
    }
}
