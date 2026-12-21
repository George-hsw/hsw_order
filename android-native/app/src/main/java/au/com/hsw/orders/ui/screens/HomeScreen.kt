package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import au.com.hsw.orders.ui.components.ICON_CHEVRON_RIGHT
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.Area
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.BUILT_AREAS
import au.com.hsw.orders.domain.Notice
import au.com.hsw.orders.domain.NoticeLevel
import au.com.hsw.orders.domain.Target
import au.com.hsw.orders.domain.greeting
import au.com.hsw.orders.domain.labelFor
import au.com.hsw.orders.domain.visibleAreas
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.shelfStrip
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.areaBounds
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.theme.riseIn

/**
 * What opens after sign-in, under the bar's centred wordmark: a greeting with the store and the day, a purchasing promotion that has just opened,
 * the first few things the bell holds ("Needs you"), then a small tile for each area, three a row, the one used last marked with the shelf
 * strip. [stagger] lets it all rise in the first time Home is shown in a session; coming back from an area it is simply there, so the area can
 * shrink back into its tile. The greeting fades as the page scrolls under the bar.
 */
@Composable
fun HomeScreen(
    access: Access, last: AreaId?, onPick: (AreaId) -> Unit, contentPadding: PaddingValues = PaddingValues(), stagger: Boolean = false,
    page: ScrollState = rememberScrollState(), leaveLabel: String = "Sign out", onLeave: (() -> Unit)? = null,
    name: String = access.fullName, notices: List<Notice> = emptyList(), onGo: ((Target) -> Unit)? = null, now: LocalDateTime = LocalDateTime.now(),
) {
    // Only areas that exist in the app are offered.
    val areas = visibleAreas(access.isAdmin, access.works, access.isOps, access.isStoreAccount, access.inbox.isNotEmpty()).filter { it.id in BUILT_AREAS } // a store device: the four areas
    val animate = remember { stagger } // decided once, so the entrance never stops half way
    val promo = if (onGo == null) null else notices.firstOrNull { it.key.startsWith("promo:") && it.go != null }
    val needs = if (onGo == null) emptyList() else notices.filter { it != promo && it.go != null }
    val day = remember(now.toLocalDate()) { now.format(DateTimeFormatter.ofPattern("EEEE d MMMM", Locale.ENGLISH)) }
    val place = access.stores.singleOrNull()?.name
    val reduced = rememberReducedMotion()
    val fold = with(LocalDensity.current) { 72.dp.toPx() } // how far the page scrolls before the greeting has gone
    var n = 0 // the order things rise in

    Column(
        Modifier.fillMaxSize().verticalScroll(page).padding(contentPadding)
            .padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceXs, bottom = if (access.works && !access.isStoreAccount) STAR_ROOM else HswSize.spaceLg),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        Column(
            Modifier.riseIn(n++, animate).graphicsLayer { alpha = 1f - (page.value / fold).coerceIn(0f, 1f); if (!reduced) translationY = page.value * 0.3f },
            verticalArrangement = Arrangement.spacedBy(HswSize.space3xs),
        ) {
            Text(greeting(now.hour, name), style = MaterialTheme.typography.displaySmall, modifier = Modifier.semantics { heading() })
            Text(if (place != null) "$place, $day" else day, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
        }
        if (areas.isEmpty()) Muted("The areas are being added to this app one at a time. Until yours is here, use the web app.")
        promo?.let { p -> PromoCard(p, Modifier.riseIn(n++, animate)) { onGo?.invoke(p.go!!) } }
        if (needs.isNotEmpty()) {
            HomeSection("Needs you", Modifier.riseIn(n++, animate))
            needs.take(HOME_NEEDS).forEach { x -> NeedRow(x, Modifier.riseIn(n++, animate)) { onGo?.invoke(x.go!!) } }
            if (needs.size > HOME_NEEDS) Muted("${needs.size - HOME_NEEDS} more in the bell.")
        }
        if (areas.isNotEmpty()) HomeSection("Go to", Modifier.riseIn(n++, animate))
        val from = n
        areas.chunked(3).forEachIndexed { row, trio ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                trio.forEachIndexed { col, a ->
                    AreaTile(a, access.isOps, a.id == last, Modifier.weight(1f).fillMaxHeight().riseIn(from + row * 3 + col, animate)) { onPick(a.id) }
                }
                repeat(3 - trio.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        onLeave?.let { HswButton(leaveLabel, it, Modifier.fillMaxWidth().padding(top = HswSize.spaceMd), primary = false) }
    }
}

/** How many notices Home lists; the bell holds the rest. */
private const val HOME_NEEDS = 3

@Composable
private fun HomeSection(text: String, modifier: Modifier = Modifier) =
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = modifier.padding(top = HswSize.spaceXs).semantics { heading() })

/** A purchasing promotion that has just opened: the bell's notice, set apart on the accent-soft surface, with the way to its items. */
@Composable
private fun PromoCard(n: Notice, modifier: Modifier, onOpen: () -> Unit) {
    val shape = MaterialTheme.shapes.medium
    Column(
        modifier.fillMaxWidth().background(HswColor.accentSoft, shape).border(1.dp, HswColor.accentEdge, shape).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) {
        Text(n.title, style = MaterialTheme.typography.titleMedium)
        n.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = HswColor.ink2) }
        HswButton("Open promotions", onOpen, Modifier.padding(top = HswSize.space2xs))
    }
}

