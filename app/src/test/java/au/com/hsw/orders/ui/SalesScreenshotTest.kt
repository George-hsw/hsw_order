package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import au.com.hsw.orders.data.ItemInfo
import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.ChainWeek
import au.com.hsw.orders.domain.DayTotal
import au.com.hsw.orders.domain.ItemSale
import au.com.hsw.orders.domain.RankMetric
import au.com.hsw.orders.domain.RankRow
import au.com.hsw.orders.domain.StoreWeek
import au.com.hsw.orders.domain.WeekDates
import au.com.hsw.orders.domain.Wk
import au.com.hsw.orders.domain.weekKey
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.admin
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.fyshwick
import au.com.hsw.orders.ui.AreaFakes.poke
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.screens.Async
import au.com.hsw.orders.ui.screens.Look
import au.com.hsw.orders.ui.screens.SalesArea
import au.com.hsw.orders.ui.screens.SalesItemScreen
import au.com.hsw.orders.ui.screens.SalesItemState
import au.com.hsw.orders.ui.screens.SalesItemViewModel
import au.com.hsw.orders.ui.screens.SalesItemsScreen
import au.com.hsw.orders.ui.screens.SalesItemsViewModel
import au.com.hsw.orders.ui.screens.SalesLeagueScreen
import au.com.hsw.orders.ui.screens.SalesLeagueViewModel
import au.com.hsw.orders.ui.screens.SalesState
import au.com.hsw.orders.ui.screens.SalesViewModel
import au.com.hsw.orders.ui.screens.Segmented
import au.com.hsw.orders.ui.screens.StoreExtras
import au.com.hsw.orders.ui.theme.AppTheme
import au.com.hsw.orders.ui.theme.HswSize
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate
import java.util.TimeZone

