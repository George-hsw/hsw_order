package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.rememberBarcodeScanner
import au.com.hsw.orders.ui.components.Reveal
import au.com.hsw.orders.ui.components.RollingFigure
import android.content.Context
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.background
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import au.com.hsw.orders.domain.MovCheck
import au.com.hsw.orders.ui.components.ICON_MINUS
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.theme.Motion
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.OrderStatus
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.domain.CHART_WEEKS
import au.com.hsw.orders.domain.COVER_WEEKS
import au.com.hsw.orders.domain.MIN_WEEKS
import au.com.hsw.orders.domain.SHOW_SALES
import au.com.hsw.orders.domain.SortBy
import au.com.hsw.orders.domain.coverChoices
import au.com.hsw.orders.domain.coverText
import au.com.hsw.orders.domain.gpPercent
import au.com.hsw.orders.domain.itemWarnings
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.costShown
import au.com.hsw.orders.domain.shortDay
import au.com.hsw.orders.domain.promoCostTip
import au.com.hsw.orders.domain.lowLabel
import au.com.hsw.orders.domain.lowWhy
import au.com.hsw.orders.domain.movCheck
import au.com.hsw.orders.domain.noStock
import au.com.hsw.orders.domain.parseQty
import au.com.hsw.orders.domain.shownStock
import au.com.hsw.orders.domain.soldOver
import au.com.hsw.orders.domain.syncedLabel
import au.com.hsw.orders.domain.units
import au.com.hsw.orders.domain.Level
import au.com.hsw.orders.ui.components.BottomBar
import au.com.hsw.orders.ui.components.BottomBarRoom
import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.FilterChips
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswNative
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.style.TextOverflow
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import java.time.format.DateTimeFormatter

/**
 * An order is for one vendor, like the NAV purchase order it becomes. Choose the vendor and the whole range the store orders from them is
 * listed: type a quantity beside each item, or scan to jump to one. Each vendor's order saves as you go, so you can leave it on hold and
 * start the next vendor's. The same screen as the web app's Order tab.
 */
@Composable
fun OrderScreen(access: Access, jump: OrderJump?, onMessage: (String) -> Unit, onSaved: () -> Unit, vm: OrderViewModel) {
    val context = LocalContext.current
    val prefsStore = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val s by vm.state.collectAsState()
    ShareScreen(s.storeId, s.vendor) // George answers about the store and vendor chosen here
    val d = remember(s) { vm.derive(s) }
    LaunchedEffect(Unit) { vm.start(access, jump, onSaved, prefsStore.getString(STORE_KEY, null)) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }

    if (access.stores.isEmpty()) { StateBlock("No stores yet", "Add a store on the Stores tab first."); return }

    var scanning by remember { mutableStateOf(false) } // a scan session: after each item the scanner opens again, as the web scanner stays open
    val scanner = rememberBarcodeScanner(onMessage)
    fun scan() {
        scanning = true
        scanner.read({ scanning = false }) { v -> if (vm.handleScan(v)) Beep.ok() else { Beep.miss(); scanning = false } }
    }
    val afterSheet = { fromScan: Boolean -> if (fromScan && scanning) scan() }

    OrderBody(access, s, d, vm, ::scan) { prefsStore.edit().putString(STORE_KEY, it).apply() }

    s.sheet?.let { sh ->
        ItemSheet(
            sheet = sh, existing = d.lineOf[sh.product.item.code], refused = d.noOrder(sh.product), busy = s.pending > 0,
            onDone = { q -> vm.sheetDone(q) { ok -> if (ok) afterSheet(sh.fromScan) } },
            onRemove = { vm.sheetRemove { ok -> if (ok) afterSheet(sh.fromScan) } },
            onClose = { vm.closeSheet(); afterSheet(sh.fromScan) },
            onBlock = if (access.canManage(s.storeId) && sh.product.item.code !in d.blockedCodes) ({ vm.sheetBlock() }) else null,
        )
    }
    val order = d.order
    if (s.copyOpen && order != null) {
        CopyDialog(
            lines = s.lines, wasCopied = order.status == OrderStatus.COPIED, onMessage = onMessage,
            onCopied = { vm.changeStatus(OrderStatus.COPIED) }, onOrdered = { ref -> vm.changeStatus(OrderStatus.ORDERED, ref) },
            onDelete = { vm.deleteCurrent() }, onClose = { vm.setCopyOpen(false) },
        )
    }
}

