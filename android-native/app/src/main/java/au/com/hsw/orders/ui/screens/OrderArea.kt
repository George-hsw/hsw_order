package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.TabContent
import androidx.compose.runtime.LaunchedEffect
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.VIEW_MODEL_STORE_OWNER_KEY
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.ui.theme.HswSize

enum class OrderTab(val label: String) { Order("Order"), Orders("Orders"), Promo("Promo") }

/**
 * The Order area: the Order tab (stock ordering, one vendor at a time), the Orders tab (every order, newest first) and the Promo tab (items on a promotional cost), as on the web.
 * Like the shell, it switches by state: system back leaves the area for Home. Each tab gets fresh state every time it is shown, the
 * same as the web app, which mounts a tab's screen anew each time; leaving a tab ends its loads and live updates.
 */
@Composable
fun OrderArea(access: Access, jump: OrderJump?, onMessage: (String) -> Unit, start: String? = null) {
    var tab by rememberSaveable { mutableStateOf(when (start) { "orders" -> OrderTab.Orders; "promo" -> OrderTab.Promo; else -> OrderTab.Order }) } // start: a web view name, from the bell or the tour
    var fromPromo by remember { mutableStateOf<OrderJump?>(null) } // 'Order from' on the Promo tab: Order opens on that supplier's promotions
    val shownJump = fromPromo ?: jump
    LaunchedEffect(tab) { val v = when (tab) { OrderTab.Order -> "order"; OrderTab.Orders -> "orders"; OrderTab.Promo -> "promo" }; Usage.track("tab_view", mapOf("tab" to v)); GeorgeBridge.setPage(v) } // the usage log, as the web names its views
    val scopes = rememberTabScopes()
    Column(Modifier.fillMaxSize()) {
        AreaTabs(OrderTab.entries.map { it to it.label }, tab, { tab = it }, Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm))
        Box(Modifier.weight(1f)) {
            TabContent(tab, OrderTab.entries) { t ->
                when (t) {
                    OrderTab.Order -> Kept(scopes, t, shownJump) { OrderScreen(access, shownJump, onMessage, onSaved = {}, vm = hiltViewModel()) }
                    OrderTab.Orders -> Kept(scopes, t) { OrdersScreen(access, onMessage, vm = hiltViewModel()) }
                    OrderTab.Promo -> Kept(scopes, t) { PromoScreen(access, onOrder = { j -> fromPromo = j; tab = OrderTab.Order }, vm = hiltViewModel()) }
                }
            }
        }
    }
}

/** Gives the content its own view models, cleared when it leaves the screen or any key changes (another tab, Home, a new jump). */
@Composable
fun Scoped(vararg keys: Any?, content: @Composable () -> Unit) {
    val activity = LocalContext.current as ComponentActivity
    val owner = remember(*keys) { VisitOwner(activity) }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    CompositionLocalProvider(LocalViewModelStoreOwner provides owner) { content() }
}

private class VisitOwner(private val activity: ComponentActivity) : ViewModelStoreOwner, HasDefaultViewModelProviderFactory {
    override val viewModelStore = ViewModelStore()
    override val defaultViewModelProviderFactory: ViewModelProvider.Factory get() = activity.defaultViewModelProviderFactory
    override val defaultViewModelCreationExtras: CreationExtras
        get() = MutableCreationExtras(activity.defaultViewModelCreationExtras).apply { set(VIEW_MODEL_STORE_OWNER_KEY, this@VisitOwner) }
}

/**
 * View models for an area's tabs, kept while the area is open: going back to a tab shows what it already loaded at once, instead of a fresh
 * load. A tab whose keys change (a new jump, a new quote) starts again; leaving the area clears them all.
 */
class TabScopes internal constructor(private val activity: ComponentActivity) {
    private val owners = HashMap<Any?, Pair<List<Any?>, VisitOwner>>()

    internal fun owner(tab: Any?, keys: List<Any?>): ViewModelStoreOwner {
        val held = owners[tab]
        if (held != null && held.first == keys) return held.second
        held?.second?.viewModelStore?.clear()
        return VisitOwner(activity).also { owners[tab] = keys to it }
    }

    internal fun clear() { owners.values.forEach { it.second.viewModelStore.clear() }; owners.clear() }
}

@Composable
fun rememberTabScopes(): TabScopes {
    val activity = LocalContext.current as ComponentActivity
    val scopes = remember { TabScopes(activity) }
    DisposableEffect(scopes) { onDispose { scopes.clear() } }
    return scopes
}

/** Gives a tab's content its view models from [scopes], kept across visits to the tab while its [keys] stay the same. */
@Composable
fun Kept(scopes: TabScopes, tab: Any?, vararg keys: Any?, content: @Composable () -> Unit) {
    val owner = remember(tab, *keys) { scopes.owner(tab, keys.toList()) }
    CompositionLocalProvider(LocalViewModelStoreOwner provides owner) { content() }
}
