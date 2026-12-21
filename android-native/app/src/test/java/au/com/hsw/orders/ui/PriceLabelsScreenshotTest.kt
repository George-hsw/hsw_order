package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.core.app.ApplicationProvider
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.LabelsRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.LabelJob
import au.com.hsw.orders.domain.QUOTE_PRICE_LIST
import au.com.hsw.orders.domain.QueueItem
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.admin
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.daysAgo
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.AreaFakes.todayAt
import au.com.hsw.orders.ui.screens.LabelsBody
import au.com.hsw.orders.ui.screens.LabelsState
import au.com.hsw.orders.ui.screens.LabelsView
import au.com.hsw.orders.ui.screens.LabelsViewModel
import au.com.hsw.orders.ui.screens.Loaded
import au.com.hsw.orders.ui.screens.Lookup
import au.com.hsw.orders.ui.screens.PriceCheckBody
import au.com.hsw.orders.ui.screens.PriceCheckState
import au.com.hsw.orders.ui.theme.AppTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.TimeZone

/** Price check and Labels at 390 dp: Joseph Joseph storage looked up at Fyshwick, and a shelf-strip queue ready to print. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class PriceLabelsScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val synced = todayAt(6, 5)
    private fun product(code: String, description: String, price: Double, inv: Double, promotion: String? = null, status: String = "ACTIVE") = Product(
        ItemRow(code, description, vendorNo = "JOSE001", barcode = "50284200" + code.takeLast(5), status = status, price = price, promotion = promotion, division = "KITCHEN", category = "FOOD STORAGE"),
        StockRow(code, inventory = inv, qtyOnPo = if (inv < 2) 4.0 else 0.0, vendorNo = "JOSE001", storeId = "s1", storeCost = price * 0.43, syncedAt = synced),
    )
    private val results = listOf(
        product("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 59.95, 3.0, promotion = "DEC26"),
        product("JOS1000012", "JJ NEST LOCK 4 PC 1L RND STORAGE ST", 59.95, 6.0),
        product("JOS1000015", "JJ NEST LOCK 4PC RND MLT STORAGE ST", 59.95, 1.0),
        product("JOS1000087", "NEST GRATE & ZEST SET", 26.95, 4.0),
        product("JOS1000018", "JJ DROPLET MINI COMP COLANDER HNDL", 17.95, 0.0, status = "NEW"),
    )

    private fun price(state: PriceCheckState) {
        compose.setContent {
            AppTheme {
                Area(AreaId.Price, "Price check", staff) {
                    PriceCheckBody(staff.stores, "s1", false, state, {}, {}, {}, {}, {}, {}, { _, _ -> }, {}, {})
                }
            }
        }
    }

    @Test fun priceResults() {
        price(PriceCheckState(text = "nest", lookup = Lookup.Idle, results = results))
        compose.onRoot().captureRoboImage("src/test/screenshots/price_results.png")
    }

    @Test fun pricePicked() {
        price(PriceCheckState(text = "nest", lookup = Lookup.Idle, results = results, picked = results[0]))
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = bottom - 800f) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/price_item.png")
    }

    private val queue = listOf(
        QueueItem("JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 59.95, "5028420013092", qty = 4),
        QueueItem("JOS1000012", "JJ NEST LOCK 4 PC 1L RND STORAGE ST", 59.95, "5028420013108", qty = 3),
        QueueItem("EIC0386", "EXPANDABLE SHOE RACK", 39.95, "9325617008968", qty = 6),
        QueueItem("JOS55002", "SHOE-IN SPACE SAVING SHOE RACK LRG", 49.95, "5028420007176", qty = 2),
    )
    private val jobs = listOf(
        LabelJob("j1", "s1", "shelf", 1, barcode = false, teal = false, lines = queue.take(3), labelCount = 13, printedBy = "priya.nair@hsw.com.au", printedAt = daysAgo(1, 15)),
        LabelJob("j2", "s1", "clearance", 4, barcode = false, teal = true, lines = listOf(QueueItem("FOH5529", "9 TIER ZIGZAG SHOE RACK W/WHLS", 89.0, qty = 2, discount = "30")), labelCount = 2, printedBy = "sam.lee@hsw.com.au", printedAt = daysAgo(4, 11)),
    )

    private fun labels(scroll: Boolean, file: String) {
        val state = LabelsState(
            storeId = "s1", live = "s1" to queue, sep = "s1" to false, jobs = Loaded.Ready(jobs), items = QUOTE_PRICE_LIST, itemsLoaded = true,
        )
        val vm = LabelsViewModel(blank<LabelsRepository>(), blank<au.com.hsw.orders.data.ItemsRepository>(), ApplicationProvider.getApplicationContext()).apply { seed(state) }
        compose.setContent {
            AppTheme {
                Area(AreaId.Labels, "Labels", admin) {
                    LabelsBody(admin, state, LabelsView(state), vm, rememberLazyListState(), {}, {}, {}, {}, {})
                }
            }
        }
        if (scroll) {
            // A slow drag (no fling) to the queue.
            compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 100f, durationMillis = 1500) }
            compose.waitForIdle()
        }
        compose.onRoot().captureRoboImage(file)
    }

    @Test fun labels() = labels(false, "src/test/screenshots/labels.png")

    @Test fun labelsQueue() = labels(true, "src/test/screenshots/labels_queue.png")
}