/** One thing that needs the person: a dot in the level's colour, the level and group, what it is, and the whole row opens it. */
@Composable
private fun NeedRow(n: Notice, modifier: Modifier, onOpen: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.medium
    val dot = when (n.level) { NoticeLevel.Bad -> HswColor.error; NoticeLevel.Warn -> HswColor.warn; NoticeLevel.Info -> HswColor.accentEdge }
    Row(
        modifier.fillMaxWidth().pressFeedback(source).clip(shape).background(HswColor.paper2).border(1.dp, HswColor.rule, shape)
            .clickable(interactionSource = source, indication = androidx.compose.material3.ripple(color = HswColor.ink), role = Role.Button, onClick = onOpen)
            .padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        Box(Modifier.size(10.dp).background(dot, CircleShape))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            Text("${noticeLevelWord(n.level)}, ${n.group}", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
            Text(n.title, style = MaterialTheme.typography.titleMedium)
        }
        LineIcon(ICON_CHEVRON_RIGHT, HswColor.muted, size = 20.dp)
    }
}

/** Room under the last tile for the George star (56 dp and its margin), so it never sits on a blurb. */
private val STAR_ROOM = 88.dp

/** The tile's surface: paper-2, a hairline edge, the card radius, pressed down a touch, and the bounds that grow into the area. */
@Composable
private fun Modifier.tile(key: String, strip: Boolean, onClick: () -> Unit): Modifier {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.medium
    return this
        .pressFeedback(source)
        .areaBounds(key, shape)
        .clip(shape)
        .background(HswColor.paper2)
        .then(if (strip) Modifier.shelfStrip() else Modifier) // over the hairline edge, as a shelf label's strip runs to its edge
        .border(1.dp, HswColor.rule, shape)
        .clickable(interactionSource = source, indication = androidx.compose.material3.ripple(color = HswColor.ink), role = Role.Button, onClick = onClick)
}

/** One area: the icon over its name. The one used last carries the shelf strip. */
@Composable
private fun AreaTile(a: Area, ops: Boolean, isLast: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.tile(a.id.key, strip = isLast, onClick = onClick)
            .padding(start = HswSize.space2xs, end = HswSize.space2xs, top = HswSize.spaceSm, bottom = HswSize.spaceSm + if (isLast) HswNative.strip else 0.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) {
        TileIcon(a.icon)
        Text(a.labelFor(ops), style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.Center)
    }
}

/** The web's .tileicon: the line icon in the link teal on an accent-soft square. */
@Composable
private fun TileIcon(path: String) {
    Box(Modifier.size(40.dp).background(HswColor.accentSoft, MaterialTheme.shapes.small), contentAlignment = Alignment.Center) {
        LineIcon(path, HswColor.link, size = 22.dp)
    }
}
