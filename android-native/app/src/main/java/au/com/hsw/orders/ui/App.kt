package au.com.hsw.orders.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import android.Manifest
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.rememberTransition
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.rememberCoroutineScope
import au.com.hsw.orders.domain.AREAS
import au.com.hsw.orders.domain.labelFor
import au.com.hsw.orders.ui.theme.LocalNavScope
import au.com.hsw.orders.ui.theme.LocalSharedScope
import au.com.hsw.orders.ui.theme.ShellMotion
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBars
import au.com.hsw.orders.domain.BUILT_AREAS
import au.com.hsw.orders.domain.visibleAreas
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
import androidx.compose.ui.platform.LocalContext
import android.os.Build
import au.com.hsw.orders.data.DeepLinks
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.domain.allowedTarget
import au.com.hsw.orders.domain.openableAreas
import au.com.hsw.orders.domain.storeDeviceTarget
import au.com.hsw.orders.domain.twoHourSignOut
import au.com.hsw.orders.data.StaffLogins
import au.com.hsw.orders.data.StaffSession
import au.com.hsw.orders.data.StaffState
import au.com.hsw.orders.data.StaffUnlocked
import au.com.hsw.orders.ui.screens.ConfirmDialog
import au.com.hsw.orders.ui.screens.StaffDialog
import au.com.hsw.orders.ui.screens.StaffLockScreen
import androidx.compose.runtime.key
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LifecycleResumeEffect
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
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import au.com.hsw.orders.data.ADMIN_EMAIL
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.ui.components.MessageState
import au.com.hsw.orders.ui.screens.ChangePasswordScreen
import au.com.hsw.orders.ui.screens.AdminArea
import au.com.hsw.orders.ui.screens.GeorgeLayer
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
import au.com.hsw.orders.ui.screens.LoginScreen
import au.com.hsw.orders.ui.screens.StartingState
import au.com.hsw.orders.ui.screens.MfaScreen
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.rememberReducedMotion

@Composable
fun App(vm: AppViewModel = hiltViewModel()) {
    val gate by vm.gate.collectAsState()
    val updateNeeded by vm.updateNeeded.collectAsState()
    LifecycleResumeEffect(vm) { vm.checkVersion(); onPauseOrDispose {} }
    val reduced = rememberReducedMotion()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }

    Box(Modifier.fillMaxSize().background(HswColor.paper)) {
        if (updateNeeded) { UpdateNeeded(); return@Box }
        // Each step of signing in cross-fades into the next; with animations off it is a quick fade.
        AnimatedContent(
            targetState = gate,
            contentKey = { it::class }, // a new step fades in; the same step updating does not
            transitionSpec = { fadeIn(if (reduced) Motion.reducedFade() else Motion.glide()) togetherWith fadeOut(Motion.reducedFade()) },
            label = "gate",
        ) { shown ->
            when (val g = shown) { // the step this slot shows, so the step fading out never draws the next one (a second Shell)
                Gate.Checking -> StartingState()
                Gate.SignedOut -> LoginScreen(vm)
                Gate.MustChangePassword -> ChangePasswordScreen(vm)
                is Gate.Mfa -> MfaScreen(vm, g.need)
                is Gate.Failed -> MessageState(
                    title = if (g.offline) "You're offline" else "Something went wrong",
                    detail = if (g.offline) "Check your connection, then try again." else "We could not load your account. Try again.",
                    onRetry = vm::retry,
                )
                is Gate.Ready -> when {
                    g.access.noAccess -> NoAccess(vm)
                    g.access.isStoreAccount -> StoreDevice(vm, g.access, onMessage = { m -> vm.say(m) })
                    else -> Shell(vm, g.access, onMessage = { m -> vm.say(m) })
                }
            }
        }
        LaunchOverlay() // the wordmark settling into place as the splash screen leaves (cold start only)
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).safeDrawingPadding()) { data ->
            // Each message slides up a short way as it fades in (the host's own fade), with the glide spring; only the fade under Reduce Motion.
            val rise = remember(data) { Animatable(if (reduced) 1f else 0f) }
            LaunchedEffect(data) { rise.animateTo(1f, Motion.glide()) }
            Snackbar(
                data, Modifier.graphicsLayer { translationY = (1f - rise.value) * 24.dp.toPx() },
                containerColor = HswColor.ink, contentColor = HswColor.paper2, shape = androidx.compose.material3.MaterialTheme.shapes.small,
            )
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

/**
 * A store's shared login on a store device (migration 095): the keypad until a staff member unlocks with their ID and passcode, then the app
 * with only Customer order, Labels, Stock take and Price check, until it locks again (Switch staff, 5 minutes without use, or the server ending
 * the session). Locking takes the app off the screen, so every area starts again (the quote on screen is cleared; its draft is kept).
 */
@Composable
private fun StoreDevice(vm: AppViewModel, access: Access, onMessage: (String) -> Unit) {
    val state by vm.staff.state.collectAsState()
    // No two-hour sign-out here (twoHourSignOut): the store device stays signed in, and the staff on it lock after 5 minutes.
    StaffWatch(vm.staff)
    when (val s = state) {
        is StaffState.Unlocked -> key(s.staff.sessionId) { Shell(vm, access, onMessage, staff = s.staff) }
        is StaffState.Locked -> StaffLockScreen(access, s.message, needsTwoStep = vm::retry, onSignOut = { vm.signOut() })
        StaffState.Off -> StartingState()
    }
}

/** Keeps the staff session alive while the screen is used, and locks it after 5 minutes without a touch (checked again on coming back). */
@Composable
private fun StaffWatch(staff: StaffSession) {
    LaunchedEffect(staff) { IdleTouches.events.collect { staff.used() } }
    LaunchedEffect(staff) { while (true) { delay(15_000L); staff.checkIdle() } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) staff.checkIdle() }
        lifecycle.addObserver(o)
        onDispose { lifecycle.removeObserver(o) }
    }
}

