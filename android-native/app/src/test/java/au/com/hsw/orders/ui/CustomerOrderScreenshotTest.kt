package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.QuoteLocal
import au.com.hsw.orders.data.QuoteRepository
import au.com.hsw.orders.data.StockRow
import au.com.hsw.orders.data.StoreDetails
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.Customer
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.EXAMPLE_CABINET
import au.com.hsw.orders.domain.Fulfilment
import au.com.hsw.orders.domain.MAX_LINES
import au.com.hsw.orders.domain.PaymentRow
import au.com.hsw.orders.domain.Period
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.QUOTE_PRICE_LIST
import au.com.hsw.orders.domain.QuoteInput
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.domain.ReportRow
import au.com.hsw.orders.domain.Summary
import au.com.hsw.orders.domain.fit
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.daysAgo
import au.com.hsw.orders.ui.AreaFakes.poke
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.screens.BuilderBody
import au.com.hsw.orders.ui.screens.BuilderState
import au.com.hsw.orders.ui.screens.BuilderViewModel
import au.com.hsw.orders.ui.screens.DocumentsBody
import au.com.hsw.orders.ui.screens.DocumentsState
import au.com.hsw.orders.ui.screens.DocumentsViewModel
import au.com.hsw.orders.ui.screens.EmailDialog
import au.com.hsw.orders.ui.screens.PayDoc
import au.com.hsw.orders.ui.screens.PaymentDialog
import au.com.hsw.orders.ui.screens.QuoteTab
import au.com.hsw.orders.ui.screens.ReportsBody
import au.com.hsw.orders.ui.screens.TanselScreen
import au.com.hsw.orders.ui.screens.TanselViewModel
import au.com.hsw.orders.ui.theme.AppTheme
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate
import java.util.TimeZone

