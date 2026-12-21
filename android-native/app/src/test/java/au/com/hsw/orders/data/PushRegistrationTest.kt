package au.com.hsw.orders.data

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushRegistrationTest {
    private class Fakes {
        var token: String? = "t1"
        var deleted = 0
        var serverUp = true
        var session: String? = "u1"
        val calls = mutableListOf<String>()
        val memory = object : PushMemory { override var user: String? = null; override var token: String? = null }
        val registration = PushRegistration(
            object : PushTokens {
                override suspend fun current() = token
                override suspend fun delete() { deleted++; token = null }
            },
            object : PushServer {
                override suspend fun register(token: String) = serverUp.also { calls += "register $token" }
                override suspend fun unregister(token: String) = serverUp.also { calls += "unregister $token" }
            },
            memory,
        ) { session }
    }

    @Test fun signingInRegistersTheToken() = runTest {
        val f = Fakes()
        f.registration.register("u1")
        assertEquals(listOf("register t1"), f.calls)
        assertTrue(f.registration.registered)
        assertEquals("t1", f.memory.token)
    }

    @Test fun noTokenNoRegistration() = runTest {
        val f = Fakes().apply { token = null }
        f.registration.register("u1")
        assertTrue(f.calls.isEmpty())
        assertFalse(f.registration.registered)
    }

    @Test fun signingOutTakesTheTokenOffBeforeTheSessionEndsThenDeletesIt() = runTest {
        val f = Fakes()
        f.registration.register("u1")
        f.registration.unregister()
        assertEquals(listOf("register t1", "unregister t1"), f.calls)
        assertEquals(1, f.deleted)
        assertFalse(f.registration.registered)
        assertNull(f.memory.token)
        f.registration.unregister() // the sign-out seen again once the session has gone: nothing more to do, and no new token is made
        assertEquals(2, f.calls.size)
        assertEquals(1, f.deleted)
    }

    @Test fun signedOutWithoutASessionOnlyDeletesTheToken() = runTest {
        val f = Fakes()
        f.registration.register("u1")
        f.session = null // the session ended elsewhere (expired, or signed out of every device)
        f.registration.unregister()
        assertEquals(listOf("register t1"), f.calls)
        assertEquals(1, f.deleted)
    }

    @Test fun aNewTokenReplacesTheOldOneWhileSignedIn() = runTest {
        val f = Fakes()
        f.registration.register("u1")
        f.registration.tokenChanged("t2")
        assertEquals(listOf("register t1", "register t2", "unregister t1"), f.calls)
        assertEquals("t2", f.memory.token)
    }

    @Test fun aNewTokenIsIgnoredWhenNotRegisteredOrSomeoneElseIsSignedIn() = runTest {
        val f = Fakes()
        f.registration.tokenChanged("t2") // before sign-in finished: sign-in registers it
        assertTrue(f.calls.isEmpty())
        f.registration.register("u1")
        f.session = "u2"
        f.registration.tokenChanged("t3")
        assertEquals(listOf("register t1"), f.calls)
    }

    @Test fun aServerWithoutTheFunctionsChangesNothingForThePhone() = runTest {
        val f = Fakes().apply { serverUp = false } // the database is not migrated yet: the calls answer false, nothing throws
        f.registration.register("u1")
        assertTrue(f.registration.registered)
        f.registration.unregister()
        assertEquals(1, f.deleted)
        assertFalse(f.registration.registered)
    }
}
