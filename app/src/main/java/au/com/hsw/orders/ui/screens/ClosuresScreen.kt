package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswColor
import androidx.compose.foundation.layout.padding
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ClosureRow
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.closureProgress
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Which screen of Send to stores is showing: the list, starting a new send, or one send (its plan, or how stores answered). */
sealed interface ClosureScreen {
    data object List : ClosureScreen
    data object Upload : ClosureScreen
    data class Open(val id: String) : ClosureScreen
}

data class ClosuresState(
    val stores: Loaded<kotlin.collections.List<StoreRow>> = Loaded.Loading,
    val list: Loaded<Pair<kotlin.collections.List<ClosureRow>, kotlin.collections.List<Pair<String, String>>>> = Loaded.Loading,
    val screen: ClosureScreen = ClosureScreen.List,
)

@HiltViewModel
class ClosuresViewModel @Inject constructor(private val repo: ClosuresRepository) : ViewModel() {
    private val _state = MutableStateFlow(ClosuresState())
    val state = _state.asStateFlow()
    private var listJob: Job? = null

    init { loadStores(); loadList() }

    fun loadStores() {
        _state.update { it.copy(stores = Loaded.Loading) }
        viewModelScope.launch {
            val r = try { Loaded.Ready(repo.opsStores()) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(stores = r) }
        }
    }

    /** The sends and how far each has got. Read again whenever the screen changes, as the web does. */
    fun loadList() {
        listJob?.cancel()
        _state.update { it.copy(list = Loaded.Loading) }
        listJob = viewModelScope.launch {
            val r = try {
                val c = async { repo.list() }; val s = async { repo.requestStatuses() }
                Loaded.Ready(c.await() to s.await())
            } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Loaded.Failed }
            _state.update { it.copy(list = r) }
        }
    }

    fun go(screen: ClosureScreen) { _state.update { it.copy(screen = screen) }; loadList() }
}

/** Store closures and pushes, for operations (the web Closures): the list, starting a new one, and one send's plan or status. */
@Composable
fun ClosuresScreen(access: Access, onMessage: (String) -> Unit, vm: ClosuresViewModel) {
    val s by vm.state.collectAsState()
    val stores = when (val st = s.stores) {
        Loaded.Loading, Loaded.Off -> return LoadingState()
        Loaded.Failed -> return StateBlock("The stores did not load", error = true, onRetry = vm::loadStores)
        is Loaded.Ready -> st.data
    }
    val back = { vm.go(ClosureScreen.List) }

    when (val sc = s.screen) {
        ClosureScreen.Upload -> return Scoped(sc) { ClosureUploadScreen(stores, onMessage, onCancel = back, onDone = { id -> vm.go(ClosureScreen.Open(id)) }, vm = hiltViewModel()) }
        is ClosureScreen.Open -> return Scoped(sc) { ClosureDetailScreen(sc.id, stores, access, onMessage, onBack = back, vm = hiltViewModel()) }
        ClosureScreen.List -> Unit
    }

    ClosuresBody(access, stores, s, vm)
}

/** The sends, newest first, with how far each has got. Drawn in screenshot tests. */
@Composable
internal fun ClosuresBody(access: Access, stores: List<StoreRow>, s: ClosuresState, vm: ClosuresViewModel) {
    val storeName = { id: String? -> if (id == null) "Operations" else stores.firstOrNull { it.id == id }?.name ?: "A store" } // a push may have no sending store
    val titleOf = { c: ClosureRow -> c.name.ifEmpty { if (c.kind == "push") "Items for stores" else "${storeName(c.closingStoreId)} closing" } }
    val data = s.list.data

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ScreenLead("Send a list of items to all stores or only some, and see how each store answers",
                    detail = "Also used when a store closes, to share its stock. Stores see theirs under Stock transfers.")
                HswButton("New send", { vm.go(ClosureScreen.Upload) }, Modifier.fillMaxWidth(), icon = ICON_PLUS)
            }
        }
        when {
            s.list is Loaded.Failed -> item(key = "failed") { StateBlock("The transfers did not load", error = true, onRetry = vm::loadList) }
            data == null -> item(key = "loading") { LoadingBlock(160.dp) }
            data.first.isEmpty() -> item(key = "empty") {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    StateBlock("Nothing sent yet", "Upload a sheet or search for the items, choose the stores, and send.")
                    HswButton("Send items to stores", { vm.go(ClosureScreen.Upload) }, primary = false)
                }
            }
            else -> animatedItems(data.first, key = { it.id }) { c ->
                val p = closureProgress(data.second.filter { it.first == c.id }.map { it.second })
                HswCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Text(titleOf(c), Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium)
                        if (c.kind == "push") ToneChip("Push")
                    }
                    Muted(storeName(c.closingStoreId))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                        when (c.status) {
                            "draft" -> ToneChip("Draft", Tone.Warn)
                            "cancelled" -> ToneChip("Cancelled")
                            else -> {
                                ToneChip("Sent", Tone.Ok)
                                Muted("${p.total - p.waiting - p.cancelled} of ${p.total - p.cancelled} answered${if (p.received > 0) ", ${p.received} received" else ""}")
                            }
                        }
                    }
                    Text("Started ${transferDay(c.createdAt)}, ${access.who(c.createdBy)}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                    HswButton("Open", { vm.go(ClosureScreen.Open(c.id)) }, Modifier.fillMaxWidth().padding(top = HswSize.space2xs), primary = false)
                }
            }
        }
    }
}
