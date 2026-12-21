package au.com.hsw.orders.ui

import android.app.Application
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.R
import au.com.hsw.orders.ui.screens.LoginContent
import au.com.hsw.orders.ui.screens.StartingState
import au.com.hsw.orders.ui.theme.AppTheme
import au.com.hsw.orders.ui.theme.HswColor
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The launch: the splash mark as Android 11 and older show it, the loading state while the session is checked, and sign-in after the wordmark
 * has settled and the fields have risen in (with a frame from half way). Images in app/src/test/screenshots/launch.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w390dp-h844dp-xhdpi", application = Application::class)
class LaunchScreenshotTest {
    @get:Rule val compose = createComposeRule()

    @After fun reset() = Launch.settle()

    private fun capture(name: String) = compose.onRoot().captureRoboImage("src/test/screenshots/launch/$name.png")

    /** The first screen under the splash, with the launch wordmark over it, as App() draws them. */
    private fun launching(content: @Composable () -> Unit) {
        Launch.hold()
        compose.setContent { AppTheme { Box(Modifier.fillMaxSize()) { content(); LaunchOverlay() } } }
        compose.waitForIdle()
    }

    /** The static mark (drawable/splash_mark.xml) at the splash icon's 288 dp, centred on paper as the compat splash shows it. */
    // Android 11: drawable/splash_mark.xml is the static mark there (12 and later get the animated drawable-v31 one, which Compose can't draw).
    @Config(sdk = [30])
    @Test fun splashMark() {
        compose.setContent {
            Box(Modifier.fillMaxSize().background(HswColor.paper), contentAlignment = Alignment.Center) {
                Image(painterResource(R.drawable.splash_mark), contentDescription = null, modifier = Modifier.size(288.dp))
            }
        }
        capture("splash_mark")
    }

    @Test fun loadingState() {
        compose.setContent { AppTheme { StartingState() } }
        compose.mainClock.advanceTimeBy(1_000)
        capture("loading")
    }

    @Test fun signInEntranceEnd() {
        launching { LoginContent(busy = false, idleOut = false, onSignIn = { _, _ -> }) }
        Launch.release()
        compose.mainClock.advanceTimeBy(1_500)
        compose.waitForIdle()
        assertEquals(Launch.Phase.Idle, Launch.phase) // the wordmark landed and handed over to sign-in's own
        capture("sign_in_entrance_end")
    }

    @Test fun signInEntranceMidway() {
        launching { LoginContent(busy = false, idleOut = false, onSignIn = { _, _ -> }) }
        compose.mainClock.autoAdvance = false
        Launch.release()
        compose.mainClock.advanceTimeBy(160)
        capture("sign_in_entrance_mid")
    }
}
