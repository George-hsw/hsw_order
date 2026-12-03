package au.com.hsw.orders.data

import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.postgrest.Postgrest
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Loading the profile against a database without migration 095 (the live one today): asking for app_users.is_store_account fails with 42703,
 * and everyone loads exactly as before, as a personal login.
 */
class ProfileFallbackTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private val stores = """[{"id":"s1","name":"Fyshwick","code":"FYS","active":true}]"""
    private val people = """[{"user_id":"u1","email":"sam.lee@hsw.com.au","full_name":"Sam Lee","active":true,"is_admin":false,"sees_all_sales":false,"is_operations":false,"ai_enabled":false},
        {"user_id":"u2","email":"george.mridun@hsw.com.au","full_name":"George Mridun","active":true,"is_admin":true,"sees_all_sales":false,"is_operations":false,"ai_enabled":true}]"""

    /** A fake PostgREST: [storeColumn] answers the is_store_account read (status and body). */
    private fun repo(storeColumn: Pair<HttpStatusCode, String>) = ProfileRepository(createSupabaseClient("https://proj.supabase.co", "anon") {
        httpEngine = MockEngine { r ->
            val select = r.url.parameters["select"].orEmpty()
            when {
                select == "is_store_account" -> respond(storeColumn.second, storeColumn.first, json)
                r.url.encodedPath.endsWith("/stores") -> respond(stores, HttpStatusCode.OK, json)
                r.url.encodedPath.endsWith("/app_users") -> respond(people, HttpStatusCode.OK, json)
                r.url.encodedPath.endsWith("/store_members") -> respond("""[{"user_id":"u1","store_id":"s1","role":"manager"}]""", HttpStatusCode.OK, json)
                else -> respond("[]", HttpStatusCode.OK, json)
            }
        }
        install(Postgrest)
    })

    private val noColumn = HttpStatusCode.BadRequest to """{"code":"42703","details":null,"hint":null,"message":"column app_users.is_store_account does not exist"}"""

    @Test fun withoutTheColumnEveryoneLoadsAsBefore() = runTest {
        val a = repo(noColumn).load("sam.lee@hsw.com.au", "u1")
        assertFalse(a.isStoreAccount)
        assertEquals(listOf("Fyshwick"), a.stores.map { it.name })
        assertEquals("Sam Lee", a.displayName)
        assertEquals(setOf("s1"), a.managerOf)
        val admin = repo(noColumn).load("george.mridun@hsw.com.au", "u2")
        assertTrue(admin.isAdmin)
        assertFalse(admin.isStoreAccount)
        assertEquals("George Mridun", admin.fullName)
    }

    @Test fun aBodyColumnErrorIsTreatedTheSame() = runTest {
        val a = repo(HttpStatusCode.BadRequest to """{"code":"PGRST204","message":"Could not find the 'is_store_account' column"}""").load("sam.lee@hsw.com.au", "u1")
        assertFalse(a.isStoreAccount)
    }

    @Test fun withTheColumnAStoreLoginIsKnown() = runTest {
        val a = repo(HttpStatusCode.OK to """[{"is_store_account":true}]""").load("sam.lee@hsw.com.au", "u1")
        assertTrue(a.isStoreAccount)
        val b = repo(HttpStatusCode.OK to """[{"is_store_account":false}]""").load("sam.lee@hsw.com.au", "u1")
        assertFalse(b.isStoreAccount)
    }

    @Test fun anyOtherFailureIsNotHidden() = runTest {
        try {
            repo(HttpStatusCode.InternalServerError to """{"code":"XX000","message":"internal error"}""").load("sam.lee@hsw.com.au", "u1")
            fail("expected the load to fail")
        } catch (e: Exception) { assertTrue(e !is AssertionError) }
    }
}
