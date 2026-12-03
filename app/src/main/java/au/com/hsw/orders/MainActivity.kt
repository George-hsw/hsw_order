package au.com.hsw.orders

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.viewModels
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import android.graphics.Color
import androidx.compose.ui.graphics.toArgb
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.data.DeepLinks
import au.com.hsw.orders.ui.App
import au.com.hsw.orders.ui.AppViewModel
import au.com.hsw.orders.ui.Gate
import au.com.hsw.orders.ui.Launch
import au.com.hsw.orders.ui.leaveSplash
import au.com.hsw.orders.ui.theme.reducedMotion
import au.com.hsw.orders.ui.IdleTouches
import au.com.hsw.orders.ui.theme.AppTheme
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels() // the same one App() gets from hiltViewModel()

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        // The splash stays only while the app is really checking the session, and at most SPLASH_MAX_MS: on a slow network the loading state
        // (the wordmark and a thin line) takes over rather than a splash that looks stuck.
        val created = SystemClock.uptimeMillis()
        splash.setKeepOnScreenCondition { vm.gate.value == Gate.Checking && SystemClock.uptimeMillis() - created < SPLASH_MAX_MS }
        if (savedInstanceState == null && !reducedMotion(this)) {
            // A fresh start: the first screen's wordmark waits under the splash, then settles into place as the splash leaves (ui/Launch.kt).
            Launch.hold()
            val arrive = {
                if (Launch.phase == Launch.Phase.Holding) { Launch.release(); window.decorView.postDelayed(Launch::settle, SETTLE_BY_MS) }
            }
            splash.setOnExitAnimationListener { leaveSplash(it, reduced = false, onRelease = arrive) }
            window.decorView.postDelayed(arrive, RELEASE_BY_MS) // in case the system shows no splash (then it never calls the listener)
        } else {
            splash.setOnExitAnimationListener { leaveSplash(it, reduced = reducedMotion(this), onRelease = {}) }
        }
        // Edge to edge, light only like the web app: dark status-bar icons on paper even when the phone is in dark mode, and a paper scrim behind
        // three-button navigation so its buttons stay readable.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(HswColor.paper.copy(alpha = 0.9f).toArgb(), HswColor.paper.copy(alpha = 0.9f).toArgb()),
        )
        if (savedInstanceState == null) DeepLinks.from(intent) // opened by tapping a notification
        setContent { AppTheme { App() } }
    }

    /** A notification tapped while the app is open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        DeepLinks.from(intent)
    }

    /** Any touch or key on the app: the idle sign-out counts it as use. */
    override fun onUserInteraction() {
        super.onUserInteraction()
        IdleTouches.touched()
    }

    private companion object {
        const val SPLASH_MAX_MS = 1200L
        const val RELEASE_BY_MS = 3000L
        const val SETTLE_BY_MS = 1000L
    }
}