/** What the Order tab shows for a state: the list and, once a vendor's order is open, the totals bar. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun OrderBody(access: Access, s: OrderState, d: OrderDerived, vm: OrderViewModel, scan: () -> Unit, saveStore: (String) -> Unit) {
    val showBar = d.cat != null && d.ready
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.fillMaxSize().imePadding(),
            contentPadding = PaddingValues(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceMd, bottom = if (showBar) BottomBarRoom else HswSize.spaceLg),
            verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
        ) {
            item(key = "head") { Header(access, s, d, vm, saveStore) }
            when (s.cat) {
                CatLoad.Loading -> item(key = "catloading") { LoadingBlock() }
                CatLoad.Error -> item(key = "caterror") { StateBlock("The items did not load", "Check your connection and try again.", error = true, onRetry = vm::retryVendors) }
                is CatLoad.Ready -> Unit
            }
            if (d.cat != null && d.stale) item(key = "stale") {
                val day = d.synced?.let { au.com.hsw.orders.domain.parseInstant(it) }?.let { DateTimeFormatter.ofPattern("EEEE", au.com.hsw.orders.domain.AU).format(it.atZone(java.time.ZoneId.systemDefault())) }
                Note("This store’s stock has not refreshed since ${day ?: "it was set up"}. Check the figures against LS before you order.", bad = true)
            }
            if (d.cat != null && s.vendor.isEmpty()) noVendorItems(access, s, d, vm)
            if (d.cat != null && s.vendor.isNotEmpty()) when (s.orderLoad) {
                OrderLoad.Loading -> item(key = "orderloading") { LoadingBlock() }
                OrderLoad.Error -> item(key = "ordererror") { StateBlock("The order did not load", "Check your connection and try again.", error = true, onRetry = vm::loadOrder) }
                is OrderLoad.Ready -> vendorItems(access, s, d, vm, scan)
            }
        }
        RaiseGeorge(showBar)
        if (showBar) StickyBar(d, Modifier.align(Alignment.BottomCenter)) { vm.setCopyOpen(true) }
    }
}

const val STORE_KEY = "hsw-orders-store"

@Composable
private fun Header(access: Access, s: OrderState, d: OrderDerived, vm: OrderViewModel, saveStore: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        // The bar says Order and the tab says Order: the first line here is the store and how fresh its stock is.
        ScreenLead(d.storeName + if (d.cat != null) ", ${syncedLabel(d.synced)}" else "", trailing = if (d.stale && d.cat != null) ({ ToneChip("Out of date", Tone.Warn) }) else null)
        if (access.multi) Picker("Store", access.stores.map { it.id to it.name }, s.storeId, { saveStore(it); vm.changeStore(it) })
        if (d.cat != null) {
            val opts = buildList {
                add("" to "Choose a vendor…")
                if (s.vendor.isNotEmpty() && d.vendors.none { it.vendor == s.vendor }) add(s.vendor to s.vendor)
                d.vendors.forEach { v -> val dr = d.draftOf[v.vendor]; add(v.vendor to "${v.vendor} (${v.items})${if (dr != null && dr.lines > 0) ", ${dr.lines} on order" else ""}") }
            }
            Picker("Vendor", opts, s.vendor, vm::chooseVendor)
        }
    }
}

// ---------- Before a vendor is chosen ----------

private fun LazyListScope.noVendorItems(access: Access, s: OrderState, d: OrderDerived, vm: OrderViewModel) {
    val vendors = d.vendors
    if (vendors.isNotEmpty()) {
        item(key = "needshead") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                SectionTitle("Needs ordering", count = s.needList?.count { n -> vendors.any { it.vendor == n.vendorNo } }?.takeIf { it > 0 }?.toString())
                if (s.needFailed) StateBlock(
                    if (s.needList != null) "Could not refresh this list" else "The list did not load",
                    (if (s.needList != null) "What shows is the last list worked out. " else "") + "What needs ordering could not be worked out just now. You can still choose a vendor above.",
                    error = true, onRetry = vm::loadNeeds, compact = true,
                )
                if (s.needList == null && !s.needFailed) LoadingBlock(96.dp)
            }
        }
        s.needList?.let { needList ->
            val list = needList.filter { n -> vendors.any { it.vendor == n.vendorNo } }.sortedByDescending { it.cost }
            if (list.isEmpty()) item(key = "needsnone") { Muted("Nothing needs ordering right now. Choose a vendor above to order anything yourself.") }
            animatedItems(list, key = { "need-" + it.vendorNo }) { n ->
                OrderCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(n.vendorNo, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Text("about ${money(n.cost)}", style = MaterialTheme.typography.bodyLarge.tabular(), color = HswColor.ink2)
                    }
                    Muted("${n.items} ${if (n.items == 1) "item" else "items"}, ${units(n.units)} units")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                        if (n.customers > 0) ToneChip("${n.customers} for waiting customers", Tone.Bad)
                        val open = s.drafts.firstOrNull { it.vendorNo == n.vendorNo && it.status == OrderStatus.OPEN }
                        movCheck(n.vendorNo, n.cost + (open?.cost ?: 0.0))?.let { m -> if (!m.met) ToneChip("Review: below ${money(m.mov)} minimum", Tone.Warn) }
                        if (n.held > 0) ToneChip("${n.held} for you to decide", Tone.Warn)
                    }
                    HswButton("Review the order", { vm.chooseVendor(n.vendorNo) }, Modifier.fillMaxWidth(), primary = false)
                }
            }
        }
    }
    item(key = "choose") {
        val compact = vendors.isNotEmpty() && !s.needList.isNullOrEmpty()
        StateBlock(
            if (vendors.isEmpty()) "No items for this store yet" else "Choose a vendor to start an order",
            if (vendors.isEmpty()) "Stock appears here after the nightly sync from LS." else "A purchase order is made for one vendor. Pick one above and its whole range for this store is listed.",
            compact = compact,
        )
    }
    if (s.needs.isNotEmpty()) {
        item(key = "custhead") { SectionTitle("Customer orders to order", count = s.needs.size.toString()) }
        animatedItems(s.needs, key = { "cust-" + it.id }) { n ->
            OrderCard {
                Text(n.docNumber, style = MaterialTheme.typography.titleMedium)
                Muted("${n.customerName}: " + n.lines.joinToString(", ") { l -> "${l.qty} × ${if (l.code.isNotEmpty()) l.code + " " else ""}${l.description}" })
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    n.lines.mapNotNull { it.vendor }.filter { v -> vendors.any { it.vendor == v } }.distinct().forEach { v -> HswButton("Open $v", { vm.chooseVendor(v) }, primary = false) }
                    HswButton("Mark ordered", { vm.markOrdered(n) }, primary = false)
                }
            }
        }
    }
    val inProgress = s.drafts.filter { it.lines > 0 }
    if (inProgress.isNotEmpty()) {
        item(key = "draftshead") { SectionTitle("Orders in progress", count = inProgress.size.toString()) }
        animatedItems(inProgress, key = { "draft-" + it.id }) { o ->
            OrderCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) { Text(o.vendorNo, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium); StatusChip(o.status) }
                StatGrid(listOf(Stat("Lines", o.lines.toString()), Stat("Units", o.units.toString()), Stat("Cost", money(o.cost))), columns = 3)
                HswButton("Resume", { vm.chooseVendor(o.vendorNo) }, Modifier.fillMaxWidth(), primary = false)
            }
        }
    }
    if (access.canManage(s.storeId)) item(key = "prefs-" + s.storeId) { StorePrefs(d.storeName.ifEmpty { "this store" }, s.blocked, s.blockedFailed, vm) }
}

// ---------- A vendor's order ----------

private fun LazyListScope.vendorItems(access: Access, s: OrderState, d: OrderDerived, vm: OrderViewModel, scan: () -> Unit) {
    val vendor = s.vendor
    if (d.vendorNeeds.isNotEmpty()) item(key = "vendorneeds") {
        Column(Modifier.fillMaxWidth().background(HswColor.errorSoft, MaterialTheme.shapes.small).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Text("${if (d.vendorNeeds.size == 1) "A customer is" else "${d.vendorNeeds.size} customers are"} waiting on $vendor items. Add them to this order, then mark the customer order as ordered.", color = HswColor.error, style = MaterialTheme.typography.titleMedium)
            d.vendorNeeds.forEach { n ->
                Text("${n.docNumber}, ${n.customerName}: " + n.lines.joinToString(", ") { l -> "${l.qty} × ${if (l.code.isNotEmpty()) l.code + " " else ""}${l.description}" }, color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
                HswButton("Mark ordered", { vm.markOrdered(n) }, primary = false)
            }
        }
    }
    if (d.order?.status == OrderStatus.COPIED && !d.editedAfterCopy) item(key = "copiednote") { Note("This order has been copied for LS. Enter the LS order number when it is done.") }
    if (d.editedAfterCopy) item(key = "editednote") { Note("Lines changed after this order was copied. Copy it again before you use it in LS.", bad = true) }

    item(key = "vendorhead") {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            SectionTitle(vendor, count = "${d.range.size} items, ${d.orderedCount} on order${if (s.pending > 0) ", saving…" else ""}")
            if (d.showTabs) Segmented(
                buildList {
                    add(Pane.Suggested to "Suggested order (${d.prepLines.count { !it.hold }})")
                    if (d.holdLines.isNotEmpty()) add(Pane.Hold to "Hold (${d.holdLines.size})")
                    add(Pane.Items to "All items (${d.range.size})")
                },
                d.activePane, vm::setPane,
            )
        }
    }
    if (d.showTabs && d.activePane == Pane.Hold) holdItems(vendor, d.holdLines)
    if (d.showTabs && d.activePane == Pane.Suggested) item(key = "prepared-$vendor") {
        PreparedOrder(vendor, d.target, d.totals.cost, d.prepLines, loading = s.rates == null && d.prepLines.isEmpty(), busy = s.filling, added = d.stillFilled.size, onAdd = vm::fillSuggested, onUndo = vm::undoFilled)
    }
    if (d.activePane == Pane.Items) itemsPane(s, d, vm, scan)
    item(key = "ledger") { Ledger(access, s, d, vm) }
}

private fun LazyListScope.itemsPane(s: OrderState, d: OrderDerived, vm: OrderViewModel, scan: () -> Unit) {
    val vendor = s.vendor
    item(key = "orderbar") { OrderBar(s, d, vm, scan) }
    when {
        d.range.isEmpty() -> item(key = "norange") { StateBlock("No items for $vendor", "This store has no items from that vendor with a status that can be ordered.") }
        d.rows.isEmpty() -> item(key = "norows") { StateBlock("Nothing to show", "Try another search or filter.") }
        else -> {
            items(d.rows.take(s.limit), key = { "row-" + it.item.code }) { p -> ItemRowCard(p, s, d, vm) }
            if (d.rows.size > s.limit) item(key = "more") {
                HswButton("Show ${minOf(PAGE, d.rows.size - s.limit)} more of ${d.rows.size - s.limit}", vm::showMore, Modifier.fillMaxWidth(), primary = false)
            }
        }
    }
}

@Composable
private fun OrderBar(s: OrderState, d: OrderDerived, vm: OrderViewModel, scan: () -> Unit) {
    var help by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswField("Find an item from ${s.vendor}", s.find, vm::setFind, Modifier.weight(1f), placeholder = "Search this vendor, or scan…", imeAction = ImeAction.Search, onDone = vm::onFinderEnter)
            HswButton("Scan", scan, Modifier.heightIn(min = HswNative.field), primary = false, icon = ICON_SCAN)
        }
        FilterChips(
            buildList {
                add(Show.All to "All (${d.range.size})"); add(Show.Ordered to "On order (${d.orderedCount})"); add(Show.Not to "Not ordered (${d.range.size - d.orderedCount})")
                if (d.enough) add(Show.Low to "Low stock (${d.lowCount})")
                if (d.newCount > 0) add(Show.New to "New (${d.newCount})")
                if (d.promoCount > 0) add(Show.Promo to "Promotion (${d.promoCount})")
            },
            s.show, vm::setShow,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm), verticalAlignment = Alignment.Bottom) {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
                Text("In stock below", style = MaterialTheme.typography.labelMedium)
                QtyBox(s.below, vm::setBelow, "In stock below", placeholder = "any")
            }
            if (d.enough) Picker(
                "Hold", coverChoices(d.loadedWeeks).map { it.toString() to "$it ${if (it == 1) "week" else "weeks"}" }, d.target.toString(),
                { vm.changeTarget(it.toInt()) }, Modifier.weight(1f), enabled = s.vendorWeeks == null,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
            if (d.statuses.isNotEmpty()) Picker("Status", listOf("" to "Any") + d.statuses.map { (k, c) -> k to "$k ($c)" }, s.status, vm::setStatusFilter, Modifier.weight(1f))
            Picker("Sort by", SortBy.entries.map { it.name to it.label }, s.sortBy.name, { vm.setSort(SortBy.valueOf(it)) }, Modifier.weight(1f))
        }
        if ((d.filtered || s.sortBy != SortBy.Code) && d.range.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
            Muted("Showing ${d.rows.size} of ${d.range.size} items", Modifier.weight(1f))
            TextButton(onClick = vm::clearFilters) { Text("Clear filters", color = HswColor.link) }
        }
        Disclosure("How suggestions and scanning work", help, { help = !help })
        Reveal(help) {
            val r = s.rates
            if (d.enough && d.range.isNotEmpty() && r != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                Muted("Stock + on order against the last ${minOf(r.weeks, COVER_WEEKS)} weeks sold:")
                CoverChip(au.com.hsw.orders.domain.Cover.Short); Muted("less"); CoverChip(au.com.hsw.orders.domain.Cover.Even); Muted("equal"); CoverChip(au.com.hsw.orders.domain.Cover.Covered); Muted("more")
            }
            if (d.enough && r != null) Muted("Low stock and suggested quantities use this store’s sales over the last ${r.weeks} weeks loaded, against a target of ${d.target} ${if (d.target == 1) "week" else "weeks"} of stock (in stock, on order and on its way)${if (s.vendorWeeks != null) " that head office set for ${s.vendor} to match its lead time" else ""}. Suggested quantities are only filled in when you press Fill.")
            else if (r != null) Muted("Low stock warnings and suggested quantities start once $MIN_WEEKS weeks of item sales are loaded in Sales (${r.weeks} so far).")
        }
    }
}

@Composable
private fun ItemRowCard(p: Product, s: OrderState, d: OrderDerived, vm: OrderViewModel) {
    val code = p.item.code
    val l = d.lineOf[code]
    val st = p.stock
    val ins = d.insightOf[code]
    val r = s.rates
    val weekly = if (d.enough && r != null) r.series?.get(code) ?: List(r.weeks) { 0.0 } else emptyList()
    val cover = coverOf(d, p)
    val gp = gpPercent(p.item.price, st?.storeCost)
    val noOrder = d.noOrder(p)
    OrderCard(selected = l != null) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Column(Modifier.weight(1f).padding(top = HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
                Text(code, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                Text(p.item.description, style = MaterialTheme.typography.titleMedium)
            }
            TextButton(onClick = { vm.openSheet(p) }, modifier = Modifier.heightIn(min = HswNative.touch)) { Text("Details", color = HswColor.link, style = MaterialTheme.typography.labelLarge) }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            if (noOrder != null) Tag("${p.item.status.trim().uppercase()}: not orderable", noOrder, Tone.Bad)
            if (d.isTos(p) && noOrder == null) Tag("TOS", "LS status TOS.", Tone.Warn)
            if (d.isNew(p)) Tag("New", "LS marks this as a new item. See whether the store wants it.", Tone.Ok)
            if (code in d.blockedCodes) Tag("Blocked here", "Blocked at this store (see Store preferences).${if (l != null) " Set the quantity to 0 to take it off the order." else ""}", Tone.Bad)
            // A promotional cost (NAV purchase prices) replaces the supplier Promotion tag; tapping it gives the normal cost.
            val promoUntil = st?.costPromoUntil
            if (promoUntil != null && (st.storeCost) > 0) Tag("Promo cost until ${shortDay(promoUntil)}", promoCostTip(promoUntil, st.normalCost), Tone.Promo)
            else if (!p.item.promotion.isNullOrEmpty()) Tag("Promotion", "The supplier has this item on promotion, so it may be cheaper to buy now.", Tone.Promo)
            (d.waiting[code] ?: emptyList()).forEach { w -> Tag("Customer: ${w.qty}", "Customer order ${w.docNumber}: ${w.qty} for ${w.customerName}. Add it to this order, then mark the customer order as ordered.", Tone.Bad) }
            val sg = d.suggestions[code]
            if (sg != null && sg.qty > 0) Tag(if (sg.hold) "Your call: ${jsNum(sg.qty)}" else "${if (ins?.low == true) "Low, " else ""}suggest ${jsNum(sg.qty)}", sg.why, Tone.Warn)
            else if (ins?.low == true && d.orderable(p)) {
                val inv = st?.inventory ?: 0.0
                Tag(lowLabel(ins.cover), lowWhy(inv, ins.have - maxOf(0.0, inv), soldOver(r?.series?.get(code) ?: emptyList(), CHART_WEEKS), minOf(r?.weeks ?: 0, CHART_WEEKS), ins.cover, d.target), Tone.Warn)
            }
            itemWarnings(p.item, st, l?.qty ?: 0).forEach { w -> Tag(w.text.split('.', ':')[0], w.text, if (w.level == Level.Error) Tone.Bad else Tone.Warn) }
        }
        // The same figures in the same place on every row, then what they mean as chips.
        StatGrid(buildList {
            add(Stat("In stock", shownStock(st?.inventory)?.let(::jsNum) ?: "–"))
            add(Stat("On order", n(st?.qtyOnPo)))
            if (SHOW_SALES) add(Stat("Sold last week", n(st?.salesQty)))
            add(Stat("GP", gp?.let { String.format(java.util.Locale.US, "%.1f%%", it) } ?: "–", if (gp != null && gp < 0) HswColor.error else HswColor.ink))
            add(Stat("MOQ", n(st?.moq))) // after GP, as the web's list now has it
            // The unit cost on every row; under On order, the line cost. A promo cost is in the link blue, as on the web.
            val onOrderView = s.show == Show.Ordered && l != null
            val cost = costShown(l?.unitCost ?: st?.storeCost ?: 0.0, l?.qty, onOrderView)
            add(Stat(if (onOrderView) "Line cost" else "Cost", cost?.let(::money) ?: "No cost", if (cost != null && st?.costPromoUntil != null) HswColor.link else if (cost == null) HswColor.muted else HswColor.ink))
        })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
            if (noStock(st?.inventory)) Tag("No stock", "Nothing in stock.", Tone.Purple)
            cover?.let { CoverChip(it) }
            if (d.enough && r != null) {
                val sold = soldOver(r.history?.get(code) ?: weekly, d.soldWeeks)
                Tag("Sold ${d.soldWeeks} wks: ${jsNum(sold)}",
                    "Units sold in the last ${d.soldWeeks} weeks. Last week ${jsNum(weekly.lastOrNull() ?: 0.0)}, last 4 weeks ${jsNum(soldOver(weekly, 4))}.${if (ins != null && ins.rate > 0) " Stock lasts ${coverText(ins.cover).replace(" of stock", "")}${if (l != null) " with this order" else ""}." else ""}")
            } else Text("Sold ${d.soldWeeks} wks: –", style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
        }
        Rule()
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
            Text("Order qty", style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
            QtyCell(p, l?.qty, l?.revision ?: 0, locked = noOrder != null && l == null) { vm.setQty(p, it) }
            Spacer(Modifier.weight(1f))
        }
    }
}

/** The quantity in a row. Saves when you leave the box or press Next; a bad number goes back to what was saved. Empty = not ordered. */
@Composable
private fun QtyCell(p: Product, qty: Int?, revision: Int, locked: Boolean, onCommit: (String) -> Unit) {
    val saved = qty?.toString() ?: ""
    var text by remember(p.item.code, revision, saved) { mutableStateOf(saved) }
    val focus = LocalFocusManager.current
    fun commit() {
        if (text.trim().isNotEmpty() && parseQty(text) == null) { onCommit(text); text = saved; return }
        if (text != saved) onCommit(text)
    }
    // A button each side of the box adds or takes one, and saves straight away.
    fun step(by: Int) {
        val to = ((parseQty(text) ?: qty ?: 0) + by).coerceAtLeast(0).let { if (it > 0) it.toString() else "" }
        if (to == saved) { text = saved; return }
        text = to
        onCommit(to)
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        StepButton(ICON_MINUS, "One less of ${p.item.description}", enabled = !locked && (qty ?: 0) > 0) { step(-1) }
        QtyBox(
            text, { text = it }, "Order quantity for ${p.item.description}", enabled = !locked, placeholder = if (locked) "" else "0", highlight = qty != null,
            imeAction = ImeAction.Next, onIme = { if (!focus.moveFocus(FocusDirection.Next)) focus.clearFocus() }, onBlur = ::commit,
        )
        StepButton(ICON_PLUS, "One more of ${p.item.description}", enabled = !locked, filled = true) { step(1) }
    }
}

