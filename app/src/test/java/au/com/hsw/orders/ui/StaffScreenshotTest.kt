package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StaffUnlocked
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.StaffEvent
import au.com.hsw.orders.domain.StaffMember
import au.com.hsw.orders.domain.UnlockResult
import au.com.hsw.orders.domain.unlockMessage
import au.com.hsw.orders.ui.screens.KeypadState
import au.com.hsw.orders.ui.screens.KeypadStep
import au.com.hsw.orders.ui.screens.StaffAdminState
import au.com.hsw.orders.ui.screens.StaffBody
import au.com.hsw.orders.ui.screens.StaffLockBody
import au.com.hsw.orders.ui.theme.AppTheme
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** Staff logins on a store device (migration 095) drawn at a 390 dp phone: the keypad, the store's Home, the staff account sheet and the staff list. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class StaffScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private val zone = ZoneId.of("Australia/Sydney")
    private val now = Instant.parse("2026-12-03T03:30:00Z") // 2:30 pm in Sydney
    private val fyshwick = StoreRow("s1", "Fyshwick", "FYS")
    private val store = Access("store.fyshwick@hsw.com.au", "", isOwner = false, isAdmin = false, isArea = false, isOps = false, stores = listOf(fyshwick), isStoreAccount = true)
    private val sam = StaffUnlocked("sess", "st1", "Sam Taylor", "s1")

    private fun shot(name: String, content: @Composable () -> Unit) {
        compose.setContent { AppTheme { content() } }
        compose.onRoot().captureRoboImage("src/test/screenshots/$name.png")
    }

    @Composable private fun keypad(s: KeypadState) = StaffLockBody(listOf(fyshwick), "s1", {}, s, onDigit = {}, onDelete = {}, onBackToId = {}, onSignOut = {})

    @Test fun keypadId() = shot("keypad_id") { keypad(KeypadState(id = "10")) }

    @Test fun keypadPasscode() = shot("keypad_passcode") { keypad(KeypadState(step = KeypadStep.Passcode, id = "1001", passcode = "482")) }

    @Test fun keypadWrong() = shot("keypad_wrong") {
        keypad(KeypadState(step = KeypadStep.Passcode, id = "1001", message = unlockMessage(UnlockResult.Invalid, zone)))
    }

    @Test fun keypadLocked() = shot("keypad_locked") {
        keypad(KeypadState(message = unlockMessage(UnlockResult.Locked(Instant.parse("2026-12-03T03:45:00Z")), zone)))
    }

    @Test fun homeStoreDevice() = shot("home_store_device") {
        HomePage(store, last = AreaId.Quote, today = LocalDate.of(2026, 12, 3), stagger = false, actions = { AccountButton(store, sam) {} }) {}
    }

    @Test fun accountSheetStaff() = shot("account_sheet_staff") {
        Box(Modifier.background(HswColor.paper2)) {
            AccountSheetContent(store, onTour = null, onSignOutEverywhere = {}, onSignOut = {}, staff = sam, onSwitchStaff = {})
        }
    }

    private val staff = listOf(
        StaffMember("st1", "1001", "Sam Taylor", true, null, now, now.minusSeconds(1500)),
        StaffMember("st2", "1002", "Priya Nair", true, Instant.parse("2026-12-03T03:42:00Z"), now, Instant.parse("2026-12-02T22:05:00Z")),
        StaffMember("st3", "1003", "Jordan Lee", false, null, now, null),
    )

    @Config(qualifiers = "w390dp-h1900dp-xhdpi")
    @Test fun staffManage() = shot("staff_manage") {
        Box(Modifier.fillMaxSize().background(HswColor.paper2).padding(HswSize.spaceLg)) {
            StaffBody(
                listOf(fyshwick), "s1", {}, StaffAdminState(
                    "s1", staff, listOf(
                        StaffEvent(now.minusSeconds(1500), "st1", "unlock_ok", null, null),
                        StaffEvent(now.minusSeconds(2400), "st2", "locked_out", null, null),
                        StaffEvent(now.minusSeconds(2500), "st2", "unlock_failed", "wrong_passcode", null),
                        StaffEvent(Instant.parse("2026-12-02T22:00:00Z"), null, "unlock_failed", "unknown_id", "1009"),
                    ),
                ),
                onRetry = {}, onAdd = { _, _, _, _ -> }, onReset = {}, onRename = {}, onActive = { _, _ -> }, zone = zone, now = now,
            )
        }
    }

    @Test fun staffNotSwitchedOn() = shot("staff_not_on") {
        Box(Modifier.fillMaxSize().background(HswColor.paper2).padding(HswSize.spaceLg)) {
            StaffBody(listOf(fyshwick), "s1", {}, StaffAdminState("s1", off = true), onRetry = {}, onAdd = { _, _, _, _ -> }, onReset = {}, onRename = {}, onActive = { _, _ -> }, zone = zone, now = now)
        }
    }
}
