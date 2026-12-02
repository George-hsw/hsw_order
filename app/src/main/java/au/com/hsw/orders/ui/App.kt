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
import android.os.Build
import au.com.hsw.orders.data.DeepLinks
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.domain.allowedTarget
import au.com.hsw.orders.domain.BUILT_AREAS
import au.com.hsw.orders.domain.visibleAreas
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import au.com.hsw.orders.domain.IdleStatus
import au.com.hsw.orders.domain.Target
import au.com.hsw.orders.domain.areaOfView
import au.com.hsw.orders.domain.idleMinutesLeft
import au.com.hsw.orders.domain.idleStatus
import au.com.hsw.orders.domain.idleWarning
import au.com.hsw.orders.domain.tourKey
import au.com.hsw.orders.ui.screens.NoticesBell
import au.com.hsw.orders.ui.screens.Show
import au.com.hsw.orders.ui.screens.TourLayer
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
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
            targetState = gate,
            contentKey = { it::class }, // a new step fades in; the same step updating does not
            transitionSpec = { fadeIn(if (reduced) Motion.reducedFade() else Motion.glide()) togetherWith fadeOut(Motion.reducedFade()) },
            label = "gate",
        ) { shown ->
            when (val g = shown) { // the step this slot shows, so the step fading out never draws the next one (a second Shell)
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
    var start by remember { mutableStateOf<String?>(null) } // the tab an area opens on (a web view name), when the bell or the tour sends someone there
    var visit by remember { mutableIntStateOf(0) } // changes to open an area afresh on that tab
    fun goHome() { open = null; jump = null; quoteSeed = null; salesStart = null; start = null }
    BackHandler(enabled = open != null) { goHome() }
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    /** Straight to a tab by its web view name, opening its area afresh there (the web's setView / goTab). */
    fun goView(view: String, j: OrderJump? = null) { open = areaOfView(view); start = view; jump = j; quoteSeed = null; salesStart = null; visit++ }

    // The bell: what needs attention, for people with a store and for operations (as the web's shell shows it).
    val notices: NoticesViewModel = hiltViewModel()
    val noticeState by notices.state.collectAsState()
    val bell = access.stores.isNotEmpty() || access.isOps
    LaunchedEffect(access) { if (bell) notices.start(access) else notices.clear() }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(access) { if (bell) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { delay(5 * 60_000L); notices.reload() } } } // every five minutes while on screen
    var wasOpen by remember { mutableStateOf(open) }
    LaunchedEffect(open) { if (bell && open == null && wasOpen != null) notices.reload(); wasOpen = open } // back Home, after saving something, the bell looks again
    // A notice's button: straight to the screen, and for the Order tab to the vendor and filter.
    fun goTarget(t: Target) {
        val j = if (t.view == "order" && t.vendor != null) OrderJump(t.storeId ?: access.stores.firstOrNull()?.id ?: "", t.vendor, "", when (t.show) { "low" -> Show.Low; "new" -> Show.New; else -> null }) else null
        goView(t.view, j)
    }

    // Signed out after two hours with no touch, warned five minutes before (the web's useIdleSignOut). Coming back to the app checks at once.
    IdleWatch(prefs, onWarn = { m -> onMessage(idleWarning(m)) }, onExpired = { vm.signOutIdle() })

    // The tour, once per account: the account remembers it, and this phone keeps its own copy.
    val tourKey = tourKey(access.email)
    val seenOnAccount = remember { vm.tourSeen }
    val seenOnDevice = remember { prefs.getString(tourKey, null) == "1" }
    var tour by rememberSaveable { mutableStateOf(!(seenOnAccount || seenOnDevice)) }
    fun markSeen() { prefs.edit().putString(tourKey, "1").apply(); vm.markTourSeen() }
    LaunchedEffect(Unit) { if (seenOnDevice && !seenOnAccount) markSeen() }
    val lastKey = "last-area:${access.email}"
    var last by remember { mutableStateOf(AreaId.entries.firstOrNull { it.key == prefs.getString(lastKey, null) }) }

    // Usage log for the admin's Analytics tab: one sign-in per run of the app, and each screen opened. Areas with tabs record their own tab.
    LaunchedEffect(Unit) { Usage.startSession() }
    LaunchedEffect(open) { singleViewKey(open)?.let { Usage.track("tab_view", mapOf("tab" to it)); GeorgeBridge.setPage(it) } }
    // Where they signed in: once per run, after the tour so the two never stack. The person is told what is recorded and can say no.
    var askPlace by remember { mutableStateOf(false) }
    val locate = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) Usage.recordPlace(context) else Usage.placeDenied() }
    LaunchedEffect(tour && access.works) {
        if (tour && access.works) return@LaunchedEffect
        when (Usage.placeStep(context, access.email)) {
            Usage.PlaceStep.Ask -> askPlace = true
            Usage.PlaceStep.Read -> Usage.recordPlace(context)
            Usage.PlaceStep.Nothing -> Unit
        }
    }
    // A tapped notification: straight to its screen, if this person may open it (an area they have, one of their stores).
    val tapped by DeepLinks.pending.collectAsState()
    LaunchedEffect(tapped, access) {
        val t = tapped ?: return@LaunchedEffect
        val areas = visibleAreas(access.isAdmin, access.works, access.isOps).map { it.id }.filter { it in BUILT_AREAS }.toSet()
        if (areas.isEmpty()) return@LaunchedEffect // still finding out what this person may open
        DeepLinks.consume()
        allowedTarget(t, areas, access.stores.map { it.id }.toSet())?.let(::goTarget)
    }
    // Allowing notifications: asked once per account at start, after the tour and the place question, and only when push works on this phone.
    val notify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(tour && access.works, askPlace) {
        if ((tour && access.works) || askPlace || !vm.pushEnabled || Build.VERSION.SDK_INT < 33 || GeorgeReminders.mayNotify(context)) return@LaunchedEffect
        val key = "push-asked:${access.email}"
        if (prefs.getBoolean(key, false)) return@LaunchedEffect
        prefs.edit().putBoolean(key, true).apply()
        notify.launch(Manifest.permission.POST_NOTIFICATIONS)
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
                if (open != null) TextButton(onClick = ::goHome) { Text("Home", color = HswColor.link) }
                if (bell) NoticesBell(noticeState, onHide = notices::hide, onDone = notices::done, onGo = ::goTarget, onReload = notices::reload)
                if (access.works) TextButton(onClick = { tour = true }, modifier = Modifier.size(HswSize.hit).semantics { contentDescription = "Take the tour" }, contentPadding = PaddingValues(0.dp)) {
                    Text("?", color = HswColor.ink2, fontWeight = FontWeight.Bold)
                }
                TextButton(onClick = { vm.signOut() }, modifier = Modifier.padding(0.dp)) { Text("Sign out", color = HswColor.link) }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding)) { key(open, visit) {
            when (open) {
                null -> HomeScreen(
                    access = access, last = last,
                    onPick = { id -> prefs.edit().putString(lastKey, id.key).apply(); last = id; jump = null; quoteSeed = null; salesStart = null; open = id },
                    onSignOutEverywhere = { vm.signOut(everywhere = true) },
                )
                AreaId.Price -> PriceCheckScreen(access, onMessage, onOrder = { j -> jump = j; open = AreaId.Order }, onQuote = { l -> quoteSeed = l; open = AreaId.Quote }, onSales = { st -> salesStart = st; open = AreaId.Sales })
                AreaId.Quote -> QuoteArea(access, quoteSeed, onMessage, start)
                AreaId.Order -> OrderArea(access, jump, onMessage, start)
                AreaId.StockTake -> StockTakeArea(access, onMessage, start)
                AreaId.Labels -> Scoped(AreaId.Labels) { LabelsScreen(access, onMessage, vm = hiltViewModel()) }
                AreaId.Transfer -> Scoped(AreaId.Transfer) { TransferArea(access, onMessage, start) }
                AreaId.Sales -> Scoped(AreaId.Sales, salesStart) { SalesArea(access, salesStart, onOrder = if (access.works) ({ j -> jump = j; open = AreaId.Order }) else null, onMessage = onMessage) }
                AreaId.Admin -> Scoped(AreaId.Admin) { AdminArea(access, onMessage, start) }
                else -> open = null // an area that is not built is never offered, so this is not reached
            }
        } }
    } }
    if (tour && access.works) TourLayer(
        isAdmin = access.isAdmin, manager = access.stores.isNotEmpty() || access.isAdmin,
        onShow = { v -> if (v == null) goHome() else if (!(open == areaOfView(v) && start == v)) goView(v) },
        onClose = { tour = false; if (!seenOnAccount) markSeen() },
    )
}

