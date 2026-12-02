package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import au.com.hsw.orders.data.AdminData
import au.com.hsw.orders.data.AdminRepository
import au.com.hsw.orders.data.AdminStore
import au.com.hsw.orders.data.AppUser
import au.com.hsw.orders.data.AuthRepository
import au.com.hsw.orders.data.Member
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.Badge
import au.com.hsw.orders.domain.Notice
import au.com.hsw.orders.domain.NoticeLevel
import au.com.hsw.orders.domain.Target
import au.com.hsw.orders.ui.AreaFakes.Area
import au.com.hsw.orders.ui.AreaFakes.admin
import au.com.hsw.orders.ui.AreaFakes.blank
import au.com.hsw.orders.ui.AreaFakes.seed
import au.com.hsw.orders.ui.screens.AdminState
import au.com.hsw.orders.ui.screens.AdminViewModel
import au.com.hsw.orders.ui.screens.NoticesBell
import au.com.hsw.orders.ui.screens.StoresScreen
import au.com.hsw.orders.ui.screens.TourLayer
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

/** Admin's Stores, the notifications panel and the tour card at 390 dp. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
@OptIn(ExperimentalRoborazziApi::class)
class AdminOverlaysScreenshotTest {
    @get:Rule val compose = createComposeRule()
    init { TimeZone.setDefault(TimeZone.getTimeZone(AreaFakes.zone)) }

    @Test fun stores() {
        // The repositories are blank, so the NAV sync reads as Unknown and the sales tile stays out, as when they cannot be read.
        val vm = AdminViewModel(blank<AdminRepository>(), blank<AuthRepository>(), blank<SalesRepository>())
        val stores = listOf(
            AdminStore("s1", "Fyshwick", "FYS", "Shop 4, 2 Barrier St", "Fyshwick", abn = "51 824 753 556"),
            AdminStore("s2", "Belconnen", "BEL", "Westfield Belconnen", "Belconnen"),
            AdminStore("s3", "Woden", "WOD", "Westfield Woden", "Phillip", abn = "33 102 417 032", active = false),
        )
        val people = listOf(AppUser("u1", "sam.lee@hsw.com.au", "Sam Lee"), AppUser("u2", "priya.nair@hsw.com.au", "Priya Nair"), AppUser("u3", "tom.walsh@hsw.com.au", "Tom Walsh"))
        val members = listOf(Member("u1", "s1", "manager"), Member("u2", "s1", "staff"), Member("u3", "s2", "staff"))
        compose.setContent { AppTheme { Area(AreaId.Admin, "Admin", admin, tabs = listOf("Analytics", "Stores", "Users"), tab = 1) { StoresScreen(vm) } } }
        compose.waitForIdle()
        vm.seed(AdminState(AdminData(stores, people, members), syncFailed = true))
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/screenshots/admin_stores.png")
    }

    @Test fun notices() {
        val shown = listOf(
            Notice("a", NoticeLevel.Bad, "2 orders copied for NAV and not marked ordered", "Joseph Joseph and Tansel, copied 3 days ago", Target("orders"), "Orders"),
            Notice("b", NoticeLevel.Warn, "Woden is closing: 14 items to take", "Answer by Friday", Target("transfers"), "Transfers"),
            Notice("c", NoticeLevel.Info, "Call Mrs Patel about the pantry quote", group = "Reminders", done = "r1"),
        )
        compose.setContent {
            AppTheme {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopEnd) {
                    NoticesBell(NoticesState(shown, Badge(3, urgent = true), loading = false), onHide = {}, onDone = {}, onGo = {}, onReload = {})
                }
            }
        }
        compose.onNodeWithContentDescription("Notifications, 3 to look at, some urgent").performClick()
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/notices_panel.png")
    }

    @Test fun tour() {
        compose.setContent { AppTheme { TourLayer(isAdmin = false, manager = true, onShow = {}, onClose = {}) } }
        compose.waitForIdle()
        captureScreenRoboImage("src/test/screenshots/tour_card.png")
    }
}