/**
 * The signed-in app: Home (its bar with the wordmark, the store and the date) and each area under its own bar, with the bell and the account on both.
 * [staff] is the staff member who unlocked a store device; the shell then offers only the four areas, with no bell, tour or George.
 */
@Composable
private fun Shell(vm: AppViewModel, access: Access, onMessage: (String) -> Unit, staff: StaffUnlocked? = null) {
    val storeDevice = access.isStoreAccount
    val openable = remember(access) { openableAreas(access.isAdmin, access.works, access.isOps, storeDevice, access.inbox.isNotEmpty()) }
    /** A store device opens only its four areas; anyone else opens what they always could (unchanged). */
    fun mayOpen(a: AreaId?) = a == null || (if (storeDevice || a == AreaId.Transfer) a in openable else true)
    var open by rememberSaveable { mutableStateOf<AreaId?>(null) } // kept when the display size or the screen turns
    var jump by remember { mutableStateOf<OrderJump?>(null) } // set when another screen sends someone to order an item
    var quoteSeed by remember { mutableStateOf<List<QuoteLine>?>(null) } // lines Price check starts a quote with
    var salesStart by remember { mutableStateOf<SalesStart?>(null) } // an item Price check sends to Sales
    var start by remember { mutableStateOf<String?>(null) } // the tab an area opens on (a web view name), when the bell or the tour sends someone there
    var visit by remember { mutableIntStateOf(0) } // changes to open an area afresh on that tab
    fun goHome() { open = null; jump = null; quoteSeed = null; salesStart = null; start = null }
    val reduced = rememberReducedMotion()
    val nav = remember { SeekableTransitionState(Screen(open, visit)) }
    val scope = rememberCoroutineScope()
    // Back from an area: the swipe shrinks the area toward its tile as it goes; letting go goes Home, cancelling settles it back.
    PredictiveBackHandler(enabled = open != null) { progress ->
        val home = Screen(null, visit)
        try {
            progress.collect { e -> if (!reduced) nav.seekTo(e.progress.coerceIn(0f, 1f), home) }
            goHome()
        } catch (e: CancellationException) {
            scope.launch { nav.animateTo(Screen(open, visit, jump, quoteSeed, salesStart, start)) }
            throw e
        }
    }
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    /** Straight to a tab by its web view name, opening its area afresh there (the web's setView / goTab). An area this person may not open goes Home. */
    fun goView(view: String, j: OrderJump? = null) {
        if (!mayOpen(areaOfView(view))) { goHome(); return }
        open = areaOfView(view); start = view; jump = j; quoteSeed = null; salesStart = null; visit++
    }

    // The bell: what needs attention, for people with a store and for operations (as the web's shell shows it).
    val notices: NoticesViewModel = hiltViewModel()
    val noticeState by notices.state.collectAsState()
    val bell = !storeDevice && (access.stores.isNotEmpty() || access.isOps) // a store device cannot reach what the bell reads (HSW03)
    LaunchedEffect(access) { if (bell) notices.start(access) else notices.clear() }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(access) { if (bell) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { delay(5 * 60_000L); notices.reload() } } } // every five minutes while on screen
    var wasOpen by remember { mutableStateOf(open) }
    LaunchedEffect(open) { if (bell && open == null && wasOpen != null) notices.reloadIfStale(); wasOpen = open } // back Home, after saving something, the bell looks again (at most every half minute)
    // A notice's button: straight to the screen, and for the Order tab to the vendor and filter.
    fun goTarget(t: Target) {
        val j = if (t.view == "order" && t.vendor != null) OrderJump(t.storeId ?: access.stores.firstOrNull()?.id ?: "", t.vendor, "", when (t.show) { "low" -> Show.Low; "new" -> Show.New; "promo" -> Show.Promo; else -> null }) else null
        if (t.view == "labels" && t.storeId != null) prefs.edit().putString(au.com.hsw.orders.ui.screens.STORE_KEY, t.storeId).apply() // Labels opens on the store last used
        // Order, Promo and Sales are for a store's manager: a notice pointing there takes store staff to Documents instead
        goView(if (AreaId.Order !in openable && (t.view == "order" || t.view == "orders" || t.view == "promo" || t.view == "sales")) "docs" else t.view, j)
    }

    // Signed out after two hours with no touch, warned five minutes before (the web's useIdleSignOut). Coming back to the app checks at once.
    if (twoHourSignOut(storeDevice)) IdleWatch(prefs, onWarn = { m -> onMessage(idleWarning(m)) }, onExpired = { vm.signOutIdle() }) // never on a store device

    // The tour, once per account: the account remembers it, and this phone keeps its own copy.
    val tourKey = tourKey(access.email)
    val seenOnAccount = remember { vm.tourSeen }
    val seenOnDevice = remember { prefs.getString(tourKey, null) == "1" }
    var tour by rememberSaveable { mutableStateOf(!storeDevice && !(seenOnAccount || seenOnDevice)) } // the tour shows areas a store device does not have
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
        if (openable.isEmpty()) return@LaunchedEffect // still finding out what this person may open
        DeepLinks.consume()
        val mine = access.stores.map { it.id }.toSet()
        // On a store device a tap that points outside the four areas opens Home instead.
        if (storeDevice) storeDeviceTarget(t, mine)?.let(::goTarget) ?: goHome()
        else allowedTarget(t, openable, mine)?.let(::goTarget)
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

    // The account sheet (the top bar's initials) and the sign-out-everywhere confirmation it opens.
    var account by remember { mutableStateOf(false) }
    var everywhere by remember { mutableStateOf(false) }
    var staffLogins by remember { mutableStateOf(false) } // a store manager's staff logins for their store's shared device
    var signOutDevice by remember { mutableStateOf(false) } // a store device asks before signing its login out
    var signOutAsk by remember { mutableStateOf(false) } // so does everyone else
    // Managing staff logins is offered only once the server has them: asked once, for an admin or a store manager.
    val staffOn by StaffLogins.available.collectAsState()
    LaunchedEffect(access) {
        if (!storeDevice && (access.isAdmin || access.managerOf.isNotEmpty())) (access.managerOf.firstOrNull() ?: access.stores.firstOrNull()?.id)?.let(vm::probeStaffLogins)
    }
    val actions: @Composable RowScope.() -> Unit = {
        if (bell) NoticesBell(noticeState, onHide = notices::hide, onDone = notices::done, onGo = ::goTarget, onReload = notices::reload)
        AccountButton(access, staff) { account = true }
    }
    LaunchedEffect(open) { if (!mayOpen(open)) goHome() } // a store device never shows an area outside its four

    // Home and the areas: the tile grows into its area and shrinks back on back; a back swipe drives that as it goes (predictive back).
    val screen = Screen(open, visit, jump, quoteSeed, salesStart, start)
    LaunchedEffect(screen) { if (nav.targetState != screen || nav.currentState != screen) nav.animateTo(screen) }
    var homeSeen by rememberSaveable { mutableStateOf(false) }

    // One bar at the bottom of every screen (Home, the scanner, the main areas), under everything else; it steps aside for the keyboard.
    val barAreas = remember(access) { visibleAreas(access.isAdmin, access.works, access.isOps, storeDevice, access.inbox.isNotEmpty()).filter { it.id in BUILT_AREAS } }
    fun pick(id: AreaId) { prefs.edit().putString(lastKey, id.key).apply(); last = id; jump = null; quoteSeed = null; salesStart = null; start = null; open = id }
    @OptIn(ExperimentalLayoutApi::class)
    val bottomBar = barAreas.size > 1 && !WindowInsets.isImeVisible
    Column(Modifier.fillMaxSize()) {
    Box(Modifier.weight(1f).then(if (bottomBar) Modifier.consumeWindowInsets(WindowInsets.navigationBars) else Modifier)) {
    GeorgeLayer(access, onMessage) {
        SharedTransitionLayout {
            rememberTransition(nav, label = "area").AnimatedContent(
                contentKey = { it.area to it.visit }, // a new area, or the same one opened afresh on a tab
                transitionSpec = {
                    (if (reduced) fadeIn(Motion.reducedFade()) togetherWith fadeOut(Motion.reducedFade())
                    else fadeIn(ShellMotion.enter()) togetherWith fadeOut(ShellMotion.move())).using(null)
                },
            ) { s -> // the screen this slot shows, so one leaving never draws the next one's state
                CompositionLocalProvider(LocalSharedScope provides this@SharedTransitionLayout, LocalNavScope provides this) {
                    val area = s.area
                    if (area == null) {
                        val stagger = remember { !homeSeen }
                        LaunchedEffect(Unit) { homeSeen = true }
                        HomePage(access, last, stagger, actions,
                            leaveLabel = if (storeDevice) "Switch staff" else "Sign out", onLeave = { if (storeDevice) vm.staff.lock() else signOutAsk = true },
                            name = staff?.name?.takeIf { it.isNotBlank() } ?: access.fullName, notices = if (bell) noticeState.shown else emptyList(), onGo = ::goTarget,
                            onPick = { id -> prefs.edit().putString(lastKey, id.key).apply(); last = id; jump = null; quoteSeed = null; salesStart = null; open = id })
                    } else {
                        AreaPage(area, AREAS.firstOrNull { it.id == area }?.labelFor(access.isOps).orEmpty(), onBack = ::goHome, actions = actions) {
                            if (mayOpen(area)) AreaContent(s, area, access, onMessage, go = { a, j, q, st -> if (mayOpen(a)) { jump = j; quoteSeed = q; salesStart = st; open = a } else goHome() })
                        }
                    }
                }
            }
        }
    }
    }
    if (bottomBar) AppBottomBar(barAreas, access.isOps, open, onHome = ::goHome, onPick = { id -> if (open != id) pick(id) })
    }
    if (account) AccountSheet(
        access, onDismiss = { account = false },
        onTour = if (access.works && !storeDevice) ({ tour = true }) else null,
        onSignOutEverywhere = { everywhere = true },
        onSignOut = { if (storeDevice) signOutDevice = true else signOutAsk = true },
        staff = staff,
        onSwitchStaff = if (storeDevice) ({ vm.staff.lock() }) else null,
        onStaffLogins = if (staffOn && !storeDevice && !access.isAdmin && access.managerOf.isNotEmpty()) ({ staffLogins = true }) else null,
    )
    if (signOutAsk) ConfirmDialog(
        "Sign out?", "You will need your email and password to sign in again.", "Sign out",
        onConfirm = { vm.signOut() }, onDismiss = { signOutAsk = false },
    )
    if (signOutDevice) ConfirmDialog(
        "Sign this device out?", "The store login will need its email, password and two-step code to sign in again.", "Sign out",
        onConfirm = { vm.signOut() }, onDismiss = { signOutDevice = false },
    )
    if (staffLogins) StaffDialog(access.stores.filter { it.id in access.managerOf }, onClose = { staffLogins = false }, onMessage = onMessage)
    if (everywhere) SignOutEverywhereDialog(onConfirm = { everywhere = false; vm.signOut(everywhere = true) }, onDismiss = { everywhere = false })
    if (tour && access.works && !storeDevice) TourLayer(
        isAdmin = access.isAdmin, manager = access.stores.isNotEmpty() || access.isAdmin, orders = access.inbox.isNotEmpty(),
        ops = access.isOps, george = au.com.hsw.orders.data.GeorgeBridge.available.value,
        onShow = { v -> if (v == null) goHome() else if (!(open == areaOfView(v) && start == v)) goView(v) },
        onClose = { tour = false; if (!seenOnAccount) markSeen() },
    )
}

