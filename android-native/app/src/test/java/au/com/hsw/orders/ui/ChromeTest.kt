package au.com.hsw.orders.ui

import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StoreRow
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class ChromeTest {
    private val a = StoreRow("a", "Fyshwick")
    private val b = StoreRow("b", "Belconnen")
    private val c = StoreRow("c", "Woden")
    private fun access(admin: Boolean = false, area: Boolean = false, ops: Boolean = false, stores: List<StoreRow> = emptyList(), managerOf: Set<String> = emptySet()) =
        Access("x@hsw.com.au", "X", isOwner = false, isAdmin = admin, isArea = area, isOps = ops, stores = stores, managerOf = managerOf)

    @Test fun homeTitleIsTheStoreOrAllStores() {
        assertEquals("Fyshwick", homeTitle(access(stores = listOf(a))))
        assertEquals("Fyshwick and Belconnen", homeTitle(access(stores = listOf(a, b))))
        assertEquals("3 stores", homeTitle(access(stores = listOf(a, b, c))))
        assertEquals("All stores", homeTitle(access(admin = true, stores = listOf(a))))
        assertEquals("All stores", homeTitle(access(area = true)))
        assertEquals("All stores", homeTitle(access(ops = true, stores = listOf(a))))
    }

    @Test fun homeDateIsTheAustralianLongDay() {
        assertEquals("Thursday 3 December", homeDate(LocalDate.of(2026, 12, 3)))
    }

    @Test fun initialsComeFromTheNameElseTheEmail() {
        assertEquals("GM", initials("George Mridun", "george.mridun@hsw.com.au"))
        assertEquals("MC", initials("Mary Anne Citizen", "m@hsw.com.au"))
        assertEquals("S", initials("Sam", "sam@hsw.com.au"))
        assertEquals("SF", initials("", "store.fyshwick@hsw.com.au"))
        assertEquals("F", initials("  ", "fyshwick@hsw.com.au"))
        assertEquals("?", initials("", ""))
    }

    @Test fun roleLineSaysWhatThePersonIs() {
        assertEquals("Admin", roleLine(access(admin = true, ops = true, stores = listOf(a))))
        assertEquals("Manager", roleLine(access(area = true)))
        assertEquals("Operations, Fyshwick", roleLine(access(ops = true, stores = listOf(a))))
        assertEquals("Fyshwick (manager), Belconnen", roleLine(access(stores = listOf(a, b), managerOf = setOf("a"))))
    }

    // The avatar showed "A" (from the role "Admin"): it comes from the full name, else the email, else the staff member on a store device.
    @Test fun avatarInitialsComeFromTheFullNameNotTheRole() {
        val admin = Access("george.mridun@hsw.com.au", "Admin", isOwner = false, isAdmin = true, isArea = false, isOps = false, stores = emptyList(), fullName = "George Mridun")
        assertEquals("GM", accountInitials(admin, null))
        assertEquals("George Mridun", accountName(admin, null))
        assertEquals("GM", accountInitials(admin.copy(fullName = ""), null))
        val store = Access("store.fyshwick@hsw.com.au", "", isOwner = false, isAdmin = false, isArea = false, isOps = false, stores = listOf(a), isStoreAccount = true)
        val sam = au.com.hsw.orders.data.StaffUnlocked("s1", "st1", "Sam Taylor", "a")
        assertEquals("ST", accountInitials(store, sam))
        assertEquals("Sam Taylor", accountName(store, sam))
    }
}
