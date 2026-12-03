package au.com.hsw.orders.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StaffUnlocked
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.ui.screens.HomeScreen
import au.com.hsw.orders.ui.theme.areaBounds
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.components.ICON_BACK
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// ---------- Words the shell shows about the person (pure, tested in ChromeTest) ----------

/** Home's title: the store's name for someone in one store, "All stores" for the admin, area managers and operations. */
fun homeTitle(access: Access): String = when {
    access.isAdmin || access.isArea || access.isOps -> "All stores"
    access.stores.size == 1 -> access.stores.first().name
    access.stores.size == 2 -> "${access.stores[0].name} and ${access.stores[1].name}"
    access.stores.isEmpty() -> "Home"
    else -> "${access.stores.size} stores"
}

/** Today, as the subtitle under Home's title: "Thursday 3 December". */
fun homeDate(today: LocalDate): String = today.format(DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.forLanguageTag("en-AU")))

/** Up to two initials for the account button, from the name, else from the email ("store.fyshwick@…" is "SF"). */
fun initials(displayName: String, email: String): String {
    val words = displayName.trim().split(Regex("\\s+")).filter { it.firstOrNull()?.isLetterOrDigit() == true }
    val from = if (words.isNotEmpty()) words else email.substringBefore('@').split('.', '_', '-', '+').filter { it.isNotEmpty() }
    return when (from.size) {
        0 -> "?"
        1 -> from[0].take(1).uppercase()
        else -> (from.first().take(1) + from.last().take(1)).uppercase()
    }
}

/** What this person is, for the account sheet: Admin, Manager (every store's sales), Operations, and the stores they belong to. */
fun roleLine(access: Access): String = buildList {
    if (access.isAdmin) add("Admin")
    if (access.isArea) add("Manager")
    if (access.isOps && !access.isAdmin) add("Operations")
    if (!access.isAdmin) access.stores.forEach { s -> add(if (s.id in access.managerOf) "${s.name} (manager)" else s.name) }
}.joinToString(", ")

// ---------- The top app bar ----------

/** The bar's colours: paper (the page) at rest, paper-2 once content scrolls under it, the same step the web's .topbar makes. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun barColors() = TopAppBarDefaults.topAppBarColors(
    containerColor = HswColor.paper, scrolledContainerColor = HswColor.paper2,
    navigationIconContentColor = HswColor.ink, titleContentColor = HswColor.ink, actionIconContentColor = HswColor.ink2,
)

/** A hairline along the bottom of the bar that shows only while content is under it. */
@Composable
private fun Modifier.underRule(on: Boolean): Modifier {
    val reduced = rememberReducedMotion()
    val a by animateFloatAsState(if (on) 1f else 0f, if (reduced) androidx.compose.animation.core.snap() else ShellMotion.move(HswDuration.durMicro), label = "rule")
    return drawWithContent {
        drawContent()
        if (a > 0f) drawRect(HswColor.rule, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()), alpha = a)
    }
}

/**
 * Home's bar: the wordmark at the left, the bell and the account on the right. The large title (the store) and the date sit at the top of Home's
 * page; once they scroll under the bar, the title folds into it ([folded]) and the bar takes the paper-2 surface and its hairline.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeTopBar(title: String, folded: Boolean, scroll: TopAppBarScrollBehavior?, actions: @Composable RowScope.() -> Unit) {
    val reduced = rememberReducedMotion()
    val shown by animateFloatAsState(if (folded) 1f else 0f, if (reduced) androidx.compose.animation.core.snap() else ShellMotion.move(HswDuration.durShort), label = "fold")
    TopAppBar(
        title = {
            Text(title, Modifier.graphicsLayer { alpha = shown; translationY = (1f - shown) * 6.dp.toPx() }, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        },
        navigationIcon = { HswLogo(width = 104.dp, modifier = Modifier.padding(start = HswSize.spaceSm, end = HswSize.spaceXs).launchTarget()) },
        actions = actions,
        expandedHeight = HswNative.bar,
        colors = barColors(),
        scrollBehavior = scroll,
        modifier = Modifier.underRule(folded),
    )
}

/** Home's large title, at the top of its page: the store in the page-title Light, and today's date under it. */
@Composable
fun HomeTitle(title: String, date: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.displaySmall)
        Text(date, style = MaterialTheme.typography.bodyLarge, color = HswColor.muted)
    }
}