/** What Home and each area show; [s] is the screen this slot was opened with. */
private data class Screen(
    val area: AreaId? = null, val visit: Int = 0, val jump: OrderJump? = null, val quoteSeed: List<QuoteLine>? = null,
    val salesStart: SalesStart? = null, val start: String? = null,
)

/** The area under its bar. [go] moves to another area with what it should open on (an item to order, lines to quote, an item's sales). */
@Composable
private fun AreaContent(
    s: Screen, area: AreaId, access: Access, onMessage: (String) -> Unit,
    go: (AreaId, OrderJump?, List<QuoteLine>?, SalesStart?) -> Unit,
) {
    val ordering = !access.isStoreAccount && access.inbox.isNotEmpty() // Order and Sales: a store's manager or the admin, never a store device
    when (area) {
        // On a store device Price check has no Order this item or How it has sold here: both lead outside the four areas.
        AreaId.Price -> PriceCheckScreen(
            access, onMessage, onQuote = { l -> go(AreaId.Quote, null, l, null) },
            onOrder = if (ordering) ({ j -> go(AreaId.Order, j, null, null) }) else null,
            onSales = if (ordering) ({ st -> go(AreaId.Sales, null, null, st) }) else null,
        )
        AreaId.Quote -> QuoteArea(access, s.quoteSeed, onMessage, s.start)
        AreaId.Order -> OrderArea(access.copy(stores = access.inbox), s.jump, onMessage, s.start) // the stores this person orders for
        AreaId.StockTake -> StockTakeArea(access, onMessage, s.start)
        AreaId.Labels -> Scoped(AreaId.Labels) { LabelsScreen(access, onMessage, vm = hiltViewModel()) }
        AreaId.Transfer -> Scoped(AreaId.Transfer) { TransferArea(access, onMessage, s.start) }
        AreaId.Sales -> Scoped(AreaId.Sales, s.salesStart) { SalesArea(access.copy(stores = access.inbox), s.salesStart, onOrder = if (ordering) ({ j -> go(AreaId.Order, j, null, null) }) else null, onMessage = onMessage) }
        AreaId.Admin -> Scoped(AreaId.Admin) { AdminArea(access, onMessage, s.start) }
    }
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
    // Opening the app counts as activity, and it must be written down before the first check: the check below runs as soon as this is on screen, and
    // reading the old last-active time (left from before the update, or from the last session) would sign the person out two seconds after signing in.
    val state = remember { val now = System.currentTimeMillis(); prefs.edit().putLong(IDLE_KEY, now).apply(); IdleState().also { it.lastWrite = now } }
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
