package au.com.hsw.orders.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.AdminRepository
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.data.GeorgeRepository
import au.com.hsw.orders.data.Incoming
import au.com.hsw.orders.data.NoticesRepository
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.Badge
import au.com.hsw.orders.domain.Notice
import au.com.hsw.orders.domain.NoticeInput
import au.com.hsw.orders.domain.OpsRequestRef
import au.com.hsw.orders.domain.OrderRef
import au.com.hsw.orders.domain.StoreRef
import au.com.hsw.orders.domain.SyncRef
import au.com.hsw.orders.domain.TransferRef
import au.com.hsw.orders.domain.badge
import au.com.hsw.orders.domain.buildNotices
import au.com.hsw.orders.domain.findings
import au.com.hsw.orders.domain.hideUntil
import au.com.hsw.orders.domain.reminderNotices
import au.com.hsw.orders.domain.visible
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import java.time.Instant
import javax.inject.Inject

/** What the bell shows: the notices still showing, the badge, and whether it is checking or some checks failed. */
data class NoticesState(val shown: List<Notice> = emptyList(), val badge: Badge = Badge(0, false), val loading: Boolean = true, val partial: Boolean = false)

private const val SLOW_MS = 12_000L // a check that takes longer than this is left out rather than holding the bell up
private const val FEW_STORES = 5 // low stock and new items are counted for people who order for a few stores; the admin sees the admin checks instead
private const val EVENT_DAYS = 8L // far enough back to tell a new device from a known one

/**
 * Everything the notification bell shows, for the stores a person can use (the web app's src/lib/useNotices.ts). Each check loads on its own:
 * if one fails (or is slow) the rest still show, and `partial` says so. Dismissals are remembered per person. Operations' part (each store's
 * answer to a transfer) is kept live with Realtime, as on the web; the rest is read again every five minutes while the app is on screen, when
 * the bell is opened, and when a reminder changes.
 */
