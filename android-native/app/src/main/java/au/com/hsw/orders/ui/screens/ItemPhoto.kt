package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.ItemPhotosEntry
import au.com.hsw.orders.ui.theme.HswColor
import dagger.hilt.android.EntryPointAccessors

/**
 * The item's photo from LS (the web's ItemPhoto). Shows nothing while it loads and nothing when LS has no photo, so there is never an
 * empty frame. Pressing the photo opens it larger; [name] is the item's name, shown as that popup's title.
 */
@Composable
fun ItemPhoto(code: String, name: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    // Outside the running app (a screenshot test) there are no photos to ask for.
    val photos = remember { runCatching { EntryPointAccessors.fromApplication(context.applicationContext, ItemPhotosEntry::class.java).itemPhotos() }.getOrNull() } ?: return
    var image by remember(code) { mutableStateOf<ImageBitmap?>(null) }
    var big by remember(code) { mutableStateOf(false) }
    LaunchedEffect(code) { image = photos.of(code) }
    val img = image ?: return
    val shape = MaterialTheme.shapes.medium
    Image(
        img, "Photo of $name",
        modifier.size(80.dp).clip(shape).background(HswColor.paper2).border(1.dp, HswColor.rule, shape)
            .clickable(onClickLabel = "Show the photo of $name larger", role = Role.Button) { big = true },
        contentScale = ContentScale.Fit,
    )
    if (big) HswDialog(name, { big = false }) {
        Image(
            img, "Photo of $name",
            Modifier.fillMaxWidth().heightIn(max = 480.dp).clip(shape).background(HswColor.paper2).border(1.dp, HswColor.rule, shape),
            contentScale = ContentScale.Fit,
        )
    }
}
