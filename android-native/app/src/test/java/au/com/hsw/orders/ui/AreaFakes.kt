package au.com.hsw.orders.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModel
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.Badge
import au.com.hsw.orders.ui.screens.NoticesBell
import au.com.hsw.orders.ui.screens.AreaTabs
import au.com.hsw.orders.ui.screens.Segmented
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.flow.MutableStateFlow
import sun.misc.Unsafe
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * What the area screenshot tests share: the people and stores, an area drawn under its real bar and tabs, and view models made without a
 * server. A view model's repositories are allocated without running their constructors (so nothing connects to Supabase), and the state
 * the screen shows is put straight into its `_state`. Only the screens' bodies are drawn, never the effects that would load data.
 */
object AreaFakes {
    val zone: ZoneId = ZoneId.of("Australia/Sydney")
    val fyshwick = StoreRow("s1", "Fyshwick", "FYS")
    val belconnen = StoreRow("s2", "Belconnen", "BEL")
    private val names = mapOf("sam.lee@hsw.com.au" to "Sam Lee", "priya.nair@hsw.com.au" to "Priya Nair", "tom.walsh@hsw.com.au" to "Tom Walsh")
    val staff = Access("sam.lee@hsw.com.au", "Sam Lee", isOwner = false, isAdmin = false, isArea = false, isOps = false, stores = listOf(fyshwick), names = names, managerOf = setOf("s1"))
    val admin = Access("george.mridun@hsw.com.au", "George Mridun", isOwner = true, isAdmin = true, isArea = false, isOps = true, stores = listOf(fyshwick, belconnen), names = names)

    /** Today at a time in Canberra, as an ISO instant (stock synced this morning, an order started an hour ago). */
    fun todayAt(hour: Int, minute: Int = 0): String = LocalDate.now(zone).atTime(hour, minute).atZone(zone).toInstant().toString()
    fun daysAgo(days: Long, hour: Int = 10): String = LocalDate.now(zone).minusDays(days).atTime(hour, 0).atZone(zone).toInstant().toString()
    val now: String get() = Instant.now().toString()

    private val unsafe: Unsafe = Unsafe::class.java.getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null) as Unsafe

    /** An instance whose constructor never ran: a repository that is never called. */
    @Suppress("UNCHECKED_CAST")
    fun <T> blank(c: Class<T>): T = unsafe.allocateInstance(c) as T
    inline fun <reified T> blank(): T = blank(T::class.java)

    /** Puts [state] into the view model's private `_state`. */
    @Suppress("UNCHECKED_CAST")
    fun <S> ViewModel.seed(state: S) {
        val f = javaClass.getDeclaredField("_state").apply { isAccessible = true }
        (f.get(this) as MutableStateFlow<S>).value = state
    }

    /** Sets one of the view model's private fields (what `start` would have set). */
    fun ViewModel.poke(field: String, value: Any?) {
        javaClass.getDeclaredField(field).apply { isAccessible = true }.set(this, value)
    }

    fun actions(access: Access, count: Int = 0): @Composable RowScope.() -> Unit = {
        NoticesBell(NoticesState(badge = Badge(count, urgent = false), loading = false), onHide = {}, onDone = {}, onGo = {}, onReload = {})
        AccountButton(access) {}
    }

    /** An area's page as the shell draws it: its bar, then its own tabs (when it has them) with the chosen one marked, then the screen. */
    @Composable
    fun Area(area: AreaId, title: String, access: Access, tabs: List<String> = emptyList(), tab: Int = 0, twoLine: Boolean = false, content: @Composable () -> Unit) {
        AreaPage(area, title, onBack = {}, actions = actions(access)) {
            Column(Modifier.fillMaxSize()) {
                val m = Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm)
                // twoLine: the area's tabs as Stock transfers and Sales draw them (AreaTabs), labels on two lines when narrow.
                if (tabs.isNotEmpty() && twoLine) AreaTabs(tabs.indices.map { it to tabs[it] }, tab, {}, modifier = m, shelf = true)
                else if (tabs.isNotEmpty()) Segmented(tabs.indices.map { it to tabs[it] }, tab, {}, m, shelf = true)
                Box(Modifier.weight(1f)) { content() }
            }
        }
    }
}