@HiltViewModel
class NoticesViewModel @Inject constructor(
    private val repo: NoticesRepository,
    private val orders: OrdersRepository,
    private val context: OrderContextRepository,
    private val closures: ClosuresRepository,
    private val admin: AdminRepository,
    private val sales: SalesRepository,
    private val george: GeorgeRepository,
    private val reminders: GeorgeReminders,
) : ViewModel() {
    private val _state = MutableStateFlow(NoticesState())
    val state: StateFlow<NoticesState> = _state.asStateFlow()

    private var access: Access? = null
    private var all = emptyList<Notice>()
    private var hidden = emptyMap<String, String>()
    private var opsAll = emptyList<Notice>()
    private var opsHidden = emptyMap<String, String>()
    private var due = emptyList<Notice>()
    private var priceAll = emptyList<Notice>()
    private var priceJob: Job? = null
    private var mainJob: Job? = null
    private var remJob: Job? = null
    private var opsJob: Job? = null
    private var watchJob: Job? = null

    private suspend fun <T> within(f: suspend () -> T): Result<T> = try { Result.success(withTimeout(SLOW_MS) { f() }) } catch (e: kotlinx.coroutines.TimeoutCancellationException) { Result.failure(e) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { Result.failure(e) }

    /** Starts the bell for this person, once. */
    fun start(a: Access) {
        if (access == a) return
        clear()
        access = a
        reload()
        watchJob = viewModelScope.launch {
            if (a.isOps) launch { context.watchTransfers().collect { loadOps() } } // the ops part, live (it also loads when the channel joins)
            launch { GeorgeBridge.reminders.collect { loadReminders() } }
            if (toldOfPriceLabels(a)) launch { repo.watchPriceLabels().collect { loadPrice() } } // live: the moment some arrive or are dealt with
        }
    }

    /** Looks again (the bell opened, five minutes passed, or the person came back Home). */
    fun reload() { lastReload = System.currentTimeMillis(); loadMain(); loadReminders(); loadPrice(); if (access?.isOps == true) loadOps() }

    /** Back Home: looks again unless it looked in the last half minute, so going in and out of areas does not send its dozen reads each time. */
    fun reloadIfStale() { if (System.currentTimeMillis() - lastReload > 30_000L) reload() }
    private var lastReload = 0L

    private fun publish() {
        val shown = visible(all + priceAll + opsAll + due, hidden + opsHidden, Instant.now())
        _state.update { it.copy(shown = shown, badge = badge(shown)) }
    }

    private fun loadMain() {
        val a = access ?: return
        val ids = a.stores.map { it.id }
        mainJob?.cancel()
        if (ids.isEmpty()) { all = emptyList(); _state.update { it.copy(loading = false) }; publish(); return }
        _state.update { it.copy(loading = true) }
        mainJob = viewModelScope.launch {
            val orderIds = a.inbox.map { it.id } // order notices: only for the stores this person orders for
            val few = orderIds.isNotEmpty() && orderIds.size <= FEW_STORES
            val now = Instant.now()
            coroutineScope {
                val customer = async { within { context.customerOrders(ids) } }
                val low = async { if (few) within { repo.lowStock(orderIds) } else Result.success(emptyList()) }
                val fresh = async { if (few) within { repo.newItems(orderIds) } else Result.success(emptyList()) }
                val list = async { if (orderIds.isNotEmpty()) within { orders.listOrders(orderIds) } else Result.success(emptyList()) }
                val overdue = async { within { repo.overdueInvoices(ids) } }
                val syncs = async { within { admin.syncRuns() } }
                val dismissed = async { within { repo.dismissals() } }
                val weeks = async { if (a.isAdmin) within { sales.weeks() } else Result.success(emptyList()) }
                val events = async { if (a.isAdmin) within { admin.events(now.minusSeconds(EVENT_DAYS * 86_400)).first } else Result.success(emptyList()) }
                val needs = async { if (few) within { orders.orderNeeds(orderIds) } else Result.success(null) }
                val incoming = async { within { closures.incoming(a.inbox.map { it.id }) } }
                val promos = async { if (few) within { repo.newPromos(orderIds) } else Result.success(emptyList()) }
                val checks = listOf(customer, low, fresh, list, overdue, syncs, weeks, events, needs, incoming, promos).map { it.await() }
                val inc = incoming.await().getOrDefault(Incoming(emptyList(), emptyList()))
                all = buildNotices(NoticeInput(
                    now = now, isAdmin = a.isAdmin, summary = a.isAdmin || a.isOps, stores = a.stores.map { StoreRef(it.id, it.name) },
                    customerOrders = customer.await().getOrDefault(emptyList()), lowStock = low.await().getOrDefault(emptyList()),
                    orderNeeds = needs.await().getOrNull(), newItems = fresh.await().getOrDefault(emptyList()), newPromos = promos.await().getOrDefault(emptyList()),
                    orders = list.await().getOrDefault(emptyList()).map { OrderRef(it.storeId, it.vendorNo, it.status, it.copiedAt, it.cost) },
                    overdue = overdue.await().getOrDefault(emptyList()),
                    syncs = syncs.await().getOrDefault(emptyList()).map { SyncRef(it.storeId, it.finishedAt, it.ok, it.message) },
                    transfers = inc.requests.filter { it.status == "sent" }.map { r ->
                        val mine = inc.lines.filter { it.requestId == r.id }
                        TransferRef(r.id, r.toStoreId, r.fromStoreName, mine.size, mine.sumOf { it.qtyRequested })
                    },
                    salesWeekEnds = if (a.isAdmin && weeks.await().isSuccess) weeks.await().getOrThrow().map { it.weekEnd } else null,
                    findings = if (a.isAdmin) findings(events.await().getOrDefault(emptyList()), now) else null,
                ))
                hidden = dismissed.await().getOrDefault(emptyMap())
                _state.update { it.copy(loading = false, partial = checks.any { it.isFailure }) }
                publish()
            }
        }
    }

    // Operations and the admin sent the price update labels, so they are not told.
    private fun toldOfPriceLabels(a: Access) = !a.isAdmin && !a.isOps && a.stores.isNotEmpty()

    // Price update labels operations sent to this person's stores. They load on their own.
    private fun loadPrice() {
        val a = access ?: return
        priceJob?.cancel()
        if (!toldOfPriceLabels(a)) { priceAll = emptyList(); return }
        priceJob = viewModelScope.launch {
            within { repo.priceLabelsWaiting(a.stores.map { it.id }) }.onSuccess { waiting ->
                priceAll = buildNotices(NoticeInput(Instant.now(), false, a.stores.map { StoreRef(it.id, it.name) }, priceLabels = waiting))
                publish()
            } // on a failure the bell simply has nothing new about labels this time
        }
    }

    // Reminders the person set with George that are now due. They load on their own (a store is not needed), and again when one changes.
    private fun loadReminders() {
        remJob?.cancel()
        remJob = viewModelScope.launch { due = reminderNotices(repo.dueReminders(), Instant.now()); publish() }
    }

    // Operations hears of each store's answer and of stock arriving. It loads on its own, and again whenever a request changes.
    private fun loadOps() {
        opsJob?.cancel()
        opsJob = viewModelScope.launch {
            try {
                coroutineScope {
                    val reqs = async { withTimeout(SLOW_MS) { closures.opsRequests() } }
                    val list = async { withTimeout(SLOW_MS) { closures.list() } }
                    val stores = async { withTimeout(SLOW_MS) { closures.opsStores() } }
                    val dismissed = async { withTimeout(SLOW_MS) { repo.dismissals() } }
                    val closureName = list.await().associate { it.id to it.name }
                    val storeName = stores.await().associate { it.id to it.name }
                    val refs = reqs.await().map { r ->
                        OpsRequestRef(r.id, closureName[r.closureId] ?: "A transfer", r.fromStoreName, storeName[r.toStoreId] ?: "", r.status, r.declineReason, if (r.status == "received") r.receivedAt else r.respondedAt)
                    }
                    opsAll = buildNotices(NoticeInput(Instant.now(), false, emptyList(), opsRequests = refs))
                    opsHidden = dismissed.await()
                    publish()
                }
            } catch (e: kotlinx.coroutines.TimeoutCancellationException) { /* the bell simply has nothing new for operations this time */ }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { /* the bell simply has nothing new for operations this time */ }
        }
    }

    /** Hide these for a while: a day, or a week for information. They come back if the problem is still there. */
    fun hide(list: List<Notice>) {
        if (list.isEmpty()) return
        val now = Instant.now()
        hidden = hidden + list.associate { it.key to hideUntil(it.level, now) }
        publish()
        // One call per hiding time: day-long and week-long hides differ.
        list.groupBy { hideUntil(it.level, now) }.forEach { (until, ns) ->
            viewModelScope.launch { runCatching { repo.dismiss(ns.map { it.key }, until) } } // hidden on this screen; it comes back after a reload if this failed
        }
    }

    /** Done on a reminder: marked done as the person, taken out of the bell, and its notification on this phone taken away. */
    fun done(reminderId: String) {
        viewModelScope.launch {
            if (george.finishReminder(reminderId)) {
                due = due.filter { it.done != reminderId }
                reminders.done(reminderId)
                publish()
            }
        }
    }

    /** On sign-out or a change of person: nothing of the last person's stays. */
    fun clear() {
        mainJob?.cancel(); remJob?.cancel(); opsJob?.cancel(); watchJob?.cancel(); priceJob?.cancel()
        access = null; all = emptyList(); opsAll = emptyList(); due = emptyList(); priceAll = emptyList(); hidden = emptyMap(); opsHidden = emptyMap()
        _state.value = NoticesState()
    }
}
