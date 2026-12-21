package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.OrderRow
import au.com.hsw.orders.data.OrderStatus
import au.com.hsw.orders.data.OrderSummary
import au.com.hsw.orders.data.HoldRow
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.OrdersRepository
import au.com.hsw.orders.data.Persist
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.CustomerOrderNeed
import au.com.hsw.orders.domain.NeedLine
import au.com.hsw.orders.domain.OrderNeed
import au.com.hsw.orders.domain.Rates
import au.com.hsw.orders.domain.VendorOption
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.AreaFakes.todayAt
import au.com.hsw.orders.ui.screens.CatLoad
import au.com.hsw.orders.ui.screens.CopyDialog
import au.com.hsw.orders.ui.screens.ItemSheet
import au.com.hsw.orders.ui.screens.OrderBody
import au.com.hsw.orders.ui.screens.OrderDerived
import au.com.hsw.orders.ui.screens.OrderLoad
import au.com.hsw.orders.ui.screens.OrderState
import au.com.hsw.orders.ui.screens.OrderTab
import au.com.hsw.orders.ui.screens.OrderViewModel
import au.com.hsw.orders.ui.screens.OrdersBody
import au.com.hsw.orders.ui.screens.OrdersState
import au.com.hsw.orders.ui.screens.OrdersViewModel
import au.com.hsw.orders.ui.screens.SalesLoad
import au.com.hsw.orders.ui.screens.Sheet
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

