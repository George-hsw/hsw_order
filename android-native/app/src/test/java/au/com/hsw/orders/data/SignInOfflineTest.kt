package au.com.hsw.orders.data

import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.MemoryCodeVerifierCache
import io.github.jan.supabase.auth.MemorySessionManager
import io.github.jan.supabase.createSupabaseClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.net.UnknownHostException

/** Signing in without internet answers NoConnection; it used to throw, uncaught, and Android closed the app ("keeps stopping"). */
@OptIn(ExperimentalCoroutinesApi::class)
class SignInOfflineTest {
    // supabase-kt's Auth reaches for Dispatchers.Main, which a plain JVM test does not have.
    @Before fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun reset() = Dispatchers.resetMain()

    private fun repo(engine: MockEngine) = AuthRepository(createSupabaseClient("https://proj.supabase.co", "anon") {
        httpEngine = engine
        install(Auth) {
            sessionManager = MemorySessionManager()
            codeVerifierCache = MemoryCodeVerifierCache()
            autoLoadFromStorage = false
            alwaysAutoRefresh = false
            enableLifecycleCallbacks = false // it watches the app's lifecycle through Android's main looper, which a plain JVM test does not have
        }
    })

    @Test fun noInternetIsNoConnection() = runTest {
        val r = repo(MockEngine { throw UnknownHostException("proj.supabase.co") }).signIn("sam.lee@hsw.com.au", "x")
        assertEquals(SignInResult.NoConnection, r)
    }

    @Test fun aWrongPasswordIsStillWrong() = runTest {
        val r = repo(MockEngine {
            respond("""{"code":400,"error_code":"invalid_credentials","msg":"Invalid login credentials"}""", HttpStatusCode.BadRequest,
                headersOf(HttpHeaders.ContentType, "application/json"))
        }).signIn("sam.lee@hsw.com.au", "x")
        assertEquals(SignInResult.Wrong, r)
    }
}
