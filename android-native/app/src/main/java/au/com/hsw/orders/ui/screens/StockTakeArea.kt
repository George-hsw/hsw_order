package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.TabContent
import androidx.compose.runtime.LaunchedEffect
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.ui.theme.HswSize

enum class StockTakeTab(val label: String) { Count("Count"), Counts("Counts") }

/**
 * The Stock take area: the Count tab (start or carry on with a count) and the Counts tab (every count, newest first), as on the web.
 * Like the Order area, each tab starts fresh every time it is shown, and system back leaves the area for Home.
 */
@Composable
fun StockTakeArea(access: Access, onMessage: (String) -> Unit, start: String? = null) {
    var tab by rememberSaveable { mutableStateOf(if (start == "counts") StockTakeTab.Counts else StockTakeTab.Count) } // start: a web view name, from a tapped notification
    LaunchedEffect(tab) { val v = if (tab == StockTakeTab.Count) "count" else "counts"; Usage.track("tab_view", mapOf("tab" to v)); GeorgeBridge.setPage(v) } // the usage log, as the web names its views
    val scopes = rememberTabScopes()
    Column(Modifier.fillMaxSize()) {
        AreaTabs(StockTakeTab.entries.map { it to it.label }, tab, { tab = it }, Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm))
        Box(Modifier.weight(1f)) {
            TabContent(tab, StockTakeTab.entries) { t ->
                when (t) {
                    StockTakeTab.Count -> Kept(scopes, t) { StockTakeScreen(access, onMessage, vm = hiltViewModel()) }
                    StockTakeTab.Counts -> Kept(scopes, t) { StockCountsScreen(access, onMessage, vm = hiltViewModel()) }
                }
            }
        }
    }
}