/** The Customer order area at 390 dp: a quote for a wardrobe shoe shelf, the saved documents, the report and Tansel. */
@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class CustomerOrderScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val tabs = QuoteTab.entries.map { it.label }
    private val title = "Customer order"
    private val today = LocalDate.now(AreaFakes.zone)
    private val fyshwick = StoreDetails("s1", "Fyshwick", "FYS", "Shop 4, 75 Barrier Street", "Fyshwick ACT 2609", "02 6280 4422", "fyshwick@hsw.com.au")

    private val margaret = Customer(name = "Margaret Chen", phone = "0412 555 018", email = "margaret.chen@example.com", address = "14 Jardine Street", suburb = "Kingston ACT 2604")
    private val quoteLines = listOf(
        QuoteLine("E266610", "2"), QuoteLine("E486190", "1"), QuoteLine("EIC0386", "1", discPct = "10"),
    )
    private val quote = QuoteInput(
        docType = DocType.QUOTE, storeName = "Fyshwick", number = "0318", date = today.toString(), servedBy = "Sam Lee", customer = margaret,
        lines = quoteLines + List(MAX_LINES - quoteLines.size) { QuoteLine() }, deliveryFee = "45", deliveryNote = "Kingston, weekday morning",
    )

    private fun builderOf(): Pair<BuilderState, BuilderViewModel> {
        val state = BuilderState(started = true, quote = quote, stores = listOf(fyshwick), items = QUOTE_PRICE_LIST)
        val vm = BuilderViewModel(blank<QuoteRepository>(), blank<QuoteLocal>(), blank<ItemsRepository>()).apply { seed(state); poke("index", PriceIndex(QUOTE_PRICE_LIST)) }
        return state to vm
    }

    @Test fun builder() {
        val (state, vm) = builderOf()
        compose.setContent { AppTheme { Area(AreaId.Quote, title, staff, tabs, 0) { BuilderBody(staff, null, state, vm, {}, {}, {}, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/quote_builder.png")
    }

    @Test fun builderItems() {
        val (state, vm) = builderOf()
        compose.setContent { AppTheme { Area(AreaId.Quote, title, staff, tabs, 0) { BuilderBody(staff, null, state, vm, {}, {}, {}, {}) } } }
        // Slow drags (no fling), down past the document and the customer to the items.
        repeat(2) { compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 100f, durationMillis = 1500) } }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/quote_builder_items.png")
    }

    private fun doc(id: String, type: String, number: String, customer: String, cents: Long, days: Long, by: String, payments: List<PaymentRow> = emptyList(), fulfilment: Fulfilment? = null, due: String? = null) =
        DocRow(id, "s1", type, fulfilment, number, customer, cents, due, "open", by, daysAgo(days), null, "Fyshwick", payments)

    private val docs = listOf(
        doc("d1", DocType.QUOTE, "QFYS-0318", "Margaret Chen", 34195, 0, "sam.lee@hsw.com.au"),
        doc("d2", DocType.ORDER, "ORD-FYS-0142", "David Okafor", 61800, 2, "priya.nair@hsw.com.au", listOf(PaymentRow(20000, "deposit", today.minusDays(2).toString())), Fulfilment.Ordered),
        doc("d3", DocType.INVOICE, "INV-FYS-1187", "Helen Brooks", 128950, 6, "tom.walsh@hsw.com.au", listOf(PaymentRow(128950, "payment", today.minusDays(6).toString())), due = today.plusDays(8).toString()),
        doc("d4", DocType.MEASURE, "MFYS-0061", "Raj Patel", 0, 9, "sam.lee@hsw.com.au"),
    )

    @Test fun documents() {
        val state = DocumentsState(docs = docs)
        val vm = DocumentsViewModel(blank(), blank()).apply { seed(state) }
        compose.setContent {
            AppTheme { Area(AreaId.Quote, title, staff, tabs, 1) { DocumentsBody(staff, state, "", {}, "", {}, "", {}, docs, listOf("Fyshwick"), {}, vm, {}, {}) } }
        }
        compose.onRoot().captureRoboImage("src/test/screenshots/quote_documents.png")
    }

    @Test fun reports() {
        val rows = listOf(
            ReportRow("sam.lee@hsw.com.au", "Sam Lee", quotes = 14, invoices = 6, invoicedCents = 412_480, depositCents = 60_000, receivedCents = 388_200, dueCents = 24_280),
            ReportRow("priya.nair@hsw.com.au", "Priya Nair", quotes = 9, invoices = 4, invoicedCents = 236_150, depositCents = 20_000, receivedCents = 236_150),
        )
        val total = ReportRow("", "Total", quotes = 23, invoices = 10, invoicedCents = 648_630, depositCents = 80_000, receivedCents = 624_350, dueCents = 24_280)
        compose.setContent {
            AppTheme { Area(AreaId.Quote, title, staff, tabs, 2) { ReportsBody(staff, true, "", Summary(rows, total), Period.Month, {}, "", {}, {}) } }
        }
        compose.onRoot().captureRoboImage("src/test/screenshots/quote_reports.png")
    }

    @Suppress("UNCHECKED_CAST")
    @Test fun tansel() {
        // The example cabinet, with its codes already looked up (prices from NAV), so nothing is fetched.
        Class.forName("au.com.hsw.orders.ui.screens.TanselKeep").let { k ->
            val o = k.getDeclaredField("INSTANCE").apply { isAccessible = true }.get(null)
            k.getDeclaredMethod("setCabs", List::class.java).apply { isAccessible = true }.invoke(o, listOf(EXAMPLE_CABINET))
        }
        val codes = fit(EXAMPLE_CABINET).codes.map { it.code }
        val vm = TanselViewModel(blank<ItemsRepository>(), blank<QuoteLocal>())
        vm.poke("key", "s1" to codes)
        // Each code as the bundled price list has it (its name and price), with a little stock at Fyshwick.
        val found = codes.mapIndexed { i, c ->
            val p = QUOTE_PRICE_LIST.firstOrNull { it.code.equals(c, ignoreCase = true) }
            c to p?.let { Product(ItemRow(it.code, it.description, vendorNo = "TANS001", price = it.price, status = it.status), StockRow(it.code, inventory = (i % 3 + 1).toDouble(), storeId = "s1")) }
        }.toMap()
        (TanselViewModel::class.java.getDeclaredField("_found").apply { isAccessible = true }.get(vm) as MutableStateFlow<Map<String, Product?>>).value = found
        compose.setContent { AppTheme { Area(AreaId.Quote, title, staff, tabs, 3) { TanselScreen(staff, {}, {}, vm) } } }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 100f) }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 100f) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/quote_tansel.png")
    }

    @Test fun payment() {
        compose.setContent {
            AppTheme {
                PaymentDialog(PayDoc("d2", DocType.ORDER, "ORD-FYS-0142", "David Okafor", 61800, listOf(PaymentRow(20000, "deposit", today.minusDays(2).toString()))), { _, _, _, _ -> error("never") }, {}, {}, {})
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/quote_payment.png")
    }

    @Test fun email() {
        compose.setContent {
            AppTheme {
                EmailDialog(
                    "quote", "Margaret Chen", "margaret.chen@example.com", "fyshwick@hsw.com.au", "Your quote QFYS-0318 from Howards Storage World Fyshwick",
                    "Hi Margaret,\n\nThanks for coming in today. Your quote for the shoe shelves is attached.\n\nSam Lee",
                    alreadyDownloaded = true, prepare = { null }, onDownloaded = {}, onClose = {}, onSend = { _, _, _ -> false }, onMessage = {},
                )
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/quote_email.png")
    }
}
