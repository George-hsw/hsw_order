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
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.IOException

/** Only a clear answer from the server may stop the app. */
class AppVersionTest {
    private fun server(body: String, status: HttpStatusCode = HttpStatusCode.OK) = AppVersion(createSupabaseClient("https://proj.supabase.co", "anon") {
        httpEngine = MockEngine { respond(body, status, headersOf(HttpHeaders.ContentType, "application/json")) }
        install(Postgrest)
    })

    @Test fun olderThanTheMinimumIsTooOld() = runTest {
        assertEquals(true, server("17").tooOld(16))
        assertEquals(false, server("16").tooOld(16))
        assertEquals(false, server("0").tooOld(16))
    }

    @Test fun aServerWithoutTheFunctionDoesNotStopTheApp() = runTest {
        assertNull(server("""{"code":"PGRST202","message":"Could not find the function public.app_min_version"}""", HttpStatusCode.NotFound).tooOld(16))
        assertNull(server("oops").tooOld(16))
    }

    @Test fun offlineDoesNotStopTheApp() = runTest {
        val offline = AppVersion(createSupabaseClient("https://proj.supabase.co", "anon") {
            httpEngine = MockEngine { throw IOException("no network") }
            install(Postgrest)
        })
        assertNull(offline.tooOld(16))
    }
}
