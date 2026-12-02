package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.MfaNeed
import au.com.hsw.orders.domain.IDLE_SIGNED_OUT
import au.com.hsw.orders.ui.AppViewModel
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.MotionEnter

private const val SUPPORT = "support@hsw.com.au"

/**
 * The page every pre-sign-in step sits on, full screen like any Android sign-in: the wordmark in the upper part, the step's title and form below,
 * left-aligned on paper. It scrolls and keeps clear of the keyboard and the system bars, so the focused field and the button stay in view.
 */
@Composable
private fun AuthPage(title: String, content: @Composable ColumnScope.() -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { shown = true }
    Column(
        Modifier.fillMaxSize().background(HswColor.paper).safeDrawingPadding().verticalScroll(rememberScrollState())
            .padding(horizontal = HswSize.spaceLg),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 440.dp).fillMaxWidth()) {
            Spacer(Modifier.height(HswSize.space2xl))
            HswLogo(width = 176.dp)
            Spacer(Modifier.height(HswSize.spaceXl))
            MotionEnter(visible = shown) {
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.displaySmall)
                    content()
                }
            }
            Spacer(Modifier.height(HswSize.spaceLg))
        }
    }
}

@Composable
fun LoginScreen(vm: AppViewModel) {
    val busy by vm.busy.collectAsState()
    val idleOut by vm.idleOut.collectAsState() // signed out for being left alone
    LoginContent(busy, idleOut, onSignIn = vm::signIn)
}

/** Sign in: email and password (both offered to the phone's password manager), then the button. */
@Composable
fun LoginContent(busy: Boolean, idleOut: Boolean, onSignIn: (String, String) -> Unit) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    val go = { if (!busy && email.isNotBlank() && password.isNotEmpty()) onSignIn(email, password) }
    AuthPage("Sign in") {
        if (idleOut) Note(IDLE_SIGNED_OUT, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        HswField("Email", email, { email = it }, keyboard = KeyboardType.Email, placeholder = "name@hsw.com.au", contentType = ContentType.Username + ContentType.EmailAddress)
        HswField("Password", password, { password = it }, password = true, imeAction = ImeAction.Done, onDone = go, contentType = ContentType.Password)
        HswButton(if (busy) "Signing in…" else "Sign in", go, Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), enabled = !busy)
        SupportLine()
    }
}

/** "Unable to log in? Reach out to support@hsw.com.au", the web's help line, with the address opening the email app. */
@Composable
private fun SupportLine() {
    val uris = LocalUriHandler.current
    TextButton(
        onClick = { runCatching { uris.openUri("mailto:$SUPPORT") } },
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
    ) {
        Text(
            buildAnnotatedString {
                append("Unable to log in? Reach out to ")
                withStyle(SpanStyle(color = HswColor.link, fontWeight = FontWeight.SemiBold)) { append(SUPPORT) }
            },
            Modifier.fillMaxWidth(), color = HswColor.muted, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
fun ChangePasswordScreen(vm: AppViewModel) {
    val busy by vm.busy.collectAsState()
    ChangePasswordContent(busy, onSave = vm::changePassword, onSignOut = { vm.signOut() })
}

@Composable
fun ChangePasswordContent(busy: Boolean, onSave: (String, String) -> Unit, onSignOut: () -> Unit) {
    var password by rememberSaveable { mutableStateOf("") }
    var again by rememberSaveable { mutableStateOf("") }
    AuthPage("Choose your password") {
        Muted("You signed in with a temporary password. Choose your own to carry on. Use at least ${AppViewModel.MIN_PASSWORD} characters.")
        HswField("New password", password, { password = it }, password = true, contentType = ContentType.NewPassword)
        HswField("New password again", again, { again = it }, password = true, imeAction = ImeAction.Done, onDone = { onSave(password, again) }, contentType = ContentType.NewPassword)
        HswButton(if (busy) "Saving…" else "Save and continue", { onSave(password, again) }, Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), enabled = !busy)
        HswButton("Sign out", onSignOut, Modifier.fillMaxWidth(), primary = false)
    }
}

/** The second step: the six-digit code from an authenticator app. First time, the person sets the app up here. */
@Composable
fun MfaScreen(vm: AppViewModel, need: MfaNeed) {
    val busy by vm.busy.collectAsState()
    val enrolment by vm.enrolment.collectAsState()
    val failed by vm.enrolFailed.collectAsState()
    MfaContent(need, busy, enrolment?.uri, enrolment?.secret, failed, onVerify = { vm.verify(it, need) }, onSignOut = { vm.signOut() })
}

@Composable
fun MfaContent(need: MfaNeed, busy: Boolean, uri: String?, secret: String?, failed: Boolean, onVerify: (String) -> Unit, onSignOut: () -> Unit) {
    val uris = LocalUriHandler.current
    var code by rememberSaveable { mutableStateOf("") }
    val six = code.length == 6
    val ready = secret != null
    AuthPage(if (need == MfaNeed.Enrol) "Set up two-step sign-in" else "Enter your code") {
        if (need == MfaNeed.Enrol) {
            Muted("Your access needs a second step. Add this login to an authenticator app (Microsoft Authenticator, Google Authenticator or 1Password), then type the six-digit code it shows.")
            when {
                failed -> Note("Could not start the set-up. Sign out and try again, or contact an admin.", bad = true)
                !ready -> Muted("Getting your code ready…")
                else -> {
                    HswButton("Open in my authenticator app", { runCatching { uris.openUri(uri.orEmpty()) } }, Modifier.fillMaxWidth(), primary = false)
                    Muted("Or add it by hand with this key")
                    SelectionContainer { Text(secret.orEmpty(), style = MaterialTheme.typography.titleMedium) }
                }
            }
        } else {
            Muted("Open your authenticator app and type the six-digit code for Howards Storage World.")
        }
        if (need == MfaNeed.Challenge || ready) {
            HswField("Six-digit code", code, { code = it.filter(Char::isDigit).take(6) }, keyboard = KeyboardType.NumberPassword, placeholder = "123456", imeAction = ImeAction.Done, onDone = { if (six) onVerify(code) })
            HswButton(if (busy) "Checking…" else if (need == MfaNeed.Enrol) "Turn on" else "Continue", { onVerify(code); code = "" }, Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), enabled = !busy && six)
        }
        HswButton("Sign out", onSignOut, Modifier.fillMaxWidth(), primary = false)
    }
}
