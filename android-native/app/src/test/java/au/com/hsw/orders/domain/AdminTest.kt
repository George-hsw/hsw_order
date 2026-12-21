package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ADMIN_EMAIL
import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.Member
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/**
 * The rules of the admin's Stores and Users screens. The web has no unit tests for these screens, so these check the phone's copy against the
 * web source (Users.tsx, StorePanel.tsx, Stores.tsx, PasswordDialog.tsx): who may change whom, what each action sends, and the wording.
 */
class AdminTest {
    private fun u(id: String, name: String, email: String = "$id@hsw.com.au", admin: Boolean = false, ops: Boolean = false, active: Boolean = true) =
        AppUser(id, email, name, active, isAdmin = admin, isOperations = ops)
    private val people = listOf(u("1", "Zoe", admin = true), u("2", "amy"), u("3", "Bob"), u("0", "Main", ADMIN_EMAIL, admin = true), u("4", "Cat", ops = true))

    @Test fun aPersonIsAnAdminOrAStoreUser() {
        assertEquals(UserLevel.Admin, levelOf(u("x", "x", admin = true)))
        assertEquals(UserLevel.Store, levelOf(u("x", "x", ops = true)))
    }

    @Test fun listsEveryoneButTheMainAdminByNameFilteredAndSearched() {
        assertEquals(listOf("amy", "Bob", "Cat", "Zoe"), userList(people, UserFilter.All, "").map { it.fullName })
        assertEquals(listOf("Zoe"), userList(people, UserFilter.Admins, "").map { it.fullName })
        assertEquals(listOf("amy", "Bob", "Cat"), userList(people, UserFilter.StoreUsers, "").map { it.fullName })
        assertEquals(listOf("Bob"), userList(people, UserFilter.All, " 3@HSW ").map { it.fullName })
        assertEquals(listOf(4, 1, 3), UserFilter.entries.map { filterCount(people, it) })
    }

    @Test fun onlyTheMainAdminChangesAnotherAdmin() {
        assertTrue(canChangePerson(true, people[0])); assertFalse(canChangePerson(false, people[0])); assertTrue(canChangePerson(false, people[1]))
        assertEquals(UserLevel.Store.help + " Only the main admin can make someone an admin.", levelHelp(UserLevel.Store, canAdmin = false))
        assertEquals(UserLevel.Admin.help, levelHelp(UserLevel.Admin, canAdmin = false))
        assertEquals(UserLevel.Store.help, levelHelp(UserLevel.Store, canAdmin = true))
    }

    @Test fun addingAUserSendsWhatTheWebSends() {
        assertEquals(mapOf("action" to "add", "store_id" to "s1", "email" to "a@b.c", "role" to "staff"), addUserBody(AddRole.Staff, "a@b.c", "s1"))
        assertEquals(mapOf("action" to "add", "store_id" to "s1", "email" to "a@b.c", "role" to "manager"), addUserBody(AddRole.Manager, "a@b.c", "s1"))
        assertEquals(mapOf("action" to "set_operations", "email" to "a@b.c", "enabled" to true), addUserBody(AddRole.Operations, "a@b.c", "s1"))
        assertEquals(mapOf("action" to "set_admin", "email" to "a@b.c", "admin" to true), addUserBody(AddRole.Admin, "a@b.c", "s1"))
        assertEquals(mapOf("action" to "set_operations", "user_id" to "3", "enabled" to true), knownUserBody(AddRole.Operations, people[2], "3@hsw.com.au", "s1"))
    }

    @Test fun checksTheEmailBeforeAdding() {
        val main = checkAddUser(" ${ADMIN_EMAIL.uppercase()} ", AddRole.Staff, people)
        assertTrue(main.isMain); assertEquals(ADMIN_EMAIL, main.clean)
        assertTrue(checkAddUser("1@hsw.com.au", AddRole.Admin, people).same) // already an admin
        assertTrue(checkAddUser("4@hsw.com.au", AddRole.Operations, people).same) // already in operations
        assertFalse(checkAddUser("3@hsw.com.au", AddRole.Manager, people).same) // a person can be added to another store
        assertEquals("Bob", checkAddUser("3@HSW.com.au", AddRole.Admin, people).known?.fullName)
        assertNull(checkAddUser("new@hsw.com.au", AddRole.Staff, people).known)
        assertEquals("Bob is now an admin.", addedText("Bob", AddRole.Admin))
        assertEquals("Bob is now in operations.", addedText("Bob", AddRole.Operations))
        assertEquals("Bob is now in this store.", addedText("Bob", AddRole.Staff))
    }

