package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import au.com.hsw.orders.data.AllocRow
import au.com.hsw.orders.data.ClosureDetail
import au.com.hsw.orders.data.ClosureLineRow
import au.com.hsw.orders.data.ClosureRow
import au.com.hsw.orders.data.ClosuresRepository
import au.com.hsw.orders.data.HoldRow
import au.com.hsw.orders.data.Incoming
import au.com.hsw.orders.data.NeedRow
import au.com.hsw.orders.data.OrderContextRepository
import au.com.hsw.orders.data.RequestLineRow
import au.com.hsw.orders.data.RequestRow
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.Check
import au.com.hsw.orders.domain.ClosureLine
import au.com.hsw.orders.domain.ClosureParse
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.admin
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.daysAgo
import au.com.hsw.orders.ui.AreaFakes.poke
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.AreaFakes.staff
import au.com.hsw.orders.ui.AreaFakes.todayAt
import au.com.hsw.orders.ui.screens.ClosureDetailViewModel
import au.com.hsw.orders.ui.screens.ClosureUploadBody
import au.com.hsw.orders.ui.screens.ClosureUploadViewModel
import au.com.hsw.orders.ui.screens.ClosuresBody
import au.com.hsw.orders.ui.screens.ClosuresState
import au.com.hsw.orders.ui.screens.ClosuresViewModel
import au.com.hsw.orders.ui.screens.DetailState
import au.com.hsw.orders.ui.screens.HoldsBody
import au.com.hsw.orders.ui.screens.HoldsState
import au.com.hsw.orders.ui.screens.HoldsViewModel
import au.com.hsw.orders.ui.screens.Loaded
import au.com.hsw.orders.ui.screens.PlanState
import au.com.hsw.orders.ui.screens.Planner
import au.com.hsw.orders.ui.screens.Sent
import au.com.hsw.orders.ui.screens.SheetRead
import au.com.hsw.orders.ui.screens.TransfersBody
import au.com.hsw.orders.ui.screens.TransfersState
import au.com.hsw.orders.ui.screens.TransfersViewModel
import au.com.hsw.orders.ui.screens.UploadState
import au.com.hsw.orders.ui.screens.transferTabs
import au.com.hsw.orders.ui.theme.AppTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.TimeZone

