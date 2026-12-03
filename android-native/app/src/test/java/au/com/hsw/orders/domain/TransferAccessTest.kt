package au.com.hsw.orders.domain

import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StoreRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Stock operations sends to a store goes to that store's manager; other store users do not get Stock transfers (as the web's sections.ts). */
class TransferAccessTest {
    private val stores = listOf(StoreRow("s1", "Artarmon"), StoreRow("s2", "Brookvale"))
    private fun person(managerOf: Set<String> = emptySet(), ops: Boolean = false) =
        Access("x@hsw.com.au", "X", isOwner = false, isAdmin = false, isArea = false, isOps = ops, stores = stores, managerOf = managerOf)

    private fun has(a: Access) = AreaId.Transfer in openableAreas(a.isAdmin, a.works, a.isOps, storeDevice = false, manages = a.inbox.isNotEmpty())

    @Test fun theManagerReceivesOnlyTheStoresTheyManage() {
        val manager = person(managerOf = setOf("s1"))
        assertEquals(listOf("s1"), manager.inbox.map { it.id })
        assertTrue(has(manager))
    }

    @Test fun storeStaffDoNot() {
        assertTrue(person().inbox.isEmpty())
        assertFalse(has(person()))
    }

    @Test fun operationsStillHaveTheAreaToSend() = assertTrue(has(person(ops = true)))
}