/** Minus or plus beside a quantity: a 44 dp square that presses in. */
@Composable
private fun StepButton(icon: String, label: String, enabled: Boolean, filled: Boolean = false, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.small
    Box(
        Modifier.size(HswSize.hit).pressFeedback(source).clip(shape).background(if (filled && enabled) HswColor.paper3 else HswColor.paper2).border(1.dp, HswColor.field, shape)
            .clickable(interactionSource = source, indication = androidx.compose.material3.ripple(color = HswColor.ink), enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, if (enabled) HswColor.ink else HswColor.field, size = 20.dp) }
}

/** How close the order is to the supplier's minimum: a thin bar that fills, brown until the minimum is met and green once it is. */
@Composable
private fun MovMeter(total: Double, mov: MovCheck) {
    val reduced = rememberReducedMotion()
    val share by animateFloatAsState((total / mov.mov).toFloat().coerceIn(0f, 1f), if (reduced) androidx.compose.animation.core.snap() else Motion.settle(), label = "mov")
    Box(
        Modifier.padding(top = HswSize.space2xs, bottom = HswSize.spaceXs).fillMaxWidth().height(4.dp).clip(CircleShape).background(HswColor.paper3)
            .semantics { contentDescription = if (mov.met) "Minimum order of ${money(mov.mov)} met" else "${money(mov.short)} to the ${money(mov.mov)} minimum" },
    ) {
        Box(Modifier.fillMaxSize().graphicsLayer { scaleX = share; transformOrigin = TransformOrigin(0f, 0.5f) }.background(if (mov.met) HswColor.success else HswColor.warn))
    }
}

