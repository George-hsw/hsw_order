package au.com.hsw.orders

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import au.com.hsw.orders.ui.App
import au.com.hsw.orders.ui.IdleTouches
import au.com.hsw.orders.ui.theme.AppTheme
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { AppTheme { App() } }
    }

    /** Any touch or key on the app: the idle sign-out counts it as use. */
    override fun onUserInteraction() {
        super.onUserInteraction()
        IdleTouches.touched()
    }
}