/** Stock transfers at 390 dp: Woden closing and sharing its stock, a push of Tansel drawers, Fyshwick's incoming transfers and the holds. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class TransfersScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    private val stores = listOf(
        StoreRow("s1", "Fyshwick", "FYS"), StoreRow("s2", "Belconnen", "BEL"), StoreRow("s3", "Woden", "WOD"),
        StoreRow("s4", "Tuggeranong", "TUG"), StoreRow("s5", "Queanbeyan", "QBN"), StoreRow("s6", "Gungahlin", "GUN"),
    )
    private val opsTabs = transferTabs(admin).map { it.second }
    private val storeTabs = transferTabs(staff).map { it.second }

    @Test fun incoming() {
        val requests = listOf(
            RequestRow("r1", "c1", "s3", "Woden", "s1", status = "sent", sentAt = todayAt(8, 40), sentBy = "george.mridun@hsw.com.au"),
            RequestRow("r2", "c2", null, "", "s1", status = "accepted", sentAt = daysAgo(2, 14), sentBy = "george.mridun@hsw.com.au", respondedAt = daysAgo(1, 9), respondedBy = "sam.lee@hsw.com.au", copiedAt = daysAgo(1, 9)),
            RequestRow("r3", "c3", "s2", "Belconnen", "s1", status = "received", sentAt = daysAgo(9, 11), respondedAt = daysAgo(8, 10), receivedAt = daysAgo(6, 15)),
        )
        val lines = listOf(
            RequestLineRow("r1", "JOS1000011", "JJ NEST LOCK RECT 4 PC STORAGE SET", 6, unitCost = 25.78),
            RequestLineRow("r1", "JOS1000036", "JJ THERMAPOINT INST DIG THERMOMETER", 3, unitCost = 25.78),
            RequestLineRow("r2", "TAN004", "BSKT DRW 250X485X100 WIRE SS", 4, 4, unitCost = 33.05),
            RequestLineRow("r3", "EIC02092", "SHOWER CADDY 2 TIER BLK", 5, 5, unitCost = 12.88),
        )
        val state = TransfersState(data = Loaded.Ready(Incoming(requests, lines)))
        val vm = TransfersViewModel(blank<ClosuresRepository>(), blank<OrderContextRepository>()).apply { seed(state) }
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", staff, storeTabs, 0, twoLine = true) { TransfersBody(staff, state, vm) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_incoming.png")
    }

    private val woden = ClosureRow("c1", "s3", "closure", "Woden closing", "sent", "woden-stock.xlsx", "george.mridun@hsw.com.au", daysAgo(3), sentAt = todayAt(8, 40))
    private val push = ClosureRow("c2", null, "push", "Tansel drawer push", "draft", "", "george.mridun@hsw.com.au", daysAgo(1))

    @Test fun closures() {
        val list = listOf(push, woden, ClosureRow("c3", "s2", "push", "Belconnen overstock", "sent", "", "george.mridun@hsw.com.au", daysAgo(10), sentAt = daysAgo(9)))
        val statuses = listOf("c1" to "sent", "c1" to "accepted", "c1" to "declined", "c1" to "sent", "c3" to "received", "c3" to "accepted")
        val state = ClosuresState(stores = Loaded.Ready(stores), list = Loaded.Ready(list to statuses))
        val vm = blank<ClosuresViewModel>() // its init reads the server; the body only calls it on a press
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", admin, opsTabs, 1, twoLine = true) { ClosuresBody(admin, stores, state, vm) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_closures.png")
    }

    private fun detailVm(state: DetailState) = ClosureDetailViewModel(blank<ClosuresRepository>()).apply { seed(state); poke("stores", stores) }
    private val storeName = { id: String -> stores.firstOrNull { it.id == id }?.name ?: "A store" }

    @Test fun planner() {
        val lines = listOf(
            ClosureLineRow("c2", "TAN003", 4, "BSKT DRW 200X485X100 WIRE SS", unitCost = 28.35),
            ClosureLineRow("c2", "TAN004", 4, "BSKT DRW 250X485X100 WIRE SS", unitCost = 33.05),
            ClosureLineRow("c2", "TAN006", 2, "BSKT DRW 350X485X100 WIRE SS", unitCost = 37.75),
        )
        val alloc = mapOf(
            "s1" to mapOf("TAN003" to 4, "TAN004" to 4, "TAN006" to 2), "s2" to mapOf("TAN003" to 4, "TAN004" to 4, "TAN006" to 2),
            "s4" to mapOf("TAN003" to 4, "TAN004" to 4, "TAN006" to 0),
        )
        val need = listOf(NeedRow("s1", "TAN003", shortfall = 3.0), NeedRow("s1", "TAN004", shortfall = 5.0), NeedRow("s1", "TAN006", shortfall = 1.0),
            NeedRow("s2", "TAN003", shortfall = 2.0), NeedRow("s2", "TAN004", shortfall = 4.0), NeedRow("s4", "TAN003", shortfall = 6.0), NeedRow("s4", "TAN004", shortfall = 2.0))
        val d = ClosureDetail(push, lines, listOf("s1", "s2", "s4"), emptyList(), emptyList(), emptyList())
        val plan = PlanState(lines, setOf("s1", "s2", "s4"), alloc, alloc, need, savedStores = listOf("s1", "s2", "s4"))
        val vm = detailVm(DetailState(Loaded.Ready(d), plan))
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", admin, opsTabs, 1, twoLine = true) { Planner(d, plan, stores, storeName, admin, vm, {}, {}) } } }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 300f, durationMillis = 1500) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_planner.png")
    }

    @Test fun sent() {
        val lines = listOf(
            ClosureLineRow("c1", "JOS1000011", 14, "JJ NEST LOCK RECT 4 PC STORAGE SET", unitCost = 25.78),
            ClosureLineRow("c1", "JOS1000036", 6, "JJ THERMAPOINT INST DIG THERMOMETER", unitCost = 25.78),
            ClosureLineRow("c1", "EIC02092", 9, "SHOWER CADDY 2 TIER BLK", unitCost = 12.88),
        )
        val requests = listOf(
            RequestRow("r1", "c1", "s3", "Woden", "s1", status = "sent", sentAt = todayAt(8, 40)),
            RequestRow("r2", "c1", "s3", "Woden", "s2", status = "accepted", sentAt = todayAt(8, 40), respondedAt = todayAt(10, 5), respondedBy = "priya.nair@hsw.com.au", copiedAt = todayAt(10, 5)),
            RequestRow("r4", "c1", "s3", "Woden", "s4", status = "declined", declineReason = "No room until the new shelving is in", sentAt = todayAt(8, 40), respondedAt = todayAt(9, 30), respondedBy = "tom.walsh@hsw.com.au"),
        )
        val rl = listOf(
            RequestLineRow("r1", "JOS1000011", qtyRequested = 6, unitCost = 25.78), RequestLineRow("r1", "JOS1000036", qtyRequested = 3, unitCost = 25.78),
            RequestLineRow("r2", "JOS1000011", qtyRequested = 5, qtyAccepted = 4, unitCost = 25.78), RequestLineRow("r2", "EIC02092", qtyRequested = 4, qtyAccepted = 4, unitCost = 12.88),
            RequestLineRow("r4", "EIC02092", qtyRequested = 5, unitCost = 12.88),
        )
        val d = ClosureDetail(woden, lines, listOf("s1", "s2", "s4"), emptyList(), requests, rl)
        val vm = detailVm(DetailState(Loaded.Ready(d)))
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", admin, opsTabs, 1, twoLine = true) { Sent(d, null, stores, storeName, admin, vm, {}) } } }
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_sent.png")
    }

    @Test fun upload() {
        val parsed = ClosureParse(0, listOf(ClosureLine("JOS1000011", 14, "JJ NEST LOCK RECT 4 PC STORAGE SET"), ClosureLine("JOS1000036", 6, "JJ THERMAPOINT INST DIG THERMOMETER"),
            ClosureLine("EIC02092", 9, "SHOWER CADDY 2 TIER BLK"), ClosureLine("ANA01091", 3, "HUSH SOAP DISPENSER WHT")), 5, emptyList(), emptyList(), emptyList())
        val checks = listOf(
            Check("Header row found", true, "", true), Check("Sheet has items", true, "", true), Check("Not too many lines", true, "", true),
            Check("No repeated item codes", true, "", true), Check("Quantities are whole numbers of zero or more", true, "", true),
            Check("Zero quantities left out", false, "1 line with a quantity of 0 was left out (row 6, ANA01095).", false),
            Check("Item codes are known", true, "", true),
        )
        val state = UploadState(kind = "closure", storeId = "s3", name = "Woden closing", read = SheetRead("woden-stock.xlsx", emptyList(), emptyList(), parsed, checks, 1))
        val vm = ClosureUploadViewModel(blank<ClosuresRepository>()).apply { seed(state) }
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", admin, opsTabs, 1, twoLine = true) { ClosureUploadBody(stores, state, vm, {}, {}, {}, {}) } } }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 300f, durationMillis = 1500) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_upload.png")
    }

    @Test fun holds() {
        val holds = listOf(HoldRow("s1", "JOS1000011", 4.0), HoldRow("s1", "TAN004", 2.0), HoldRow("s2", "EIC02092", 3.0))
        val names = mapOf("JOS1000011" to "JJ NEST LOCK RECT 4 PC STORAGE SET", "TAN004" to "BSKT DRW 250X485X100 WIRE SS", "EIC02092" to "SHOWER CADDY 2 TIER BLK")
        val state = HoldsState(stores = stores, holds = holds)
        val vm = blank<HoldsViewModel>() // its init reads the server; the body only calls it on a press
        compose.setContent { AppTheme { Area(AreaId.Transfer, "Stock transfers", admin, opsTabs, 2, twoLine = true) { HoldsBody(stores, holds, names, state, vm, {}, {}) } } }
        compose.onRoot().performTouchInput { swipeUp(startY = bottom - 200f, endY = top + 300f, durationMillis = 1500) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/transfers_holds.png")
    }
}