/** An area's bar: back to Home, the area's name, then the bell and the account. Pinned; it takes the surface and hairline once content scrolls under. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AreaTopBar(title: String, onBack: () -> Unit, scroll: TopAppBarScrollBehavior?, actions: @Composable RowScope.() -> Unit) {
    TopAppBar(
        title = { Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = { IconButton(onClick = onBack) { LineIcon(ICON_BACK, HswColor.ink, description = "Home") } },
        actions = actions,
        expandedHeight = HswNative.bar,
        colors = barColors(),
        scrollBehavior = scroll,
        modifier = Modifier.underRule((scroll?.state?.overlappedFraction ?: 0f) > 0.01f),
    )
}

/** Who the account button and sheet are about: the unlocked staff member on a store device, else the person signed in. */
fun accountName(access: Access, staff: StaffUnlocked?): String = staff?.name?.takeIf { it.isNotBlank() } ?: access.fullName.ifBlank { access.displayName }.ifBlank { access.email }

/** The initials on the account button: the staff member's on a store device, else from the person's own name, else their email (never a role). */
fun accountInitials(access: Access, staff: StaffUnlocked?): String = if (staff != null) initials(staff.name, "") else initials(access.fullName, access.email)

/** The account button: the person's initials in a paper disc with a hairline, opening the account sheet. */
@Composable
fun AccountButton(access: Access, staff: StaffUnlocked? = null, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.semantics { contentDescription = "Account, ${accountName(access, staff)}" }) {
        Box(Modifier.size(32.dp).background(HswColor.paper3, CircleShape).border(1.dp, HswColor.field, CircleShape), contentAlignment = Alignment.Center) {
            Text(accountInitials(access, staff), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = HswColor.ink)
        }
    }
}

// ---------- The two kinds of page ----------

/** Home under its bar: the large title and date at the top of the page, folding into the bar as the page scrolls. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomePage(access: Access, last: AreaId?, today: LocalDate, stagger: Boolean, actions: @Composable RowScope.() -> Unit, onPick: (AreaId) -> Unit) {
    val scroll = TopAppBarDefaults.pinnedScrollBehavior()
    val page = rememberScrollState()
    val title = homeTitle(access)
    val foldAt = with(LocalDensity.current) { 56.dp.toPx() } // about the large title's height
    val folded by remember { derivedStateOf { page.value > foldAt } }
    Scaffold(
        Modifier.nestedScroll(scroll.nestedScrollConnection),
        containerColor = HswColor.paper,
        topBar = { HomeTopBar(title, folded, scroll, actions) },
    ) { padding ->
        HomeScreen(access, last, onPick, contentPadding = padding, stagger = stagger, page = page, title = { HomeTitle(title, homeDate(today)) })
    }
}

/** An area under its bar (back, the area's name, the bell and the account). The whole page is what grows out of the area's Home tile. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AreaPage(area: AreaId, title: String, onBack: () -> Unit, actions: @Composable RowScope.() -> Unit, content: @Composable () -> Unit) {
    val scroll = TopAppBarDefaults.pinnedScrollBehavior()
    Scaffold(
        Modifier.areaBounds(area.key, MaterialTheme.shapes.medium).nestedScroll(scroll.nestedScrollConnection),
        containerColor = HswColor.paper,
        topBar = { AreaTopBar(title, onBack = onBack, scroll = scroll, actions = actions) },
    ) { padding -> Box(Modifier.padding(padding)) { content() } }
}

// ---------- The account sheet ----------

private const val ICON_HELP = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5 M12 16.8v.2"
private const val ICON_SHIELD = "M12 3l7 3v5.5c0 4.4-2.9 7.9-7 9.5-4.1-1.6-7-5.1-7-9.5V6z M9 12l2 2 4-4"
private const val ICON_OUT = "M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3 M16 16l4-4-4-4 M20 12H9"
/** Two arrows passing (Switch staff), and two people (staff logins). */
private const val ICON_SWITCH = "M16 3l4 4-4 4 M20 7H5 M8 21l-4-4 4-4 M4 17h15"
private const val ICON_STAFF = "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-1a7 7 0 0 1 14 0v1 M16 3.2a4 4 0 0 1 0 7.6 M22 21v-1a7 7 0 0 0-4-6.3"

