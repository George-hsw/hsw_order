package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.MfaNeed
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.Badge
import au.com.hsw.orders.ui.screens.ChangePasswordContent
import au.com.hsw.orders.ui.screens.LoginContent
import au.com.hsw.orders.ui.screens.MfaContent
import au.com.hsw.orders.ui.screens.NoticesBell
import au.com.hsw.orders.ui.screens.OrderTab
import au.com.hsw.orders.ui.screens.Segmented
import au.com.hsw.orders.ui.theme.AppTheme
import au.com.hsw.orders.ui.theme.HswSize
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The shell drawn on the JVM at a 390 dp phone, so its look can be checked without a signed-in session. Run with -Proborazzi.record=true to
 * write the images to app/src/test/screenshots (committed), and -Proborazzi.verify=true to compare against them. A plain test run draws every
 * screen (a crash fails the test) without writing anything.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class ShellScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private val fyshwick = StoreRow("s1", "Fyshwick", "FYS")
    private val admin = Access("george.mridun@hsw.com.au", "George Mridun", isOwner = true, isAdmin = true, isOps = true, stores = listOf(fyshwick, StoreRow("s2", "Belconnen", "BEL")))
    private val staff = Access("sam.lee@hsw.com.au", "Sam Lee", isOwner = false, isAdmin = false, isOps = false, stores = listOf(fyshwick), managerOf = setOf("s1"))

    private fun shot(name: String, content: @Composable () -> Unit) {
        compose.setContent { AppTheme { content() } }
        compose.onRoot().captureRoboImage("src/test/screenshots/$name.png")
    }

    private fun actions(access: Access, count: Int = 3): @Composable RowScope.() -> Unit = {
        NoticesBell(NoticesState(badge = Badge(count, urgent = false), loading = false), onHide = {}, onDone = {}, onGo = {}, onReload = {})
        AccountButton(access) {}
    }

    @Test fun signIn() = shot("sign_in") { LoginContent(busy = false, idleOut = false, onSignIn = { _, _ -> }) }

    @Test fun signInAfterIdle() = shot("sign_in_idle") { LoginContent(busy = false, idleOut = true, onSignIn = { _, _ -> }) }

    @Test fun changePassword() = shot("change_password") { ChangePasswordContent(busy = false, onSave = { _, _ -> }, onSignOut = {}) }

    @Test fun twoStepCode() = shot("two_step") { MfaContent(MfaNeed.Challenge, busy = false, uri = null, secret = null, failed = false, onVerify = {}, onSignOut = {}) }

    @Test fun homeAdmin() = shot("home_admin") { HomePage(admin, last = AreaId.Order, stagger = false, actions = actions(admin), now = monday) {} }

    @Test fun homeSingleStore() = shot("home_store") { HomePage(staff, last = AreaId.Price, stagger = false, actions = actions(staff, 0), now = monday) {} }

    private val monday = java.time.LocalDateTime.of(2026, 12, 14, 9, 0)
    private val needs = listOf(
        au.com.hsw.orders.domain.Notice("promo:s1:SHEL001:2026-12-10", au.com.hsw.orders.domain.NoticeLevel.Info, "New promotion buying period open now: SHEL001", "14 items on a promotional cost until 24 Dec. Ask George for the best promo buys.", au.com.hsw.orders.domain.Target("order", "s1", "SHEL001", "promo"), "Orders"),
        au.com.hsw.orders.domain.Notice("copied", au.com.hsw.orders.domain.NoticeLevel.Bad, "2 orders copied for NAV and not marked ordered", null, au.com.hsw.orders.domain.Target("orders"), "Orders"),
        au.com.hsw.orders.domain.Notice("closing", au.com.hsw.orders.domain.NoticeLevel.Warn, "Woden is closing: 14 items to take", null, au.com.hsw.orders.domain.Target("transfers"), "Transfers"),
    )

    /** The new Home with the bar under it, as the shell stacks them: the greeting, a promotion, what needs the person, the small tiles. */
    @Test fun homeToday() = shot("home_today") {
        androidx.compose.foundation.layout.Column {
            androidx.compose.foundation.layout.Box(Modifier.weight(1f)) { HomePage(staff, last = AreaId.Order, stagger = false, actions = actions(staff), name = "Sam Lee", notices = needs, onGo = {}, now = monday) {} }
            AppBottomBar(au.com.hsw.orders.domain.visibleAreas(false, true, false, false, true), false, open = null, onHome = {}, onPick = {})
        }
    }

    @Test fun homeFolded() {
        compose.setContent { AppTheme { HomePage(admin, last = AreaId.Order, stagger = false, actions = actions(admin), now = monday) {} } }
        compose.onRoot().performTouchInput { swipeUp() }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/home_scrolled.png")
    }

    @Test fun accountSheet() = shot("account_sheet") { AccountSheetContent(staff, onTour = {}, onSignOutEverywhere = {}, onSignOut = {}) }

    @OptIn(ExperimentalRoborazziApi::class)
    @Test fun accountSheetOverHome() {
        compose.setContent {
            AppTheme {
                HomePage(staff, last = AreaId.Price, stagger = false, actions = actions(staff, 0), now = monday) {}
                AccountSheet(staff, onDismiss = {}, onTour = {}, onSignOutEverywhere = {}, onSignOut = {})
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/account_sheet_open.png")
    }

    @Test fun accountSheetAdmin() = shot("account_sheet_admin") { AccountSheetContent(admin, onTour = {}, onSignOutEverywhere = {}, onSignOut = {}) }

    @Test fun areaBar() = shot("area_bar") { AreaPage(AreaId.Order, "Order", onBack = {}, actions = actions(staff)) { AreaSample() } }

    @Test fun areaBarScrolled() {
        compose.setContent { AppTheme { AreaPage(AreaId.Order, "Order", onBack = {}, actions = actions(staff)) { AreaSample() } } }
        compose.onRoot().performTouchInput { swipeUp() }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/area_bar_scrolled.png")
    }

    /** Stand-in content for an area: its tabs (the shared Segmented, with the shelf strip on the chosen one) and a list. */
    @Composable
    private fun AreaSample() {
        Column(Modifier.fillMaxSize()) {
            Segmented(OrderTab.entries.map { it to it.label }, OrderTab.Order, {}, Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm), shelf = true)
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm), contentPadding = androidx.compose.foundation.layout.PaddingValues(HswSize.spaceMd)) {
                items(30) { i -> Text("Vendor ${i + 1}") }
            }
        }
    }
}
