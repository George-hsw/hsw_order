package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.Reveal
import au.com.hsw.orders.ui.components.RollingFigure
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.ValueRow
import au.com.hsw.orders.ui.screens.AreaTabs
import au.com.hsw.orders.ui.screens.Segmented
import au.com.hsw.orders.ui.theme.AppTheme
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import androidx.compose.material3.MaterialTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The motion pieces at a 390 dp phone: buttons in each state, the tab strips with their sliding mark (at rest and part way), the placeholder
 * lines, a disclosure opening, and a figure counting. Run with -Proborazzi.record=true to write app/src/test/screenshots/motion/.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class MotionScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun capture(name: String) = compose.onRoot().captureRoboImage("src/test/screenshots/motion/$name.png")

    @Test fun buttonStates() {
        compose.setContent {
            AppTheme {
                Column(Modifier.background(HswColor.paper).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                    HswButton("Sign in", {}, Modifier.fillMaxWidth())
                    HswButton("Signing in…", {}, Modifier.fillMaxWidth(), busy = true)
                    HswButton("Copy", {}, Modifier.fillMaxWidth(), primary = false, done = true)
                    HswButton("Copy for NAV", {}, enabled = false)
                    HswButton("Saving…", {}, primary = false, busy = true)
                }
            }
        }
        capture("buttons")
    }

    @Test fun tabsSlide() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            AppTheme {
                var tab by remember { mutableStateOf("order") }
                var area by remember { mutableStateOf(0) }
                Column(Modifier.background(HswColor.paper).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                    Segmented(listOf("order" to "Order", "orders" to "Orders"), tab, { tab = it }, shelf = true)
                    AreaTabs(listOf(0 to "Stock transfers", 1 to "Store closing", 2 to "Holds"), area, { area = it }, badgeOn = 0, badge = 3, shelf = true)
                    Segmented(listOf("a" to "My store", "b" to "Items", "c" to "Scan item", "d" to "All stores"), "a", {})
                }
            }
        }
        compose.mainClock.advanceTimeBy(500)
        capture("tabs_rest")
        compose.onNodeWithText("Orders").performClick()
        compose.onNodeWithText("Holds").performClick()
        compose.mainClock.advanceTimeBy(64)
        capture("tabs_moving")
        compose.mainClock.advanceTimeBy(1_000)
        capture("tabs_moved")
    }

    @Test fun loadingAndFigures() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            AppTheme {
                var open by remember { mutableStateOf(false) }
                var total by remember { mutableStateOf("$999.00") }
                Column(Modifier.background(HswColor.paper).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                    LoadingBlock(136.dp)
                    StatGrid(listOf(Stat("Lines", "4"), Stat("Units", "36"), Stat("Cost", total)), columns = 3)
                    ValueRow("Total", total, strong = true)
                    RollingFigure("+5.2%", MaterialTheme.typography.headlineSmall, countUp = true)
                    Disclosure("How suggestions and scanning work", open, { open = !open; total = "$1,200.00" })
                    Reveal(open) { ValueRow("Barcode", "9312345678901"); ValueRow("Status", "Active") }
                }
            }
        }
        compose.mainClock.advanceTimeBy(2_000)
        capture("loading_figures_rest")
        compose.onNodeWithText("How suggestions and scanning work").performClick()
        compose.mainClock.advanceTimeBy(120)
        capture("loading_figures_moving")
        compose.mainClock.advanceTimeBy(2_000)
        capture("loading_figures_end")
    }
}
