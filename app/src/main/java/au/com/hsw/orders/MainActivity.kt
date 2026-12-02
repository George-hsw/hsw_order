package au.com.hsw.orders

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import android.graphics.Color
import androidx.compose.ui.graphics.toArgb
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.data.DeepLinks
import au.com.hsw.orders.ui.App
import au.com.hsw.orders.ui.IdleTouches
import au.com.hsw.orders.ui.theme.AppTheme
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
}
