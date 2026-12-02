package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.BUILT_AREAS
import au.com.hsw.orders.domain.blurbFor
import au.com.hsw.orders.domain.labelFor
import au.com.hsw.orders.domain.visibleAreas
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.MotionEnter
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import au.com.hsw.orders.ui.theme.staggerDelay
import kotlinx.coroutines.delay

/** What opens after sign-in: two square tiles a row, one for each area this person can use. The one used last is marked. */
@Composable
fun HomeScreen(access: Access, last: AreaId?, onPick: (AreaId) -> Unit, onSignOutEverywhere: () -> Unit) {
    // Only areas that exist in the app are offered.
    val areas = visibleAreas(access.isAdmin, access.works, access.isOps).filter { it.id in BUILT_AREAS }
    val reduced = rememberReducedMotion()
    var confirm by remember { mutableStateOf(false) }

    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(HswSize.spaceMd),
        horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        item(span = { GridItemSpan(2) }) {
            Column(Modifier.padding(bottom = HswSize.spaceXs)) {
                Text("Home", style = MaterialTheme.typography.displaySmall)
                Muted("Choose what you want to do.")
            }
        }
        if (areas.isEmpty()) {
            item(span = { GridItemSpan(2) }) {
                Muted("The areas are being added to this app one at a time. Until yours is here, use the web app.")
            }
        }
        itemsIndexed(areas, key = { _, a -> a.id.key }) { i, a ->
            var shown by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) { delay(staggerDelay(i, reduced).toLong()); shown = true }
            MotionEnter(visible = shown) {
                val source = remember { MutableInteractionSource() }
                Column(
                    Modifier.fillMaxWidth().aspectRatio(1f)
                        .pressFeedback(source)
                        .clip(MaterialTheme.shapes.medium)
                        .background(HswColor.paper2)
                        .border(if (last == a.id) 2.dp else 1.dp, if (last == a.id) HswColor.accentEdge else HswColor.rule, MaterialTheme.shapes.medium)
                        .clickable(interactionSource = source, indication = null, role = Role.Button) { onPick(a.id) }
                        .padding(HswSize.spaceSm),
                    verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
                ) {
                    AreaIcon(a.icon, HswColor.accentEdge)
                    Text(a.labelFor(access.isOps), style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(a.blurbFor(access.isOps), style = MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    if (last == a.id) Text("Last used", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                }
            }
        }
        item(span = { GridItemSpan(2) }) {
            Column(
                Modifier.fillMaxWidth().padding(top = HswSize.spaceSm).background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
                verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
            ) {
                Text("Account security", style = MaterialTheme.typography.titleMedium)
                Muted("Lost a phone, or shared your login by mistake? Sign out of every device at once.")
                HswButton("Sign out of every device", { confirm = true }, primary = false)
            }
        }
        item(span = { GridItemSpan(2) }) { Spacer(Modifier.height(HswSize.spaceLg)) }
    }

    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Sign out of every device?") },
            text = { Text("This phone, this computer and any other device you are signed in on will be signed out. You will need your password to sign in again.") },
            confirmButton = { TextButton(onClick = { confirm = false; onSignOutEverywhere() }) { Text("Sign out everywhere", color = HswColor.error) } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel", color = HswColor.ink) } },
            containerColor = HswColor.paper2,
        )
    }
}

/** A line drawing from an SVG path in a 24 x 24 box, stroked 1.75 with round caps, the same as the web icons. */
@Composable
private fun AreaIcon(svgPath: String, color: Color) {
    val path = remember(svgPath) { PathParser().parsePathString(svgPath).toPath() }
    Canvas(Modifier.size(28.dp)) {
        withTransform({ scale(size.width / 24f, size.width / 24f, pivot = Offset.Zero) }) {
            drawPath(path, color, style = Stroke(width = 1.75f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
