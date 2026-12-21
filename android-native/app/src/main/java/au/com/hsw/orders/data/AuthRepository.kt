package au.com.hsw.orders.data

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.SignOutScope
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.mfa.FactorType
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.auth.user.UserSession
import io.github.jan.supabase.exceptions.HttpRequestException
import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import java.io.IOException
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton

enum class MfaNeed { Enrol, Challenge }

data class Enrolment(val factorId: String, val secret: String, val uri: String)

/** Sign-in outcomes the screens show in plain words. */
sealed interface SignInResult {
    data object Ok : SignInResult
    data object TooManyAttempts : SignInResult
    data object Wrong : SignInResult
    /** No internet, or the server could not be reached: nothing was checked, so the details may still be right. */
    data object NoConnection : SignInResult
}

/**
 * Signed in, signed out or still checking, only when that really changes. Each token refresh is a new
 * Authenticated status, and a failed refresh is reported too; neither may rebuild the app and send
 * the person back to Home, so a refresh failure is skipped and repeats are dropped.
 */
internal fun Flow<SessionStatus>.signedInChanges(): Flow<Boolean?> {
    val statuses = this
    return flow {
        var known = false // supabase-kt says Initializing again every time the app goes to the background; only the first one means "checking"
        statuses.collect {
            when (it) {
                is SessionStatus.Authenticated -> { known = true; emit(true) }
                is SessionStatus.NotAuthenticated -> { known = true; emit(false) }
                is SessionStatus.Initializing -> if (!known) emit(null)
                is SessionStatus.RefreshFailure -> Unit
            }
        }
    }.distinctUntilChanged()
}

@Singleton
class AuthRepository @Inject constructor(private val client: SupabaseClient) {
    private val auth get() = client.auth

    /** null = still checking, false = signed out, true = signed in. A token refresh changes nothing (see [signedInChanges]). */
    val signedIn: Flow<Boolean?> = auth.sessionStatus.signedInChanges()

    val session: UserSession? get() = auth.currentSessionOrNull()

    suspend fun signIn(email: String, password: String): SignInResult = try {
        auth.signInWith(Email) { this.email = email.trim().lowercase(); this.password = password }
        SignInResult.Ok
    } catch (e: RestException) {
        if (e.statusCode == 429) SignInResult.TooManyAttempts else SignInResult.Wrong
    } catch (e: HttpRequestException) {
        SignInResult.NoConnection // no internet or a timeout: before, this was not caught and closed the app
    } catch (e: IOException) {
        SignInResult.NoConnection
    }

    suspend fun signOut(everywhere: Boolean = false) = auth.signOut(if (everywhere) SignOutScope.GLOBAL else SignOutScope.LOCAL)

    /** The account has seen the tour (user_metadata.tour_seen), on this phone or any other device. */
    val tourSeen: Boolean get() = (auth.currentUserOrNull()?.userMetadata?.get("tour_seen") as? kotlinx.serialization.json.JsonPrimitive)?.content == "true"

    /** The account remembers the tour was seen, so a new phone or browser does not show it again (the web's updateUser({ data: { tour_seen: true } })). */
    suspend fun markTourSeen() { runCatching { auth.updateUser { data = kotlinx.serialization.json.buildJsonObject { put("tour_seen", kotlinx.serialization.json.JsonPrimitive(true)) } } } }

    /** A temporary password (a new login, or one an admin reset): true when this person must choose their own first. */
    suspend fun mustChangePassword(userId: String): Boolean =
        client.from("app_users").select(Columns.list("user_id", "must_change_password")) { filter { eq("user_id", userId) } }
            .decodeList<AppUser>().firstOrNull()?.mustChangePassword == true

    /** Saves the new password and marks the temporary one finished, then ends every session so they sign in again. Returns false if the flag could not be set. */
    suspend fun changePassword(password: String): Boolean {
        auth.updateUser { this.password = password }
        val done = runCatching { client.postgrest.rpc("password_changed").decodeAs<Boolean>() }.getOrDefault(false)
        auth.signOut(SignOutScope.GLOBAL)
        return done
    }

    /** Two-step sign-in: enrol, challenge, or nothing asked. An error (the setting is not installed yet) asks for nothing. */
    suspend fun mfaNeed(): MfaNeed? = when (runCatching { client.postgrest.rpc("mfa_needed").decodeAs<String>() }.getOrNull()) {
        "enrol" -> MfaNeed.Enrol
        "challenge" -> MfaNeed.Challenge
        else -> null
    }

    /** First time: a half-finished earlier attempt is removed first, so there is never a pile of unused ones. */
    suspend fun startEnrolment(): Enrolment? = runCatching {
        auth.mfa.retrieveFactorsForCurrentUser().filter { !it.isVerified }.forEach { auth.mfa.unenroll(it.id) }
        val r = auth.mfa.enroll(FactorType.TOTP, friendlyName = "HSW Orders ${LocalDate.now()}")
        Enrolment(r.id, r.data.secret, r.data.uri)
    }.getOrNull()

    /** Verifies a six-digit code. For a challenge the factor is looked up; for enrolment pass the new factor's id. */
    suspend fun verifyCode(code: String, factorId: String?): Boolean = runCatching {
        val id = factorId ?: auth.mfa.retrieveFactorsForCurrentUser().firstOrNull { it.factorType == "totp" && it.isVerified }?.id
        if (id == null) return@runCatching false
        auth.mfa.createChallengeAndVerify(id, code)
        auth.refreshCurrentSession() // the new sign-in level is in the next token
        true
    }.getOrDefault(false)
}
