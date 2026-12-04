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
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.Area
import au.com.hsw.orders.domain.AreaId
import au.com.hsw.orders.domain.BUILT_AREAS
import au.com.hsw.orders.domain.blurbFor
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
 * What opens after sign-in, straight under the bar's centred wordmark. The area used last comes first, full width, marked with the shelf strip;
 * the rest follow two a row, each pair the same height and every word of their blurb shown. [stagger] lets the tiles rise in the first time Home
 * is shown in a session; coming back from an area they are simply there, so the area can shrink back into its tile.
 */
@Composable
fun HomeScreen(
    access: Access, last: AreaId?, onPick: (AreaId) -> Unit, contentPadding: PaddingValues = PaddingValues(), stagger: Boolean = false,
    page: ScrollState = rememberScrollState(), leaveLabel: String = "Sign out", onLeave: (() -> Unit)? = null,
) {
    // Only areas that exist in the app are offered.
    val areas = visibleAreas(access.isAdmin, access.works, access.isOps, access.isStoreAccount, access.inbox.isNotEmpty()).filter { it.id in BUILT_AREAS } // a store device: the four areas
        // A store device's Price check has no sales view, so its tile does not offer one.
        .map { if (access.isStoreAccount && it.id == AreaId.Price) it.copy(blurb = "Scan an item for its price and stock.", opsBlurb = null) else it }
    val first = areas.firstOrNull { it.id == last }
    val rest = areas.filter { it != first }
    val animate = remember { stagger } // decided once, so the entrance never stops half way

    Column(
        Modifier.fillMaxSize().verticalScroll(page).padding(contentPadding)
            .padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceXs, bottom = if (access.works && !access.isStoreAccount) STAR_ROOM else HswSize.spaceLg),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        if (areas.isEmpty()) Muted("The areas are being added to this app one at a time. Until yours is here, use the web app.")
        first?.let { a -> ContinueTile(a, access.isOps, Modifier.riseIn(0, animate)) { onPick(a.id) } }
        rest.chunked(2).forEachIndexed { row, pair ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                pair.forEachIndexed { col, a ->
                    AreaTile(a, access.isOps, Modifier.weight(1f).fillMaxHeight().riseIn(1 + row * 2 + col, animate)) { onPick(a.id) }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        onLeave?.let { HswButton(leaveLabel, it, Modifier.fillMaxWidth().padding(top = HswSize.spaceMd), primary = false) }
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

/** "Continue in Order": the area used last, full width, with the shelf strip. */
@Composable
private fun ContinueTile(a: Area, ops: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.fillMaxWidth().tile(a.id.key, strip = true, onClick = onClick)
            .padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceMd, bottom = HswSize.spaceMd + HswNative.strip),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TileIcon(a.icon)
        Column(Modifier.weight(1f).padding(start = HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            Text("Continue in ${a.labelFor(ops)}", style = MaterialTheme.typography.titleLarge)
            Text(a.blurbFor(ops), style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
        }
    }
}

/** One area: the icon, the name and the whole blurb, in one column. */
@Composable
private fun AreaTile(a: Area, ops: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.tile(a.id.key, strip = false, onClick = onClick).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) {
        TileIcon(a.icon)
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            Text(a.labelFor(ops), style = MaterialTheme.typography.titleMedium)
            Text(a.blurbFor(ops), style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
        }
    }
}

/** The web's .tileicon: the line icon in the link teal on an accent-soft square. */
@Composable
private fun TileIcon(path: String) {
    Box(Modifier.size(40.dp).background(HswColor.accentSoft, MaterialTheme.shapes.small), contentAlignment = Alignment.Center) {
        LineIcon(path, HswColor.link, size = 22.dp)
    }
}
