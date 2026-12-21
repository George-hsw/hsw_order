package au.com.hsw.orders.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.AppVersion
import au.com.hsw.orders.data.AuthRepository
import au.com.hsw.orders.data.Enrolment
import au.com.hsw.orders.data.MfaNeed
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.data.ProfileRepository
import au.com.hsw.orders.data.PushRegistrar
import au.com.hsw.orders.data.SignInResult
import au.com.hsw.orders.data.StaffSession
import au.com.hsw.orders.data.StaffLogins
import au.com.hsw.orders.data.StaffRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import io.github.jan.supabase.exceptions.HttpRequestException
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException
import javax.inject.Inject

/** Where the person is in signing in. The same order as the web app: password, then two-step, then the app. */
sealed interface Gate {
    data object Checking : Gate
    data object SignedOut : Gate
    data object MustChangePassword : Gate
    data class Mfa(val need: MfaNeed) : Gate
    data class Ready(val access: Access) : Gate
    data class Failed(val offline: Boolean) : Gate
}

@HiltViewModel
class AppViewModel @Inject constructor(
    private val auth: AuthRepository,
    private val profiles: ProfileRepository,
    private val reminders: GeorgeReminders,
    private val push: PushRegistrar,
    /** The staff session on a store device; dormant ([au.com.hsw.orders.data.StaffState.Off]) for every personal login. */
    val staff: StaffSession,
    private val staffAdmin: StaffRepository,
    private val version: AppVersion,
) : ViewModel() {
    /** Asks once whether the server has staff logins, for an admin or a store manager (see [StaffLogins]). */
    fun probeStaffLogins(storeId: String) {
        if (StaffLogins.available.value) return
        viewModelScope.launch { StaffLogins.available.value = staffAdmin.available(storeId) }
    }

    /** The server no longer works with this version: the app asks for the update and shows nothing else. */
    private val _updateNeeded = MutableStateFlow(false)
    val updateNeeded: StateFlow<Boolean> = _updateNeeded.asStateFlow()
    private var versionChecked = 0L

    /** Asked as the app opens, and on coming back to it after [VERSION_AGAIN_MS] (a store device can stay open for days), or at once while it is stopped. */
    fun checkVersion() {
        if (!_updateNeeded.value && System.currentTimeMillis() - versionChecked < VERSION_AGAIN_MS) return
        viewModelScope.launch { version.tooOld()?.let { versionChecked = System.currentTimeMillis(); _updateNeeded.value = it } }
    }

    private val _gate = MutableStateFlow<Gate>(Gate.Checking)
    val gate: StateFlow<Gate> = _gate.asStateFlow()

    /** Short messages for the toast (snackbar). */
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val _enrolment = MutableStateFlow<Enrolment?>(null)
    val enrolment: StateFlow<Enrolment?> = _enrolment.asStateFlow()
    private val _enrolFailed = MutableStateFlow(false)
    val enrolFailed: StateFlow<Boolean> = _enrolFailed.asStateFlow()

    init {
        viewModelScope.launch {
            auth.signedIn.collect {
                when (it) {
                    null -> _gate.value = Gate.Checking
                    false -> { _gate.value = Gate.SignedOut; staff.begin(storeDevice = false); reminders.clear(); runCatching { push.unregister() } } // nothing of theirs is notified after they sign out
                    true -> resolve()
                }
            }
        }
    }

    fun retry() { viewModelScope.launch { resolve() } }

    /** Works out the next step after sign-in: a new password, the two-step code, or the app. */
    private suspend fun resolve() {
        _gate.value = Gate.Checking
        val session = auth.session ?: return
        val userId = session.user?.id ?: return
        val email = session.user?.email.orEmpty()
        try {
            if (auth.mustChangePassword(userId)) { _gate.value = Gate.MustChangePassword; return }
            val need = auth.mfaNeed()
            if (need != null) { _gate.value = Gate.Mfa(need); if (need == MfaNeed.Enrol) beginEnrolment(); return }
            val access = profiles.load(email, userId)
            staff.begin(access.isStoreAccount) // a store login starts at the keypad; anyone else is unaffected
            _gate.value = Gate.Ready(access)
            // Push registers here, after two-step and before a store device is unlocked (the contract's order). Does nothing until push is set up.
            runCatching { push.register(userId) }
        } catch (e: Exception) {
            _gate.value = Gate.Failed(offline = e is IOException)
        }
    }

    fun signIn(email: String, password: String) = launchBusy {
        when (auth.signIn(email, password)) {
            SignInResult.Ok -> _idleOut.value = false
            SignInResult.TooManyAttempts -> say("Too many attempts. Wait a few minutes and try again.")
            SignInResult.Wrong -> say("That email or password is not right.")
            SignInResult.NoConnection -> say("Could not connect. Check the internet and try again.")
        }
    }

    fun changePassword(password: String, again: String) {
        if (password.length < MIN_PASSWORD) return say("Use at least $MIN_PASSWORD characters.")
        if (password != password.trim()) return say("Remove the spaces at the start or end.")
        if (password != again) return say("The two passwords are not the same.")
        launchBusy {
            try {
                val done = auth.changePassword(password)
                say(if (done) "Password saved. Sign in with your new password." else "Your password was saved, but we could not finish. Sign in with the new password.")
            } catch (e: Exception) {
                say(if (e.message?.contains(Regex("same|different", RegexOption.IGNORE_CASE)) == true) "Choose a password different from the temporary one." else "Could not save the password. Try again.")
            }
        }
    }

    /** Set when the person was signed out for being idle: the sign-in screen says why, until they sign in again. */
    private val _idleOut = MutableStateFlow(false)
    val idleOut: StateFlow<Boolean> = _idleOut.asStateFlow()

    /**
     * Two hours without a touch: signed out. The web calls supabase.auth.signOut() with no scope, which supabase-js treats as global, so the
     * person is signed out of every device, as there.
     */
    fun signOutIdle() {
        _idleOut.value = true
        viewModelScope.launch {
            runCatching { staff.signOut() } // a store device ends its staff session first
            runCatching { push.unregister() } // while the session still exists, so the server takes this phone off
            runCatching { auth.signOut(everywhere = true) }.onFailure { runCatching { auth.signOut() } } // offline: at least this phone
        }
    }

    /** This phone can receive a push (the build has a Firebase project): only then is the person asked to allow notifications at start. */
    val pushEnabled: Boolean get() = push.enabled

    val tourSeen: Boolean get() = auth.tourSeen
    fun markTourSeen() { viewModelScope.launch { auth.markTourSeen() } }

    fun signOut(everywhere: Boolean = false) = launchBusy {
        runCatching { staff.signOut() } // a store device: staff_lock while the login can still say so
        runCatching { push.unregister() } // before the session ends: afterwards the server would refuse it
        try { auth.signOut(everywhere) } catch (e: Exception) { say(if (everywhere) "Could not sign you out of the other devices. Try again." else "Could not sign out. Try again.") }
    }

    fun beginEnrolment() {
        _enrolment.value = null
        _enrolFailed.value = false
        viewModelScope.launch {
            val e = auth.startEnrolment()
            _enrolment.value = e
            _enrolFailed.value = e == null
        }
    }

    fun verify(code: String, need: MfaNeed) = launchBusy {
        val ok = auth.verifyCode(code, if (need == MfaNeed.Enrol) _enrolment.value?.factorId else null)
        if (!ok) { say("That code is not right. Codes change every 30 seconds: wait for a new one and try again."); return@launchBusy }
        say(if (need == MfaNeed.Enrol) "Two-step sign-in is set up." else "Signed in.")
        resolve()
    }

    fun say(message: String) { _messages.tryEmit(message) }

    private fun launchBusy(block: suspend () -> Unit) {
        if (_busy.value) return
        viewModelScope.launch {
            _busy.value = true
            // A failure no step expected (a dropped connection mid-way) becomes a message, never a closed app.
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) {
                say(if (e is IOException || e is HttpRequestException) "Could not connect. Check the internet and try again." else "Something went wrong. Try again.")
            } finally { _busy.value = false }
        }
    }

    companion object {
        const val MIN_PASSWORD = 10
        private const val VERSION_AGAIN_MS = 6 * 60 * 60_000L
    }
}
