package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockCountsRepository
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.admin
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.daysAgo
import au.com.hsw.orders.ui.AreaFakes.fyshwick
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.AreaFakes.todayAt
import au.com.hsw.orders.ui.screens.CountDerived
import au.com.hsw.orders.ui.screens.CountSheet
import au.com.hsw.orders.ui.screens.CountSheetState
import au.com.hsw.orders.ui.screens.CountsState
import au.com.hsw.orders.ui.screens.Loaded
import au.com.hsw.orders.ui.screens.Pick
import au.com.hsw.orders.ui.screens.ScopeOption
import au.com.hsw.orders.ui.screens.StockCountBody
import au.com.hsw.orders.ui.screens.StockCountState
import au.com.hsw.orders.ui.screens.StockCountViewModel
import au.com.hsw.orders.ui.screens.StockCountsBody
import au.com.hsw.orders.ui.screens.StockCountsViewModel
import au.com.hsw.orders.ui.screens.StockTakeBody
import au.com.hsw.orders.ui.screens.StockTakeState
import au.com.hsw.orders.ui.screens.StockTakeTab
import au.com.hsw.orders.ui.screens.StockTakeViewModel
import au.com.hsw.orders.ui.theme.AppTheme
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.TimeZone

/** Stock take at 390 dp: a rolling count of Joseph Joseph at Fyshwick under way, the vendor list to start another, and the Counts list. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class StockTakeScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val tabs = StockTakeTab.entries.map { it.label }
    private val synced = todayAt(6, 5)

    private val rolling = CountRow("c1", "s1", "rolling", scopeType = "vendor", scopeValue = "JOSE001", createdBy = "sam.lee@hsw.com.au", createdAt = daysAgo(0, 9), storeName = "Fyshwick", lines = 4, differ = 2)
    private val full = CountRow("c0", "s1", "full", status = "saved", createdBy = "priya.nair@hsw.com.au", createdAt = daysAgo(12), savedAt = daysAgo(11), storeName = "Fyshwick", lines = 1184, differ = 96, gainValue = 412.80, lossValue = 1306.15)
    private val counts = listOf(
        rolling, full,
        CountRow("c2", "s1", "rolling", scopeType = "category", scopeValue = "SHOE STORAGE", status = "posted", navPosRef = "STK-0412", navNegRef = "STK-0413", createdBy = "sam.lee@hsw.com.au", createdAt = daysAgo(19), savedAt = daysAgo(19), storeName = "Fyshwick", lines = 38, differ = 5, gainValue = 59.40, lossValue = 141.75),
        CountRow("c3", "s1", "rolling", scopeType = "vendor", scopeValue = "TANS001", status = "posted", navPosRef = "STK-0398", createdBy = "tom.walsh@hsw.com.au", createdAt = daysAgo(33), savedAt = daysAgo(33), storeName = "Fyshwick", lines = 61, differ = 2, gainValue = 87.90),
    )

    private fun product(code: String, description: String, price: Double, inv: Double) = Product(
        ItemRow(code, description, vendorNo = "JOSE001", status = "ACTIVE", price = price, division = "KITCHEN", category = "FOOD STORAGE"),
        StockRow(code, inventory = inv, vendorNo = "JOSE001", storeId = "s1", storeCost = price * 0.43, syncedAt = synced),
    )
    private val range = listOf(
        product("JOS1000003", "JJ PLUSCUT SCISSORS WITH BOX CUTTER", 25.95, 4.0),
        product("JOS1000007", "JJ DROPLET COMPACT COLANDER HANDLES", 26.95, 3.0),
        product("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 59.95, 5.0),
        product("JOS1000012", "JJ NEST LOCK 4 PC 1L RND STORAGE ST", 59.95, 6.0),
        product("JOS1000015", "JJ NEST LOCK 4PC RND MLT STORAGE ST", 59.95, 2.0),
        product("JOS1000018", "JJ DROPLET MINI COMP COLANDER HNDL", 17.95, 7.0),
        product("JOS1000036", "JJ THERMAPOINT INST DIG THERMOMETER", 59.95, 1.0),
        product("JOS1000063", "HALVE-IT SLICING TOOL", 16.95, 3.0),
    )
    private fun line(i: Int, code: String, description: String, counted: Int, system: Double, cost: Double, minutesAgo: Long) = CountLine(
        "l$i", "c1", code, counted, system, cost, description, vendorNo = "JOSE001", updatedBy = "Sam Lee",
        updatedAt = java.time.Instant.now().minusSeconds(minutesAgo * 60).toString(),
    )
    private val lines = listOf(
        line(1, "JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 5, 5.0, 25.78, 2),
        line(2, "JOS1000012", "JJ NEST LOCK 4 PC 1L RND STORAGE ST", 4, 6.0, 25.78, 5),
        line(3, "JOS1000036", "JJ THERMAPOINT INST DIG THERMOMETER", 2, 1.0, 25.78, 9),
        line(4, "JOS1000063", "HALVE-IT SLICING TOOL", 3, 3.0, 7.29, 14),
    )

    @Test fun start() {
        val options = listOf(
            ScopeOption("ANAS001", "ANAS001", "", 113), ScopeOption("BUDR001", "BUDR001", "", 36), ScopeOption("EICH001", "EICH001", "", 58),
            ScopeOption("JOSE001", "JOSE001", "", 321), ScopeOption("TANS001", "TANS001", "", 78),
        )
        val state = StockTakeState(storeId = "s1", counts = Loaded.Ready(counts), rolling = true, pick = Pick.Vendor, picker = Loaded.Ready(options))
        val vm = StockTakeViewModel(blank<StockCountsRepository>(), blank<OrdersRepository>()).apply { seed(state) }
        compose.setContent { AppTheme { Area(AreaId.StockTake, "Stock take", staff, tabs, 0) { StockTakeBody(staff, state, vm, {}, {}, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/stocktake_start.png")
    }

    private fun counting(state: StockCountState) = StockCountViewModel(blank<StockCountsRepository>(), blank<ItemsRepository>(), blank<OrdersRepository>()).apply { seed(state) }
    private val countState = StockCountState(count = rolling, storeId = "s1", lines = lines, loaded = true, syncedAt = synced, range = Loaded.Ready(range))

    @Test fun count() {
        val vm = counting(countState)
        compose.setContent { AppTheme { Area(AreaId.StockTake, "Stock take", staff, tabs, 0) { StockCountBody(rolling, fyshwick, countState, CountDerived(countState), vm, {}, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/stocktake_count.png")
    }

    @Test fun countSheet() {
        val vm = counting(countState)
        compose.setContent {
            AppTheme {
                Area(AreaId.StockTake, "Stock take", staff, tabs, 0) { StockCountBody(rolling, fyshwick, countState, CountDerived(countState), vm, {}, {}) }
                CountSheet(CountSheetState(range[2]), existing = lines[0], busy = false, onSave = {}, onRemove = {}, onClose = {})
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/stocktake_sheet.png")
    }

    @Test fun counts() {
        val state = CountsState(counts = Loaded.Ready(counts))
        val vm = StockCountsViewModel(blank<StockCountsRepository>()).apply { seed(state) }
        compose.setContent { AppTheme { Area(AreaId.StockTake, "Stock take", admin, tabs, 1) { StockCountsBody(admin, state, vm, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/stocktake_counts.png")
    }
}
