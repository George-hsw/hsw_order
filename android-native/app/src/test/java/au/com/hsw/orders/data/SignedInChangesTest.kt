package au.com.hsw.orders.data

import io.github.jan.supabase.auth.status.RefreshFailureCause
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.auth.user.UserSession
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(kotlin.time.ExperimentalTime::class)
class SignedInChangesTest {
    private fun session(token: String) = SessionStatus.Authenticated(UserSession(accessToken = token, refreshToken = "r", expiresIn = 3600, tokenType = "bearer", user = null))

    @Test fun aTokenRefreshDoesNotSignInAgain() = runTest {
        val seen = flowOf(SessionStatus.Initializing, session("a"), session("b"), session("c")).signedInChanges().toList()
        assertEquals(listOf(null, true), seen)
    }

    @Test fun aFailedRefreshKeepsThePersonSignedIn() = runTest {
        val seen = flowOf(session("a"), SessionStatus.RefreshFailure(RefreshFailureCause.NetworkError(Exception("offline"))), session("b")).signedInChanges().toList()
        assertEquals(listOf(true), seen)
    }

    @Test fun signingOutAndInAgainIsSeen() = runTest {
        val seen = flowOf(session("a"), SessionStatus.NotAuthenticated(isSignOut = true), SessionStatus.NotAuthenticated(), session("b")).signedInChanges().toList()
        assertEquals(listOf(true, false, true), seen)
    }

    @Test fun goingToTheBackgroundDoesNotStartOver() = runTest {
        // supabase-kt: Initializing when the app stops, Authenticated again when it comes back (a photo picker, switching apps).
        val seen = flowOf(SessionStatus.Initializing, session("a"), SessionStatus.Initializing, session("a")).signedInChanges().toList()
        assertEquals(listOf(null, true), seen)
    }
}