/** The Order area at 390 dp with a Fyshwick order for Joseph Joseph under way. See AreaFakes for how the screens are drawn without a server. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class OrderScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val tabs = OrderTab.entries.map { it.label }
    private val synced = todayAt(6, 5)
    private val vendors = listOf(
        VendorOption("ANAS001", 113), VendorOption("BUDR001", 36), VendorOption("JOSE001", 321), VendorOption("TANS001", 78), VendorOption("VERG001", 42),
    )
    private val drafts = listOf(
        OrderSummary("o1", "s1", "JOSE001", OrderStatus.OPEN, createdBy = "sam.lee@hsw.com.au", createdAt = todayAt(9, 12), storeName = "Fyshwick", lines = 3, units = 10, cost = 214.30),
        OrderSummary("o2", "s1", "TANS001", OrderStatus.COPIED, createdBy = "priya.nair@hsw.com.au", createdAt = AreaFakes.daysAgo(1), storeName = "Fyshwick", lines = 4, units = 9, cost = 318.45),
    )

    private fun item(code: String, description: String, price: Double, status: String = "ACTIVE", promotion: String? = null) =
        ItemRow(code, description, vendorNo = "JOSE001", status = status, price = price, promotion = promotion, division = "KITCHEN", category = "FOOD STORAGE", barcode = "50287" + code.takeLast(7))
    private fun stock(code: String, inv: Double, onPo: Double = 0.0, moq: Double = 1.0, cost: Double) =
        StockRow(code, inventory = inv, qtyOnPo = onPo, moq = moq, vendorNo = "JOSE001", storeId = "s1", storeCost = cost, syncedAt = synced)

    private val range = listOf(
        Product(item("JOS1000003", "JJ PLUSCUT SCISSORS WITH BOX CUTTER", 25.95), stock("JOS1000003", 4.0, cost = 11.20)),
        Product(item("JOS1000007", "JJ DROPLET COMPACT COLANDER HANDLES", 26.95), stock("JOS1000007", 1.0, onPo = 2.0, cost = 11.65)),
        Product(item("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 59.95, promotion = "DEC26"), stock("JOS1000011", 0.0, moq = 2.0, cost = 25.90)),
        Product(item("JOS1000012", "JJ NEST LOCK 4 PC 1L RND STORAGE ST", 59.95), stock("JOS1000012", 6.0, cost = 25.90)),
        Product(item("JOS1000018", "JJ DROPLET MINI COMP COLANDER HNDL", 17.95, status = "NEW"), stock("JOS1000018", 0.0, cost = 7.75)),
        Product(item("JOS1000036", "JJ THERMAPOINT INST DIG THERMOMETER", 59.95), stock("JOS1000036", 2.0, cost = 25.90)),
        Product(item("JOS1000063", "HALVE-IT SLICING TOOL", 16.95), stock("JOS1000063", 9.0, cost = 7.30)),
    )
    private val lines = listOf(
        OrderLine("l1", "o1", "JOS1000007", 4, 11.65, "JOSE001", description = "JJ DROPLET COMPACT COLANDER HANDLES", updatedBy = "sam.lee@hsw.com.au", updatedAt = todayAt(9, 14)),
        OrderLine("l2", "o1", "JOS1000011", 2, 25.90, "JOSE001", description = "JJ NEST LOCK RECT 4 PC STORAGE SET", updatedBy = "sam.lee@hsw.com.au", updatedAt = todayAt(9, 15)),
        OrderLine("l3", "o1", "JOS1000036", 4, 25.90, "JOSE001", description = "JJ THERMAPOINT INST DIG THERMOMETER", updatedBy = "sam.lee@hsw.com.au", updatedAt = todayAt(9, 16)),
    )

    private val start = OrderState(
        storeId = "s1", cat = CatLoad.Ready(vendors, synced), drafts = drafts, blocked = emptyList(),
        needList = listOf(
            OrderNeed("s1", "JOSE001", items = 9, units = 31.0, cost = 486.20, held = 1, customers = 1),
            OrderNeed("s1", "ANAS001", items = 4, units = 12.0, cost = 268.00),
            OrderNeed("s1", "VERG001", items = 3, units = 8.0, cost = 141.60),
        ),
        needs = listOf(CustomerOrderNeed("c1", "s1", "ORD-FYS-0142", "Margaret Chen", AreaFakes.daysAgo(2), listOf(NeedLine("TAN004", 2, "BSKT DRW 250X485X100 WIRE SS", "TANS001")))),
    )
    // Thirteen weeks of this store's sales for the range (oldest first), and the whole store's units in those weeks.
    private val series = mapOf(
        "JOS1000003" to listOf(1.0, 0.0, 2.0, 1.0, 1.0, 0.0, 1.0, 2.0, 0.0, 1.0, 1.0, 2.0, 1.0),
        "JOS1000007" to listOf(2.0, 1.0, 1.0, 2.0, 3.0, 1.0, 2.0, 2.0, 1.0, 3.0, 2.0, 2.0, 3.0),
        "JOS1000011" to listOf(1.0, 1.0, 0.0, 2.0, 1.0, 1.0, 2.0, 1.0, 1.0, 0.0, 2.0, 1.0, 1.0),
        "JOS1000012" to listOf(0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0),
        "JOS1000036" to listOf(1.0, 2.0, 1.0, 1.0, 2.0, 1.0, 1.0, 2.0, 2.0, 1.0, 1.0, 2.0, 2.0),
        "JOS1000063" to listOf(0.0, 1.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0, 0.0),
    )
    private val rates = Rates(13, series.mapValues { (_, w) -> w.sum() / w.size }, series, List(13) { 820.0 + (it % 4) * 35 })

    private val vendor = start.copy(
        vendor = "JOSE001", rates = rates, orderLoad = OrderLoad.Ready(OrderRow("o1", "s1", "JOSE001", createdBy = "sam.lee@hsw.com.au", createdAt = todayAt(9, 12))),
        lines = lines, rangeList = range, needs = emptyList(),
    )

    private fun orderVm(state: OrderState) = OrderViewModel(blank<OrdersRepository>(), blank<OrderContextRepository>(), blank<ItemsRepository>(), blank<Persist>()).apply { seed(state) }

    private fun order(state: OrderState) {
        val vm = orderVm(state)
        compose.setContent { AppTheme { Area(AreaId.Order, "Order", staff, tabs, 0) { OrderBody(staff, state, OrderDerived(state, false, mapOf("s1" to "Fyshwick")), vm, {}, {}) } } }
    }

    @Test fun orderStart() { order(start); compose.onRoot().captureRoboImage("src/test/screenshots/order_start.png") }

    @Test fun orderVendor() { order(vendor.copy(pane = au.com.hsw.orders.ui.screens.Pane.Items)); compose.onRoot().captureRoboImage("src/test/screenshots/order_vendor.png") }

    @Test fun orderVendorItems() {
        order(vendor.copy(pane = au.com.hsw.orders.ui.screens.Pane.Items))
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 100f) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/order_items.png")
    }

    @Test fun orderSuggested() {
        // Operations wants two items always in stock here: they come up in the prepared order, so the panes show.
        order(vendor.copy(holdRows = listOf(HoldRow("s1", "JOS1000012", 8.0), HoldRow("s1", "JOS1000063", 12.0))))
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = bottom - 900f) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/order_suggested.png")
    }

    @Test fun orders() {
        val list = listOf(
            drafts[0],
            drafts[1],
            OrderSummary("o3", "s1", "ANAS001", OrderStatus.ORDERED, navRef = "PO-004512", createdBy = "priya.nair@hsw.com.au", createdAt = AreaFakes.daysAgo(5), storeName = "Fyshwick", lines = 7, units = 18, cost = 642.10),
            OrderSummary("o4", "s1", "VERG001", OrderStatus.ORDERED, navRef = "PO-004488", createdBy = "tom.walsh@hsw.com.au", createdAt = AreaFakes.daysAgo(12), receivedAt = AreaFakes.daysAgo(6), storeName = "Fyshwick", lines = 2, units = 6, cost = 151.80),
        )
        val state = OrdersState(orders = list)
        val vm = OrdersViewModel(blank()).apply { seed(state) }
        compose.setContent { AppTheme { Area(AreaId.Order, "Order", staff, tabs, 1) { OrdersBody(staff, state, vm, {}, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/orders.png")
    }

    @Test fun itemSheet() {
        val p = range[1]
        val weeks = listOf(
            ItemWeek(27, 22, qty = 3.0, netSales = 73.50, storeRank = 41, businessRank = 6, groupQty = 58.0, storesStocking = 24),
            ItemWeek(27, 21, qty = 2.0, netSales = 49.00, storeRank = 63, groupQty = 44.0, storesStocking = 24),
            ItemWeek(27, 19, qty = 1.0, netSales = 24.50, potentialLoss = 24.50),
            ItemWeek(27, 17, qty = 2.0, netSales = 49.00),
        )
        compose.setContent {
            AppTheme {
                Area(AreaId.Order, "Order", staff, tabs, 0) { OrderBody(staff, vendor, OrderDerived(vendor, false, mapOf("s1" to "Fyshwick")), orderVm(vendor), {}, {}) }
                ItemSheet(Sheet(p, base = 4, focusQty = false, sales = SalesLoad.Ready(weeks)), existing = lines[0], refused = null, busy = false, onDone = {}, onRemove = {}, onClose = {})
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/order_item_sheet.png")
    }

    @Test fun copyDialog() {
        compose.setContent {
            AppTheme {
                Area(AreaId.Order, "Order", staff, tabs, 0) { OrderBody(staff, vendor, OrderDerived(vendor, false, mapOf("s1" to "Fyshwick")), orderVm(vendor), {}, {}) }
                CopyDialog(lines, wasCopied = false, onMessage = {}, onCopied = {}, onOrdered = {}, onDelete = {}, onClose = {})
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/order_copy.png")
    }
}
