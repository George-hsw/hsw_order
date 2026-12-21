package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CLOSE
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.domain.Scene
import au.com.hsw.orders.domain.tourSteps
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.rememberReducedMotion

/**
 * The guided tour (the web app's Tour.tsx): each step moves the app to its tab, and a caption card at the bottom explains it, with a small
 * picture. The web also rings the control a step is about when it is on screen; here the caption is always the card, as the web shows it
 * when the control is not on screen. The app behind cannot be touched while the tour is open; back skips it.
 */
@Composable
fun TourLayer(isAdmin: Boolean, manager: Boolean, onShow: (String?) -> Unit, onClose: () -> Unit, orders: Boolean = true, ops: Boolean = false, george: Boolean = false) {
    val steps = remember(isAdmin, manager, orders, ops) { tourSteps(isAdmin, manager, orders, ops, george) } // George is on or off for the whole tour, as when it opened
    var i by remember { mutableIntStateOf(0) }
    var moved by remember { mutableStateOf(false) }
    val step = steps[i]
    val last = i == steps.size - 1
    val reduced = rememberReducedMotion()
    fun finish() { if (moved) onShow(null); onClose() }
    BackHandler { finish() }
    // Move the app to the step's tab first.
    LaunchedEffect(step.tab) { step.tab?.let { moved = true; onShow(it) } }

    Box(
        Modifier.fillMaxSize().pointerInput(Unit) { awaitEachGesture { awaitFirstDown(requireUnconsumed = false).consume() } } // the app behind waits
            .semantics { paneTitle = "Tour" },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Column(
            Modifier.navigationBarsPadding().padding(HswSize.spaceMd).widthIn(max = 440.dp).fillMaxWidth()
                .shadow(16.dp, MaterialTheme.shapes.large).background(HswColor.paper2, MaterialTheme.shapes.large).border(1.dp, HswColor.ink, MaterialTheme.shapes.large)
                .padding(HswSize.spaceLg),
        ) {
            Box {
                AnimatedContent(
                    targetState = i,
                    transitionSpec = {
                        if (reduced) fadeIn(Motion.reducedFade()) togetherWith fadeOut(Motion.reducedFade())
                        else (fadeIn(Motion.settle()) + slideInHorizontally(Motion.settle()) { it / 20 }) togetherWith fadeOut(Motion.snap())
                    },
                    label = "tourstep",
                ) { n ->
                    val s = steps[n]
                    Column {
                        Box(Modifier.fillMaxWidth().height(124.dp).background(HswColor.accentSoft, MaterialTheme.shapes.medium), contentAlignment = Alignment.Center) { Picture(s.scene) }
                        Text(s.title, Modifier.padding(top = HswSize.spaceMd, bottom = HswSize.spaceXs, end = HswSize.spaceXl).semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                        Text(s.body, color = HswColor.ink2, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                HswIconButton(ICON_CLOSE, "Skip the tour", ::finish, Modifier.align(Alignment.TopEnd))
            }
            Row(Modifier.fillMaxWidth().padding(top = HswSize.spaceMd), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
                // The web's .dots: 8 dp, wrapping, the current one in the accent edge and a little larger.
                FlowRow(Modifier.weight(1f).semantics { contentDescription = "Step ${i + 1} of ${steps.size}" }, horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                    steps.indices.forEach { n -> Box(Modifier.size(8.dp).graphicsLayer { val k = if (n == i) 1.35f else 1f; scaleX = k; scaleY = k }.background(if (n == i) HswColor.accentEdge else HswColor.rule, CircleShape)) }
                }
                if (i > 0) HswButton("Back", { i-- }, primary = false) else HswButton("Skip", ::finish, primary = false)
                HswButton(if (last) "Start" else "Next", { if (last) finish() else i++ })
            }
        }
    }
}

// ---------- The little picture for each step (the web's SVG scenes, in its 160 x 100 box). They stand still here. ----------

private fun DrawScope.box(x: Float, y: Float, w: Float, h: Float, r: Float, fill: Color, stroke: Color? = null, alpha: Float = 1f) {
    drawRoundRect(fill, Offset(x, y), Size(w, h), CornerRadius(r), alpha = alpha)
    if (stroke != null) drawRoundRect(stroke, Offset(x, y), Size(w, h), CornerRadius(r), style = Stroke(1f))
}

private fun DrawScope.line(points: List<Pair<Float, Float>>, color: Color, width: Float) {
    val p = Path().apply { points.forEachIndexed { k, (x, y) -> if (k == 0) moveTo(x, y) else lineTo(x, y) } }
    drawPath(p, color, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round))
}

@Composable
private fun Picture(scene: Scene) {
    val ink = HswColor.ink; val rule = HswColor.ink2; val paper3 = HswColor.paper3; val accent = HswColor.accent
    Canvas(Modifier.size(160.dp, 100.dp)) {
        withTransform({ scale(size.width / 160f, size.height / 100f, pivot = Offset.Zero) }) {
            when (scene) {
                Scene.Scan -> {
                    box(30f, 18f, 100f, 64f, 8f, paper3, rule)
                    listOf(40, 48, 53, 62, 68, 78, 84, 94, 100, 108, 116).forEachIndexed { k, x -> drawRect(ink, Offset(x.toFloat(), 30f), Size(if (k % 3 == 0) 4f else 2f, 40f)) }
                    box(34f, 30f, 92f, 3f, 1.5f, accent)
                }
                Scene.Phone -> {
                    box(8f, 26f, 32f, 56f, 6f, paper3, rule); box(16f, 40f, 16f, 10f, 0f, ink, alpha = .7f)
                    box(82f, 22f, 70f, 46f, 5f, paper3, rule); box(108f, 68f, 18f, 8f, 0f, rule, alpha = .5f); box(90f, 30f, 44f, 4f, 2f, rule, alpha = .5f)
                    box(90f, 40f, 54f, 5f, 2.5f, accent); box(90f, 50f, 40f, 5f, 2.5f, accent)
                    drawCircle(accent, 4f, Offset(44f, 50f))
                }
                Scene.Build -> {
                    box(34f, 10f, 92f, 80f, 6f, paper3, rule); box(44f, 20f, 40f, 5f, 2.5f, ink, alpha = .7f)
                    listOf(34f, 46f, 58f).forEachIndexed { k, y -> box(44f, y, 72f - k * 10, 6f, 3f, accent) }
                    box(84f, 72f, 32f, 8f, 3f, ink, alpha = .75f)
                }
                Scene.Send -> {
                    box(30f, 26f, 100f, 56f, 6f, paper3, rule)
                    line(listOf(34f to 32f, 80f to 62f, 126f to 32f), rule, 2f)
                    box(62f, 6f, 36f, 26f, 3f, HswColor.paper2); drawRoundRect(accent, Offset(62f, 6f), Size(36f, 26f), CornerRadius(3f), style = Stroke(2f))
                    box(68f, 13f, 24f, 3f, 0f, ink, alpha = .6f); box(68f, 20f, 16f, 3f, 0f, ink, alpha = .6f)
                }
                Scene.Docs -> listOf(14f, 38f, 62f).forEachIndexed { k, y ->
                    box(26f, y, 108f, 20f, 4f, paper3, rule); box(34f, y + 7, 34f, 5f, 2.5f, ink, alpha = .6f); box(108f, y + 6, 18f, 8f, 4f, if (k == 0) accent else rule, alpha = .7f)
                }
                Scene.Sales -> {
                    listOf(58f to 70f, 40f to 56f, 24f to 44f).forEachIndexed { k, (a, b) ->
                        drawRect(accent, Offset(30f + k * 40, a), Size(16f, 86f - a)); drawRect(HswColor.muted, Offset(48f + k * 40, b), Size(16f, 86f - b))
                    }
                    line(listOf(22f to 86f, 144f to 86f), rule, 2f)
                }
                Scene.Pay -> {
                    listOf(60f, 44f, 28f).forEachIndexed { k, y -> drawRect(accent, Offset(36f + k * 34, y), Size(22f, 86f - y)) }
                    line(listOf(26f to 86f, 136f to 86f), rule, 2f)
                }
                Scene.Stores -> {
                    box(22f, 40f, 46f, 42f, 4f, paper3, rule)
                    line(listOf(18f to 42f, 45f to 20f, 72f to 42f), ink, 2.5f)
                    listOf(96f, 124f).forEach { cx -> drawCircle(accent, 9f, Offset(cx, 38f)); box(cx - 13, 52f, 26f, 22f, 10f, accent, alpha = .7f) }
                }
                Scene.Done -> {
                    drawCircle(HswColor.successSoft, 34f, Offset(80f, 50f))
                    line(listOf(64f to 52f, 76f to 64f, 98f to 38f), HswColor.success, 6f)
                }
                Scene.Welcome -> {
                    box(40f, 22f, 80f, 12f, 6f, accent); box(40f, 44f, 64f, 12f, 6f, accent, alpha = .7f); box(40f, 66f, 48f, 12f, 6f, accent, alpha = .45f)
                }
            }
        }
    }
}
