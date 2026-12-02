package au.com.hsw.orders.ui

import android.Manifest
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalConfiguration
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
import au.com.hsw.orders.ui.screens.AdminArea
import au.com.hsw.orders.ui.screens.GeorgeLayer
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
    var open by rememberSaveable { mutableStateOf<AreaId?>(null) } // kept when the display size or the screen turns
    var jump by remember { mutableStateOf<OrderJump?>(null) } // set when another screen sends someone to order an item
    var quoteSeed by remember { mutableStateOf<List<QuoteLine>?>(null) } // lines Price check starts a quote with
    var salesStart by remember { mutableStateOf<SalesStart?>(null) } // an item Price check sends to Sales
    BackHandler(enabled = open != null) { open = null; jump = null; quoteSeed = null; salesStart = null }
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val lastKey = "last-area:${access.email}"
    var last by remember { mutableStateOf(AreaId.entries.firstOrNull { it.key == prefs.getString(lastKey, null) }) }

    // Usage log for the admin's Analytics tab: one sign-in per run of the app, and each screen opened. Areas with tabs record their own tab.
    LaunchedEffect(Unit) { Usage.startSession() }
    LaunchedEffect(open) { singleViewKey(open)?.let { Usage.track("tab_view", mapOf("tab" to it)); GeorgeBridge.setPage(it) } }
    // Where they signed in: once per run. The person is told what is recorded and can say no.
    var askPlace by remember { mutableStateOf(false) }
    val locate = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) Usage.recordPlace(context) else Usage.placeDenied() }
    LaunchedEffect(Unit) {
        when (Usage.placeStep(context, access.email)) {
            Usage.PlaceStep.Ask -> askPlace = true
            Usage.PlaceStep.Read -> Usage.recordPlace(context)
            Usage.PlaceStep.Nothing -> Unit
        }
    }
    if (askPlace) PlaceNotice(onShare = { askPlace = false; locate.launch(Manifest.permission.ACCESS_COARSE_LOCATION) }, onNotNow = { askPlace = false; Usage.placeDeclined(access.email) })

    GeorgeLayer(access, onMessage) { Scaffold(
        containerColor = HswColor.paper,
        topBar = {
            Row(
                // The web's .topbar: paper-2 with a hairline rule along the bottom only.
                Modifier.fillMaxWidth().background(HswColor.paper2)
                    .drawBehind { val y = size.height - 0.5.dp.toPx(); drawLine(HswColor.ink, Offset(0f, y), Offset(size.width, y), 1.dp.toPx()) }
                    .statusBarsPadding().padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HswLogo(width = 110.dp)
                // Who is signed in: the web hides the name and email at phone width (44rem and under), so only a wider screen shows them.
                Column(Modifier.weight(1f).padding(horizontal = HswSize.spaceSm), horizontalAlignment = Alignment.End) {
                    if (LocalConfiguration.current.screenWidthDp > PHONE_MAX_DP) {
                        Text(access.displayName, style = androidx.compose.material3.MaterialTheme.typography.labelMedium, maxLines = 1)
                        Text(access.email, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 1)
                    }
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
                AreaId.Admin -> Scoped(AreaId.Admin) { AdminArea(access, onMessage) }
                else -> open = null // an area that is not built is never offered, so this is not reached
            }
        }
    } }
}

/** The web's phone layout applies at 44rem (704 px) and narrower. */
private const val PHONE_MAX_DP = 704

/** The usage log's name for an area with no tabs of its own, as the web names its views ("home", "price" and so on). */
private fun singleViewKey(open: AreaId?): String? = when (open) {
    null -> "home"
    AreaId.Price -> "price"
    AreaId.Labels -> "labels"
    AreaId.Sales -> "sales"
    else -> null
}

/** The notice before the phone asks for its location (the web's "Share where you are signing in?"). */
@Composable
private fun PlaceNotice(onShare: () -> Unit, onNotNow: () -> Unit) {
    AlertDialog(
        onDismissRequest = onNotNow,
        title = { Text("Share where you are signing in?") },
        text = {
            Column {
                Text("HSW notes the place you sign in from, so your admin can spot a sign-in that is not you. It is recorded once each time you sign in, with the time, and only admins can see it.")
                Text("Your phone will ask you to allow it next. You can say no and carry on as normal.", Modifier.padding(top = HswSize.spaceSm))
            }
        },
        confirmButton = { TextButton(onClick = onShare) { Text("Share my location", color = HswColor.link) } },
        dismissButton = { TextButton(onClick = onNotNow) { Text("Not now", color = HswColor.ink) } },
        containerColor = HswColor.paper2,
    )
}
