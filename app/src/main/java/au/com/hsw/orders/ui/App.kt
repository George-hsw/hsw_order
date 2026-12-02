package au.com.hsw.orders.ui

import android.content.Context
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import au.com.hsw.orders.data.ADMIN_EMAIL
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.MessageState
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.screens.ChangePasswordScreen
import au.com.hsw.orders.ui.screens.HomeScreen
import au.com.hsw.orders.ui.screens.LabelsScreen
import au.com.hsw.orders.ui.screens.OrderArea
import au.com.hsw.orders.ui.screens.OrderJump
import au.com.hsw.orders.ui.screens.SalesArea
import au.com.hsw.orders.ui.screens.SalesStart
import au.com.hsw.orders.ui.screens.PriceCheckScreen
import au.com.hsw.orders.ui.screens.Scoped
import au.com.hsw.orders.ui.screens.QuoteArea
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.ui.screens.StockTakeArea
import au.com.hsw.orders.ui.screens.TransferArea
import androidx.activity.compose.BackHandler
import au.com.hsw.orders.ui.screens.LoginScreen
import au.com.hsw.orders.ui.screens.MfaScreen
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.rememberReducedMotion

@Composable
fun App(vm: AppViewModel = hiltViewModel()) {
    val gate by vm.gate.collectAsState()
    val reduced = rememberReducedMotion()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }

    Box(Modifier.fillMaxSize().background(HswColor.paper)) {
        // Each step of signing in cross-fades into the next; with animations off it is a quick fade.
        AnimatedContent(
            targetState = gate::class,
            transitionSpec = { fadeIn(if (reduced) Motion.reducedFade() else Motion.glide()) togetherWith fadeOut(Motion.reducedFade()) },
            label = "gate",
        ) {
            when (val g = gate) {
                Gate.Checking -> LoadingState()
                Gate.SignedOut -> LoginScreen(vm)
                Gate.MustChangePassword -> ChangePasswordScreen(vm)
                is Gate.Mfa -> MfaScreen(vm, g.need)
                is Gate.Failed -> MessageState(
                    title = if (g.offline) "You're offline" else "Something went wrong",
                    detail = if (g.offline) "Check your connection, then try again." else "We could not load your account. Try again.",
                    onRetry = vm::retry,
                )
                is Gate.Ready -> if (g.access.noAccess) NoAccess(vm) else Shell(vm, g.access, onMessage = { m -> vm.say(m) })
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).safeDrawingPadding()) { data ->
            Snackbar(data, containerColor = HswColor.ink, contentColor = HswColor.paper2, shape = androidx.compose.material3.MaterialTheme.shapes.small)
        }
    }
}

@Composable
private fun NoAccess(vm: AppViewModel) {
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(HswSize.spaceLg)) {
        Text("This email is not linked to an active store. Ask the admin ($ADMIN_EMAIL).", color = HswColor.error)
        TextButton(onClick = { vm.signOut() }) { Text("Sign out", color = HswColor.ink) }
    }
}

/** The signed-in app: the top bar with the wordmark and who you are, and Home under it. */
@Composable
private fun Shell(vm: AppViewModel, access: Access, onMessage: (String) -> Unit) {
    var open by remember { mutableStateOf<AreaId?>(null) }
    var jump by remember { mutableStateOf<OrderJump?>(null) } // set when another screen sends someone to order an item
    var quoteSeed by remember { mutableStateOf<List<QuoteLine>?>(null) } // lines Price check starts a quote with
    var salesStart by remember { mutableStateOf<SalesStart?>(null) } // an item Price check sends to Sales
    BackHandler(enabled = open != null) { open = null; jump = null; quoteSeed = null; salesStart = null }
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val lastKey = "last-area:${access.email}"
    var last by remember { mutableStateOf(AreaId.entries.firstOrNull { it.key == prefs.getString(lastKey, null) }) }

    Scaffold(
        containerColor = HswColor.paper,
        topBar = {
            Row(
                Modifier.fillMaxWidth().background(HswColor.paper2).border(1.dp, HswColor.ink).statusBarsPadding().padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HswLogo(width = 110.dp)
                Column(Modifier.weight(1f).padding(horizontal = HswSize.spaceSm)) {
                    Text(access.displayName, style = androidx.compose.material3.MaterialTheme.typography.labelMedium, maxLines = 1)
                    Text(access.email, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 1)
                }
                if (open != null) TextButton(onClick = { open = null; jump = null; quoteSeed = null; salesStart = null }) { Text("Home", color = HswColor.link) }
                TextButton(onClick = { vm.signOut() }, modifier = Modifier.padding(0.dp)) { Text("Sign out", color = HswColor.link) }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding)) {
            when (open) {
                null -> HomeScreen(
                    access = access, last = last,
                    onPick = { id -> prefs.edit().putString(lastKey, id.key).apply(); last = id; jump = null; quoteSeed = null; salesStart = null; open = id },
                    onSignOutEverywhere = { vm.signOut(everywhere = true) },
                )
                AreaId.Price -> PriceCheckScreen(access, onMessage, onOrder = { j -> jump = j; open = AreaId.Order }, onQuote = { l -> quoteSeed = l; open = AreaId.Quote }, onSales = { st -> salesStart = st; open = AreaId.Sales })
                AreaId.Quote -> QuoteArea(access, quoteSeed, onMessage)
                AreaId.Order -> OrderArea(access, jump, onMessage)
                AreaId.StockTake -> StockTakeArea(access, onMessage)
                AreaId.Labels -> Scoped(AreaId.Labels) { LabelsScreen(access, onMessage, vm = hiltViewModel()) }
                AreaId.Transfer -> Scoped(AreaId.Transfer) { TransferArea(access, onMessage) }
                AreaId.Sales -> Scoped(AreaId.Sales, salesStart) { SalesArea(access, salesStart, onOrder = if (access.works) ({ j -> jump = j; open = AreaId.Order }) else null, onMessage = onMessage) }
                else -> open = null // an area that is not built is never offered, so this is not reached
            }
        }
    }
}
