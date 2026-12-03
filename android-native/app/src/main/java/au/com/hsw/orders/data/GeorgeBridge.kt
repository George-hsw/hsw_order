package au.com.hsw.orders.data

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * How the rest of the app talks to George without owning it: the web app's src/lib/ai/ask.ts and screen.ts. George says when it is available to
 * this person (so a screen only offers "Ask George" to people who can use it); a screen can hand it a question; a screen says what is chosen on it
 * (the store, and on Order the vendor) and which screen it is, so George answers about that without being told again.
 */
object GeorgeBridge {
    private val _available = MutableStateFlow(false)
    val available: StateFlow<Boolean> = _available.asStateFlow()
    fun setAvailable(on: Boolean) { _available.value = on }

    private val _asks = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val asks: SharedFlow<String> = _asks.asSharedFlow()
    /** Opens George and asks it this. Does nothing if George is not on the screen. */
    fun ask(text: String) { _asks.tryEmit(text) }

    @Volatile var screen: ScreenContext = ScreenContext()
        private set
    /** The same choice is not announced again. */
    fun setScreen(next: ScreenContext) { if (screen.storeId != next.storeId || screen.vendor != next.vendor) screen = next }

    /** The screen the person is on, by the web's view names (home, new, docs, order, sales and so on). */
    private val _page = MutableStateFlow("home")
    val page: StateFlow<String> = _page.asStateFlow()
    fun setPage(view: String) { _page.value = view }

    /** A reminder was saved or marked done somewhere (George, the bell, a notification): the bell looks again, as the web's "hsw:reminders" event. */
    private val _reminders = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val reminders: SharedFlow<Unit> = _reminders.asSharedFlow()
    fun remindersChanged() { _reminders.tryEmit(Unit) }

    /** How many bars are fixed to the bottom of the screen just now: George's star sits above them, as the web's --actionbar. */
    private val _raised = MutableStateFlow(0)
    val raised: StateFlow<Int> = _raised.asStateFlow()
    fun raise(on: Boolean) { _raised.value = (_raised.value + if (on) 1 else -1).coerceAtLeast(0) }
}