private fun LazyListScope.holdItems(vendor: String, lines: List<HoldLine>) {
    if (lines.isEmpty()) {
        item(key = "noholds") { StateBlock("No held items for $vendor", "When operations asks for items to be always in stock here, they are listed on this tab, and ordered through the Suggested order whenever they fall below the minimum.") }
        return
    }
    item(key = "holdintro") { Muted("Operations wants these always in stock. Anything below its minimum is in the Suggested order.") }
    animatedItems(lines, key = { "hold-" + it.code }) { l ->
        OrderCard {
            Text(l.code, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
            Text(l.description, style = MaterialTheme.typography.titleMedium)
            StatGrid(listOf(
                Stat("Minimum", jsNum(l.min)), Stat("In stock", jsNum(l.stock)), Stat("On order", jsNum(l.onOrder)),
                if (l.toOrder > 0) Stat("To order", jsNum(l.toOrder), HswColor.warn) else Stat("To order", "Covered", HswColor.success),
            ))
        }
    }
}

/**
 * The prepared purchase order for a vendor: every item the rules say to order, with the suggested quantity filled in and a tick on each
 * line. Change any quantity or untick a line, then add the lot to the order in one go. Nothing is saved until the button is pressed.
 */
@Composable
private fun PreparedOrder(vendor: String, weeks: Int, orderCost: Double, lines: List<PrepLine>, loading: Boolean, busy: Boolean, added: Int, onAdd: (List<Pair<String, Int>>) -> Unit, onUndo: () -> Unit) {
    val qty: SnapshotStateMap<String, String> = remember(vendor) { mutableStateMapOf() }
    val checked: SnapshotStateMap<String, Boolean> = remember(vendor) { mutableStateMapOf() }
    fun toQty(t: String) = t.filter(Char::isDigit).toIntOrNull() ?: 0
    fun valueOf(l: PrepLine) = qty[l.code] ?: jsNum(l.qty)
    fun isOn(l: PrepLine) = checked[l.code] ?: !l.hold
    val chosen = lines.filter { isOn(it) && toQty(valueOf(it)) > 0 }
    val unitsChosen = chosen.sumOf { toQty(valueOf(it)) }
    val cost = chosen.sumOf { toQty(valueOf(it)) * it.cost }
    val edited = qty.isNotEmpty() || checked.isNotEmpty()
    val decide = lines.count { it.hold }
    val mov = if (chosen.isNotEmpty()) movCheck(vendor, orderCost + cost) else null // what is already on the order counts towards the minimum

    if (loading) { LoadingBlock(); return }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        if (added > 0) Row(Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd), verticalAlignment = Alignment.CenterVertically) {
            Text("Added $added ${if (added == 1) "line" else "lines"} to the order.", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onUndo, enabled = !busy) { Text("Undo", color = HswColor.link) }
        }
        if (lines.isEmpty()) {
            StateBlock("Nothing needs ordering for $vendor right now", "Everything it sells is covered for $weeks ${if (weeks == 1) "week" else "weeks"}. Use All items to order anything yourself.")
            return@Column
        }
        SectionTitle("Prepared order")
        Muted("To hold $weeks ${if (weeks == 1) "week" else "weeks"} of stock, from recent sales, stock, orders and waiting customers. Change any quantity or untick a line. Nothing is ordered until you copy it into LS.")
        if (edited) HswButton("Reset to suggestions", { qty.clear(); checked.clear() }, Modifier.fillMaxWidth(), primary = false, enabled = !busy)
        HswButton(if (busy) "Adding…" else "Add ${chosen.size} ${if (chosen.size == 1) "line" else "lines"} to the order", { onAdd(chosen.map { it.code to toQty(valueOf(it)) }) },
            Modifier.fillMaxWidth(), enabled = !busy && chosen.isNotEmpty())
        Text(
            "${chosen.size} ${if (chosen.size == 1) "line" else "lines"}, ${units(unitsChosen.toDouble())} ${if (unitsChosen == 1) "unit" else "units"}, about ${money(cost)} at cost." +
                if (decide > 0) " $decide ${if (decide == 1) "line is" else "lines are"} unticked for you to decide, because one minimum order lasts a very long time." else "",
            style = MaterialTheme.typography.bodyMedium.tabular(),
        )
        mov?.let { if (!it.met) MovFlag(it, orderCost + cost) }
        lines.forEach { l ->
            val q = toQty(valueOf(l))
            val on = isOn(l)
            OrderCard(Modifier.alpha(if (on) 1f else 0.72f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(on, { checked[l.code] = it }, Modifier.offset(x = -HswSize.spaceSm), colors = CheckboxDefaults.colors(checkedColor = HswColor.accent, checkmarkColor = HswColor.accentInk, uncheckedColor = HswColor.field))
                    Column(Modifier.weight(1f).offset(x = -HswSize.spaceSm)) {
                        Text(l.code, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                        Text(l.description, style = MaterialTheme.typography.titleMedium)
                    }
                    QtyBox(valueOf(l), { qty[l.code] = it.filter(Char::isDigit) }, "Order quantity for ${l.description}")
                }
                Text(
                    buildString {
                        l.source?.let { append(if (it == PrepSource.Push) "Asked by operations. " else "Always in stock. ") }
                        append(l.brief)
                    },
                    style = MaterialTheme.typography.bodySmall, color = HswColor.muted,
                )
                if (l.source != null || l.hold) ToneChip(if (l.hold) "Your call: one MOQ lasts a long time" else if (l.source == PrepSource.Push) "Asked by operations" else "Always in stock", Tone.Warn)
                StatGrid(buildList {
                    add(Stat("In stock", jsNum(l.stock))); add(Stat("Sold, ${l.soldWeeks} wks", jsNum(l.sold))); add(Stat("On order", jsNum(l.onOrder)))
                    add(Stat("MOQ", jsNum(l.moq))); add(Stat("Suggested", jsNum(l.qty)))
                    if (on && q > 0) add(Stat("Cost", money(q * l.cost)))
                }, columns = 3)
            }
        }
    }
}