/**
 * The account sheet from the bottom: who is signed in, the tour, signing out of every device, and signing out. On a store device: the staff
 * member and the store, Switch staff, and signing the device out. [onStaffLogins] is a store manager's way to the store's staff logins.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountSheet(
    access: Access, onDismiss: () -> Unit, onTour: (() -> Unit)?, onSignOutEverywhere: () -> Unit, onSignOut: () -> Unit,
    staff: StaffUnlocked? = null, onSwitchStaff: (() -> Unit)? = null, onStaffLogins: (() -> Unit)? = null,
) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    // A choice slides the sheet away first, then happens (the tour, the confirmation, signing out).
    fun after(action: () -> Unit): () -> Unit = { scope.launch { state.hide() }.invokeOnCompletion { onDismiss(); action() } }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        containerColor = HswColor.paper2,
        contentColor = HswColor.ink,
        scrimColor = HswColor.scrim,
        shape = MaterialTheme.shapes.large.copy(bottomStart = androidx.compose.foundation.shape.CornerSize(0.dp), bottomEnd = androidx.compose.foundation.shape.CornerSize(0.dp)),
    ) { AccountSheetContent(access, onTour?.let(::after), after(onSignOutEverywhere), after(onSignOut), staff, onSwitchStaff?.let(::after), onStaffLogins?.let(::after)) }
}

/** What the account sheet holds; separate so it can be drawn in a screenshot test. */
@Composable
fun AccountSheetContent(
    access: Access, onTour: (() -> Unit)?, onSignOutEverywhere: () -> Unit, onSignOut: () -> Unit,
    staff: StaffUnlocked? = null, onSwitchStaff: (() -> Unit)? = null, onStaffLogins: (() -> Unit)? = null,
) {
    val store = staff?.let { s -> access.stores.firstOrNull { it.id == s.storeId }?.name }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = HswSize.spaceSm)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = HswSize.spaceLg, vertical = HswSize.spaceSm), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(HswNative.touch).background(HswColor.paper3, CircleShape).border(1.dp, HswColor.field, CircleShape), contentAlignment = Alignment.Center) {
                Text(accountInitials(access, staff), style = MaterialTheme.typography.titleMedium, color = HswColor.ink)
            }
            Column(Modifier.weight(1f).padding(start = HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
                if (staff != null) {
                    // A store device: the staff member using it, on the store's shared login.
                    Text(if (store != null) "${staff.name} on $store" else staff.name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(access.email, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                } else {
                    val name = accountName(access, null)
                    Text(name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (name != access.email) Text(access.email, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    roleLine(access).takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = HswColor.ink2) }
                }
            }
        }
        HorizontalDivider(Modifier.padding(vertical = HswSize.spaceXs), color = HswColor.rule)
        if (access.isStoreAccount) {
            onSwitchStaff?.let { SheetRow(ICON_SWITCH, "Switch staff", "Lock, so the next person enters their staff ID", it) }
            SheetRow(ICON_OUT, "Sign out of this device", "The store login signs in again with its password and two-step", onSignOut)
        } else {
            onTour?.let { SheetRow(ICON_HELP, "How this app works", null, it) }
            onStaffLogins?.let { SheetRow(ICON_STAFF, "Staff logins", "Staff IDs and passcodes for your store’s shared device", it) }
            SheetRow(ICON_SHIELD, "Sign out of every device", "Lost a phone, or shared your login by mistake", onSignOutEverywhere)
            SheetRow(ICON_OUT, "Sign out", null, onSignOut)
        }
    }
}

/** One row of the sheet: a line icon in one column, the words in the next, the whole row a 56 dp target. */
@Composable
private fun SheetRow(icon: String, label: String, detail: String?, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = onClick).padding(horizontal = HswSize.spaceLg, vertical = HswSize.spaceSm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LineIcon(icon, HswColor.ink2)
        Column(Modifier.weight(1f).padding(start = HswSize.spaceMd)) {
            Text(label, style = MaterialTheme.typography.bodyLarge, color = HswColor.ink)
            detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted) }
        }
    }
}

/** The confirmation before signing out of every device (moved here from Home with its words). */
@Composable
fun SignOutEverywhereDialog(onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Sign out of every device?") },
        text = { Text("This phone, this computer and any other device you are signed in on will be signed out. You will need your password to sign in again.") },
        confirmButton = { TextButton(onClick = onConfirm) { Text("Sign out everywhere", color = HswColor.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = HswColor.ink) } },
        containerColor = HswColor.paper2,
    )
}
