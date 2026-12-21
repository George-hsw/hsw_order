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
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.ui.theme.HswSize

enum class QuoteTab(val label: String) { New("New"), Docs("Documents"), Reports("Reports"), Tansel("Tansel") }

/**
 * The Customer order area (the web Quote area): New (the builder), Documents, Reports (for people in a store, and the admin) and Tansel.
 * `seed` starts a new quote with these lines, from Price check. `start` opens on a tab by its web view name (new, docs, reports, tansel), as the bell and the tour do.
 */
@Composable
fun QuoteArea(access: Access, seed: List<QuoteLine>?, onMessage: (String) -> Unit, start: String? = null) {
    val sees = access.isAdmin || access.stores.isNotEmpty()
    val tabs = QuoteTab.entries.filter { it != QuoteTab.Reports || sees }
    var tab by remember { mutableStateOf(when (start) { "docs" -> QuoteTab.Docs; "reports" -> if (sees) QuoteTab.Reports else QuoteTab.New; "tansel" -> QuoteTab.Tansel; else -> QuoteTab.New }) }
    var builderKey by remember { mutableIntStateOf(0) } // changes to start the builder from blank
    var openDoc by remember { mutableStateOf<DocRow?>(null) } // a quote or invoice being reopened
    var lines by remember { mutableStateOf(seed) } // lines a new quote starts with (Price check sends one in)
    var docRefresh by remember { mutableIntStateOf(0) } // bumped when a quote is saved so Documents reloads

    // The usage log names these as the web's views do.
    LaunchedEffect(tab) {
        Usage.track("tab_view", mapOf("tab" to when (tab) { QuoteTab.New -> "quote: new"; QuoteTab.Docs -> "quote: documents"; QuoteTab.Reports -> "quote: reports"; QuoteTab.Tansel -> "tansel" }))
        GeorgeBridge.setPage(when (tab) { QuoteTab.New -> "new"; QuoteTab.Docs -> "docs"; QuoteTab.Reports -> "reports"; QuoteTab.Tansel -> "tansel" }) // George's names for the views
    }

    fun goTab(t: QuoteTab) { if (t == QuoteTab.New) { openDoc = null; lines = null; builderKey++ }; tab = t }
    fun quoteFrom(l: List<QuoteLine>) { openDoc = null; lines = l; builderKey++; tab = QuoteTab.New }

    val scopes = rememberTabScopes()
    Column(Modifier.fillMaxSize()) {
        AreaTabs(tabs.map { it to it.label }, tab, ::goTab, Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm))
        Box(Modifier.weight(1f)) {
            TabContent(tab, tabs) { t ->
                when (t) {
                    QuoteTab.New -> Kept(scopes, t, builderKey) {
                        BuilderScreen(access, openDoc, lines, onSaved = { docRefresh++ }, onNew = { goTab(QuoteTab.New) }, onMessage = onMessage, vm = hiltViewModel())
                    }
                    QuoteTab.Docs -> Kept(scopes, t) {
                        DocumentsScreen(access, docRefresh, onOpen = { d -> openDoc = d; lines = null; builderKey++; tab = QuoteTab.New }, onMessage = onMessage, vm = hiltViewModel())
                    }
                    QuoteTab.Reports -> Kept(scopes, t) { ReportsScreen(access, onMessage, vm = hiltViewModel()) }
                    QuoteTab.Tansel -> Kept(scopes, t) { TanselScreen(access, ::quoteFrom, onMessage, vm = hiltViewModel()) }
                }
            }
        }
    }
}