/** Sales at 390 dp: Fyshwick's FY27 week 22, its items, Joseph Joseph's Nest Lock over the weeks, and the stores league. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class SalesScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val fyStart = LocalDate.of(2026, 6, 29) // FY27 week 1 starts on this Monday
    private fun dates(w: Int) = WeekDates(2027, w, fyStart.plusWeeks(w - 1L).toString(), fyStart.plusWeeks(w - 1L).plusDays(6).toString())
    private val weeks = (10..22).map(::dates).reversed() // newest first, as the API lists them
    private val ty = listOf(15240.0, 16110.5, 14320.0, 17880.25, 16450.0, 18230.4, 17110.0, 19480.9, 18320.0, 20115.6, 19260.3, 21480.0, 22964.15)
    private val ly = listOf(14980.0, 15020.0, 15110.4, 16030.0, 16880.2, 16540.0, 17250.0, 17610.0, 18120.5, 18890.0, 19020.0, 19840.0, 20512.80)
    private val history = (10..22).mapIndexed { i, w ->
        StoreWeek(2027, w, "s1", "Fyshwick", "Company", "ACT", tySales = ty[i], lySales = ly[i], tyTrans = (ty[i] / 61.5).toLong(), lyTrans = (ly[i] / 59.8).toLong(),
            memberSales = ty[i] * 0.42, gpTy = 0.564, gpLy = 0.551, basket = 2.31)
    }

    @Test fun myStore() {
        val vm = SalesViewModel(blank<SalesRepository>())
        vm.poke("started", true)
        vm.seed(SalesState(stores = Async(listOf(fyshwick), false), allStores = listOf(fyshwick), storeId = "s1", weeks = Async(weeks, false), history = Async(history, false), week = Wk(2027, 22)))
        val days = listOf(DayTotal(1, 2410.5, 2318.0), DayTotal(2, 2890.0, 2620.4), DayTotal(3, 2705.2, 2810.0), DayTotal(4, 3120.0, 2950.0), DayTotal(5, 3840.45, 3390.0), DayTotal(6, 4980.0, 4210.0), DayTotal(7, 3018.0, 2214.4))
        val ranks = listOf(RankRow(RankMetric.Sales, 6, 24), RankRow(RankMetric.Growth, 3, 24), RankRow(RankMetric.AvgSale, 9, 24), RankRow(RankMetric.Gp, 11, 24))
        val extras = StoreExtras("s1|" + weekKey(dates(22)), Async(days, false), Async(listOf(ranks), false), Async(ChainWeek(24, 402000.0, 371000.0, 16750.0, 0.552, 2.18), false))
        @Suppress("UNCHECKED_CAST")
        (SalesViewModel::class.java.getDeclaredField("_extras").apply { isAccessible = true }.get(vm) as MutableStateFlow<StoreExtras>).value = extras
        compose.setContent { AppTheme { Area(AreaId.Sales, "Sales", staff) { SalesArea(staff, null, null, {}, vm) } } }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 200f, durationMillis = 1500) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/sales_store.png")
    }

    /** A Sales tab drawn under the area's bar, as SalesArea lays it out: the tabs, then the screen in one scrolling column. */
    private fun sales(tab: Int, tabs: List<String>, scroll: Boolean, file: String, content: @Composable () -> Unit) {
        compose.setContent {
            AppTheme {
                Area(AreaId.Sales, "Sales", admin) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
                        Segmented(tabs.indices.map { it to tabs[it] }, tab, {}, shelf = true)
                        content()
                    }
                }
            }
        }
        if (scroll) { compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 200f, durationMillis = 1500) }; compose.waitForIdle() }
        compose.onRoot().captureRoboImage(file)
    }
    private val adminTabs = listOf("My store", "Items", "Scan item", "All stores", "Upload")

    @Test fun items() {
        val items = listOf(
            ItemSale("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", "JOSE001", "KITCHEN", 9.0, 490.50, 1, 212.0, 11554.0, 24, 2, 11554.0, 0.0, 3.0),
            ItemSale("EIC01552", "BAMBOO LEANING TOWEL LADDER", "EICH001", "BATHROOM", 3.0, 379.09, 2, 58.0, 7328.2, 21, 8, 7328.2, 126.36, 0.0),
            ItemSale("TAN004", "BSKT DRW 250X485X100 WIRE SS", "TANS001", "WARDROBE", 4.0, 279.82, 3, 96.0, 6715.68, 23, 5, 6715.68, 0.0, 6.0),
            ItemSale("JOS1000036", "JJ THERMAPOINT INST DIG THERMOMETER", "JOSE001", "KITCHEN", 4.0, 218.0, 4, 77.0, 4196.5, 22, 11, 4196.5, 54.5, 1.0),
            ItemSale("ANA01091", "HUSH SOAP DISPENSER WHT", "ANAS001", "BATHROOM", 6.0, 163.36, 5, 140.0, 3811.8, 24, 14, 3811.8, 0.0, 12.0),
            ItemSale("BUD001", "STRAINER BUCKET 19L AQUA/WHT", "BUDR001", "LAUNDRY", 2.0, 114.45, 6, 31.0, 1774.0, 18, 40, 1774.0, 57.23, 0.0),
            ItemSale("EIC02092", "SHOWER CADDY 2 TIER BLK", "EICH001", "BATHROOM", 3.0, 81.68, 7, 66.0, 1797.0, 22, 33, 1797.0, 0.0, 9.0),
        )
        val vm = SalesItemsViewModel(blank<SalesRepository>())
        vm.poke("key", "s1|" + weekKey(Wk(2027, 22)))
        @Suppress("UNCHECKED_CAST")
        (SalesItemsViewModel::class.java.getDeclaredField("_items").apply { isAccessible = true }.get(vm) as MutableStateFlow<Async<List<ItemSale>>>).value = Async(items, false)
        sales(1, adminTabs, false, "src/test/screenshots/sales_items.png") { SalesItemsScreen("s1", Wk(2027, 22), {}, onOrder = null, onTrend = {}, vm = vm) }
    }

    @Test fun item() {
        val qty = listOf(2.0, 1.0, 3.0, 0.0, 2.0, 4.0, 3.0, 2.0, 5.0, 3.0, 4.0, 6.0, 9.0)
        val hist = (10..22).mapIndexed { i, w ->
            ItemWeek(2027, w, qty = qty[i], netSales = qty[i] * 54.5, storeRank = if (qty[i] > 0) 40 - i * 3 else null, businessRank = 6, groupQty = 150.0 + i * 5, storesStocking = 24,
                potentialLoss = if (qty[i] == 0.0) 109.0 else 0.0)
        }.reversed()
        val vm = SalesItemViewModel(blank<SalesRepository>())
        vm.poke("storeId", "s1")
        vm.seed(SalesItemState(text = "JOS1000011", item = ItemInfo("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", "JOSE001", "KITCHEN", "5028420013092", 3.0, 1.0),
            look = Look.Idle, history = Async(hist, false)))
        sales(2, adminTabs, true, "src/test/screenshots/sales_item.png") { SalesItemScreen("s1", null, onOrder = { _, _ -> }, onMessage = {}, vm = vm) }
    }

    @Test fun league() {
        val stores = listOf("Fyshwick" to 22964.15, "Belconnen" to 24310.0, "Woden" to 18240.5, "Tuggeranong" to 15420.0, "Queanbeyan" to 12980.0, "Gungahlin" to 19870.4, "Moonee Ponds" to 28410.0, "Chatswood" to 31220.9)
        val league = stores.mapIndexed { i, (n, s) -> StoreWeek(2027, 22, if (i < 2) "s${i + 1}" else null, n, if (i % 3 == 2) "Franchised" else "Company", if (i >= 6) (if (i == 6) "VIC" else "NSW") else "ACT", tySales = s, lySales = s * (0.9 + i * 0.02), tyTrans = (s / 60).toLong()) }
        val vm = SalesLeagueViewModel(blank<SalesRepository>())
        vm.poke("key", weekKey(dates(22)).toString())
        @Suppress("UNCHECKED_CAST")
        (SalesLeagueViewModel::class.java.getDeclaredField("_league").apply { isAccessible = true }.get(vm) as MutableStateFlow<Async<List<StoreWeek>>>).value = Async(league, false)
        sales(3, adminTabs, false, "src/test/screenshots/sales_league.png") { SalesLeagueScreen(listOf(dates(22)), listOf(fyshwick, AreaFakes.belconnen), vm = vm) }
    }
}