    @Test fun changingAccessTakesTheOldAwayFirst() {
        assertEquals(listOf(mapOf("action" to "set_admin", "user_id" to "1", "admin" to false)), levelChange(people[0], UserLevel.Store))
        assertEquals(emptyList<Map<String, Any>>(), levelChange(people[1], UserLevel.Store))
        assertEquals(listOf(mapOf("action" to "set_admin", "email" to "3@hsw.com.au", "admin" to true)), levelChange(people[2], UserLevel.Admin))
    }

    @Test fun aChosenPasswordIsTenToSeventyTwoWithNoOuterSpaces() {
        assertTrue(ownPasswordOk("a".repeat(10))); assertTrue(ownPasswordOk("a".repeat(72)))
        assertFalse(ownPasswordOk("a".repeat(9))); assertFalse(ownPasswordOk("a".repeat(73))); assertFalse(ownPasswordOk(" abcdefghij")); assertFalse(ownPasswordOk("abcdefghij "))
    }

    @Test fun aStoresPeopleAreManagersFirstThenByName() {
        val members = listOf(Member("3", "s", "staff"), Member("2", "s", "manager"), Member("4", "s", "staff"), Member("1", "t", "manager"), Member("9", "s", "staff"))
        assertEquals(listOf("amy", "Bob", "Cat"), storePeople(members, "s", people, { it.userId }, { it.fullName }).map { it.second.fullName })
    }

    @Test fun whatTheStoresCellSaysForSomeoneInNoStore() {
        assertEquals("All stores", noStoreText(people[0]))
        assertEquals("No store of their own", noStoreText(people[4]))
        assertEquals("No store yet", noStoreText(people[2]))
    }

    @Test fun aStoreFormIsCheckedAndCleanedAsTheBrowserAndWebDo() {
        assertEquals("Enter the store name.", storeFormProblem(StoreForm(code = "AB")))
        assertEquals("The store code is 2 to 6 letters or digits.", storeFormProblem(StoreForm(name = "X", code = "A")))
        assertEquals("The store code is 2 to 6 letters or digits.", storeFormProblem(StoreForm(name = "X", code = "ABC-1")))
        assertEquals("Enter a valid store email.", storeFormProblem(StoreForm(name = "X", code = "ab12", email = "nope")))
        assertNull(storeFormProblem(StoreForm(name = "X", code = "ab12", email = "a@b.c")))
        assertEquals("AB12", cleanStoreCode(" ab12 ")); assertEquals("a@b.c", cleanStoreEmail(" A@B.c ")); assertNull(cleanStoreEmail("  "))
    }

    @Test fun storeErrorsReadAsTheWebsDo() {
        assertEquals("That name, code or email is already used by another store.", storeSaveMessage("23505", "duplicate key"))
        assertEquals("Limit reached: only 25 active stores are allowed.", storeSaveMessage("P0001", "Store limit reached: a maximum of 25 active stores is allowed"))
        assertEquals("boom", storeSaveMessage(null, "boom"))
        assertEquals("Fyshwick has quotes, invoices or orders, so it cannot be deleted. Untick Active to turn it off.", storeDeleteMessage("23503", "fk", "Fyshwick"))
    }

    @Test fun theLastSyncOfEachStore() {
        val now = Instant.parse("2026-11-05T06:00:00Z")
        val runs = latestSyncRuns(listOf(SyncRun("a", "2026-11-05T05:00:00Z", true, null), SyncRun("a", "2026-11-01T05:00:00Z", false, "x"), SyncRun("b", "2026-11-01T05:00:00Z", true, null), SyncRun("c", "2026-11-05T05:00:00Z", false, "bad")))
        assertEquals(listOf("a", "b", "c"), runs.map { it.storeId })
        assertEquals(listOf(SyncState.Synced, SyncState.Late, SyncState.Failed, SyncState.Never), listOf("a", "b", "c", "d").map { id -> syncState(runs.firstOrNull { it.storeId == id }, now) })
        assertEquals(3, syncProblems(listOf("a", "b", "c", "d"), runs, now))
        assertEquals("Thu 5:00 pm", syncTime("2026-11-05T06:00:00Z", ZoneId.of("Australia/Sydney")))
        assertEquals("Thu 12:05 am", syncTime("2026-11-04T13:05:00Z", ZoneId.of("Australia/Sydney")))
    }
}
