package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.domain.IDLE_SIGNED_OUT
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.MfaNeed
import au.com.hsw.orders.ui.AppViewModel
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.MotionEnter

private const val SUPPORT = "support@hsw.com.au"

/** The page every pre-sign-in step sits on: the wordmark, then a card that settles in. */
@Composable
private fun AuthPage(content: @Composable () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { shown = true }
    Box(Modifier.fillMaxSize().background(HswColor.paper).safeDrawingPadding().verticalScroll(rememberScrollState())) {
        Column(Modifier.fillMaxWidth().padding(HswSize.spaceMd), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.padding(vertical = HswSize.spaceLg)) { HswLogo(width = 220.dp) }
            MotionEnter(visible = shown) {
                Column(
                    Modifier.fillMaxWidth().background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceLg),
                    verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
                ) { content() }
            }
        }
    }
}

@Composable
fun LoginScreen(vm: AppViewModel) {
    val busy by vm.busy.collectAsState()
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    val idleOut by vm.idleOut.collectAsState() // signed out for being left alone
    val go = { if (!busy && email.isNotBlank() && password.isNotEmpty()) vm.signIn(email, password) }
    AuthPage {
        Text("Sign in", style = MaterialTheme.typography.headlineMedium)
        if (idleOut) Note(IDLE_SIGNED_OUT, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        Muted("Use your email and password.")
        HswField("Email", email, { email = it }, keyboard = KeyboardType.Email, placeholder = "name@hsw.com.au")
        HswField("Password", password, { password = it }, password = true, imeAction = ImeAction.Done, onDone = go)
        HswButton(if (busy) "Signing in…" else "Sign in", go, Modifier.fillMaxWidth(), enabled = !busy)
        Muted("Unable to log in? Reach out to $SUPPORT.")
    }
}

@Composable
fun ChangePasswordScreen(vm: AppViewModel) {
    val busy by vm.busy.collectAsState()
    var password by rememberSaveable { mutableStateOf("") }
    var again by rememberSaveable { mutableStateOf("") }
    AuthPage {
        Text("Choose your password", style = MaterialTheme.typography.headlineMedium)
        Muted("You signed in with a temporary password. Choose your own to carry on. Use at least ${AppViewModel.MIN_PASSWORD} characters.")
        HswField("New password", password, { password = it }, password = true)
        HswField("New password again", again, { again = it }, password = true, imeAction = ImeAction.Done, onDone = { vm.changePassword(password, again) })
        HswButton(if (busy) "Saving…" else "Save and continue", { vm.changePassword(password, again) }, Modifier.fillMaxWidth(), enabled = !busy)
        HswButton("Sign out", { vm.signOut() }, Modifier.fillMaxWidth(), primary = false)
    }
}

/** The second step: the six-digit code from an authenticator app. First time, the person sets the app up here. */
@Composable
fun MfaScreen(vm: AppViewModel, need: MfaNeed) {
    val busy by vm.busy.collectAsState()
    val enrolment by vm.enrolment.collectAsState()
    val failed by vm.enrolFailed.collectAsState()
    val uris = LocalUriHandler.current
    var code by rememberSaveable { mutableStateOf("") }
    val six = code.length == 6
    AuthPage {
        if (need == MfaNeed.Enrol) {
            Text("Set up two-step sign-in", style = MaterialTheme.typography.headlineMedium)
            Muted("Your access needs a second step. Add this login to an authenticator app (Microsoft Authenticator, Google Authenticator or 1Password), then type the six-digit code it shows.")
            val e = enrolment
            when {
                failed -> Text("Could not start the set-up. Sign out and try again, or contact an admin.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
                e == null -> Muted("Getting your code ready…")
                else -> {
                    HswButton("Open in my authenticator app", { runCatching { uris.openUri(e.uri) } }, Modifier.fillMaxWidth())
                    Muted("Or add it by hand with this key:")
                    SelectionContainer { Text(e.secret, style = MaterialTheme.typography.titleMedium) }
                }
            }
        } else {
            Text("Enter your code", style = MaterialTheme.typography.headlineMedium)
            Muted("Open your authenticator app and type the six-digit code for Howards Storage World.")
        }
        if (need == MfaNeed.Challenge || enrolment != null) {
            HswField("Six-digit code", code, { code = it.filter(Char::isDigit).take(6) }, keyboard = KeyboardType.NumberPassword, placeholder = "123456", imeAction = ImeAction.Done, onDone = { if (six) vm.verify(code, need) })
            HswButton(if (busy) "Checking…" else if (need == MfaNeed.Enrol) "Turn on" else "Continue", { vm.verify(code, need); code = "" }, Modifier.fillMaxWidth(), enabled = !busy && six)
        }
        HswButton("Sign out", { vm.signOut() }, Modifier.fillMaxWidth(), primary = false)
    }
}