/** The order's details and actions. On a phone the bar at the bottom shows the totals and Copy for NAV, so this keeps the rest. */
@Composable
private fun Ledger(access: Access, s: OrderState, d: OrderDerived, vm: OrderViewModel) {
    val order = d.order
    OrderCard {
        SectionTitle("This order", Modifier.padding(bottom = HswSize.space2xs))
        if (d.moqShort > 0) Text("MOQ not met on ${d.moqShort} ${if (d.moqShort == 1) "line" else "lines"}. Check before you copy.", color = HswColor.error, style = MaterialTheme.typography.titleMedium)
        // The minimum-order flag is in the bar at the bottom, beside Copy for NAV; once is enough (the web's phone layout shows it twice).
        FactRow("Vendor", s.vendor)
        Row(Modifier.fillMaxWidth().heightIn(min = 28.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Status", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
            if (order != null) StatusChip(order.status) else Text("Not started", style = MaterialTheme.typography.bodyLarge)
        }
        FactRow("Started by", if (order != null) access.who(order.createdBy).ifEmpty { "–" } else "Starts when you add a quantity")
        FactRow("Stock", syncedLabel(d.synced).replace("Stock ", ""))
        HswButton("Save and start another order", vm::holdAndNext, Modifier.fillMaxWidth(), primary = false)
        if (d.holds.isNotEmpty()) {
            Rule()
            Text("On hold", style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
            d.holds.forEach { o -> TextButton(onClick = { vm.chooseVendor(o.vendorNo) }, modifier = Modifier.heightIn(min = HswNative.touch), contentPadding = PaddingValues(0.dp)) { Text("${o.vendorNo}, ${o.lines} ${if (o.lines == 1) "line" else "lines"}", color = HswColor.link, style = MaterialTheme.typography.labelLarge) } }
        }
    }
}

/** Fixed to the bottom of the phone: the vendor's lines, units and cost, and Copy for NAV. */
@Composable
private fun StickyBar(d: OrderDerived, modifier: Modifier, onCopy: () -> Unit) {
    val t = d.totals
    BottomBar(modifier) {
        Column(Modifier.weight(1f)) {
            Text("${d.s.vendor}: ${t.lines} ${if (t.lines == 1) "line" else "lines"}, ${t.units} units", style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            RollingFigure(money(t.cost), style = MaterialTheme.typography.titleLarge)
            d.mov?.let { MovMeter(t.cost, it) }
            if (d.moqShort > 0) Text("MOQ not met on ${d.moqShort}", color = HswColor.error, style = MaterialTheme.typography.bodySmall)
            d.mov?.let { if (!it.met) MovFlag(it, t.cost, float = true) }
        }
        // Without lines there is nothing to copy: the button stays, greyed, and does nothing (the web aria-disabled).
        HswButton("Copy for LS", { if (t.lines > 0) onCopy() }, enabled = t.lines > 0)
    }
}