/**
 * Signs the person out after two hours with no touch on the app, warning five minutes before. The last touch is written down at most every
 * 15 seconds and checked every 30 seconds and whenever the app comes back to the screen, so a phone left asleep is checked as soon as it wakes.
 * As on the web, opening the app counts as activity.
 */
@Composable
private fun IdleWatch(prefs: android.content.SharedPreferences, onWarn: (Int) -> Unit, onExpired: () -> Unit) {
    val warn by rememberUpdatedState(onWarn)
    val expired by rememberUpdatedState(onExpired)
    val state = remember { IdleState() }
    fun read() = prefs.getLong(IDLE_KEY, 0L).takeIf { it > 0 } ?: System.currentTimeMillis()
    fun check() {
        val now = System.currentTimeMillis()
        when (idleStatus(read(), now)) {
            IdleStatus.Expired -> expired()
            IdleStatus.Warn -> if (!state.warned) { state.warned = true; warn(idleMinutesLeft(read(), now)) }
            IdleStatus.Active -> Unit
        }
    }
    LaunchedEffect(Unit) {
        val now = System.currentTimeMillis()
        prefs.edit().putLong(IDLE_KEY, now).apply(); state.lastWrite = now
        IdleTouches.events.collect {
            val t = System.currentTimeMillis()
            if (t - state.lastWrite >= 15_000L) { state.lastWrite = t; prefs.edit().putLong(IDLE_KEY, t).apply(); state.warned = false }
        }
    }
    LaunchedEffect(Unit) { while (true) { delay(30_000L); check() } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) check() }
        lifecycle.addObserver(o)
        onDispose { lifecycle.removeObserver(o) }
    }
}

private class IdleState { var lastWrite = 0L; var warned = false }

private const val IDLE_KEY = "hsw-orders-last-active"

/** Every touch or key on the app (MainActivity reports them), so the idle sign-out knows the phone is in use. */
object IdleTouches {
    private val _events = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<Unit> = _events
    fun touched() { _events.tryEmit(Unit) }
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
