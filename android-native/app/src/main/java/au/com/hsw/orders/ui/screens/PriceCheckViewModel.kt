package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.Product
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException
import javax.inject.Inject

enum class Lookup { Idle, Looking, None, Error }

data class PriceCheckState(
    val text: String = "",
    val lookup: Lookup = Lookup.Idle,
    val results: List<Product> = emptyList(),
    val picked: Product? = null,
    val asked: String = "",
    val queuing: Boolean = false,
)

const val LIVE_MIN = 2 // characters before matches start to come up
private const val LIVE_DELAY = 220L // ms after the last key

@HiltViewModel
class PriceCheckViewModel @Inject constructor(private val items: ItemsRepository) : ViewModel() {
    private val _state = MutableStateFlow(PriceCheckState())
    val state: StateFlow<PriceCheckState> = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    private var storeId = ""
    private var searchJob: Job? = null

    fun setStore(id: String) {
        if (id == storeId) return
        storeId = id
        searchJob?.cancel()
        _state.update { it.copy(picked = null, results = emptyList(), lookup = Lookup.Idle, asked = "") }
    }

    /** Results come up as the person types: from two characters, a moment after they pause. */
    fun onText(value: String) {
        _state.update { it.copy(text = value) }
        searchJob?.cancel()
        val v = value.trim()
        if (v.length < LIVE_MIN) { _state.update { it.copy(asked = "", results = emptyList(), picked = null, lookup = Lookup.Idle) }; return }
        if (v == _state.value.asked) return
        searchJob = viewModelScope.launch { delay(LIVE_DELAY); search(v, fromScan = false, live = true) }
    }

    fun find() { val v = _state.value.text.trim(); searchJob?.cancel(); searchJob = viewModelScope.launch { search(v, fromScan = false, live = false) } }

    /** A scanned barcode: returns true when it matched an item, so the scanner can say so. */
    fun scanned(value: String, onResult: (Boolean) -> Unit) {
        _state.update { it.copy(text = value) }
        searchJob?.cancel()
        searchJob = viewModelScope.launch { onResult(search(value.trim(), fromScan = true, live = false)) }
    }

    fun pick(p: Product?) = _state.update { it.copy(picked = p) }

    private suspend fun search(v: String, fromScan: Boolean, live: Boolean): Boolean {
        if (v.isEmpty() || storeId.isEmpty()) return false
        _state.update { it.copy(asked = v, lookup = Lookup.Looking, picked = null) }
        return try {
            val found = items.find(storeId, v, everyItem = true)
            if (_state.value.asked != v || (live && _state.value.text.trim() != v)) return false // a newer search started, or the person typed on
            _state.update {
                it.copy(
                    results = found,
                    lookup = if (found.isEmpty()) Lookup.None else Lookup.Idle,
                    // A live search never opens an item by itself.
                    picked = if (!live && (found.size == 1 || (fromScan && found.isNotEmpty()))) found.first() else null,
                )
            }
            if (!live) Usage.track("price_check", mapOf("found" to found.size), storeId) // a live search while typing is not counted as a lookup
            found.isNotEmpty()
        } catch (e: IOException) {
            Usage.trackError("price check", e)
            _state.update { it.copy(lookup = Lookup.Error) }; false
        } catch (e: Exception) {
            Usage.trackError("price check", e)
            _state.update { it.copy(lookup = Lookup.Error) }; false
        }
    }

    fun queueLabel(storeName: String, multi: Boolean) {
        val p = _state.value.picked ?: return
        val price = au.com.hsw.orders.domain.priceOn(p.item.price, p.item.offers, au.com.hsw.orders.domain.dayOf()) ?: return // the offer price when on offer, as on the shelf
        if (_state.value.queuing) return
        viewModelScope.launch {
            _state.update { it.copy(queuing = true) }
            try {
                val waiting = items.queueLabel(storeId, p.item, price)
                Usage.track("price_label_queue", storeId = storeId)
                _messages.tryEmit("Added to the print queue${if (multi) " for $storeName" else ""}. $waiting ${if (waiting == 1) "label" else "labels"} waiting in Labels.")
            } catch (e: Exception) {
                Usage.trackError("label queue", e)
                _messages.tryEmit("Could not add it to the print queue. Check your connection and try again.")
            } finally {
                _state.update { it.copy(queuing = false) }
            }
        }
    }
}
