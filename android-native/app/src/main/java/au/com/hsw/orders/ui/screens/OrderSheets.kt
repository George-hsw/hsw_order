package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.Reveal
import au.com.hsw.orders.ui.components.rememberDone
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.BlockedItem
import au.com.hsw.orders.data.ItemWeek
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.domain.AU
import au.com.hsw.orders.domain.Level
import au.com.hsw.orders.domain.SHOW_SALES
import au.com.hsw.orders.domain.groupByVendor
import au.com.hsw.orders.domain.itemWarnings
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.lineCost
import au.com.hsw.orders.domain.navText
import au.com.hsw.orders.domain.parseInstant
import au.com.hsw.orders.domain.parseQty
import au.com.hsw.orders.domain.syncedLabel
import au.com.hsw.orders.domain.vendorOf
import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.focusRing
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.components.ICON_MINUS
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswNative
import androidx.compose.ui.text.style.TextAlign
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import java.text.NumberFormat
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.abs
import kotlin.math.roundToLong

// The Order screen's popups: item details (the web ItemSheet), Copy for NAV (CopyDialog), and the store's blocked items (StorePrefs).

/** FY27 week 5 (the web sales weekLabel). */
fun weekLabel(w: ItemWeek) = "FY${w.fy.toString().takeLast(2)} week ${w.week}"

private val money2Format = NumberFormat.getNumberInstance(AU).apply { minimumFractionDigits = 2; maximumFractionDigits = 2 }
/** Dollars and cents, with a true minus (the web money2). */
fun money2(n: Double) = (if (n < 0) "−" else "") + "$" + money2Format.format(abs(n))

fun ordinal(n: Int): String {
    val v = n % 100
    if (v in 11..13) return "${n}th"
    return n.toString() + (listOf("th", "st", "nd", "rd").getOrNull(n % 10) ?: "th")
}

/**
 * Item details: what the store holds, what is coming, what the item is, and then the quantity to add to the order.
 * Opened from a row's Details button or by scanning. Typing a quantity in the row itself never needs this.
 */
@Composable
/** [onBlock]: the store's manager can block the item at this store (as in Store preferences); left out for everyone else. */
fun ItemSheet(sheet: Sheet, existing: OrderLine?, refused: String?, busy: Boolean, onDone: (Int) -> Unit, onRemove: () -> Unit, onClose: () -> Unit, onBlock: (() -> Unit)? = null) {
    val p = sheet.product
    val item = p.item
    val stock = p.stock
    val vendor = vendorOf(item, stock)
    var field by remember(item.code) { mutableStateOf(TextFieldValue(existing?.qty?.toString() ?: "")) }
    val conflict = sheet.conflict
    LaunchedEffect(conflict) { conflict?.line?.let { field = TextFieldValue(it.qty.toString()) } } // removed by someone else: the box keeps what was typed
    val focus = remember { FocusRequester() }
    LaunchedEffect(sheet.focusQty) { if (sheet.focusQty && refused == null) { field = field.copy(selection = TextRange(0, field.text.length)); runCatching { focus.requestFocus() } } }

    val text = field.text
    val qty: Int? = if (text.trim().isEmpty()) 0 else parseQty(text)
    val warnings = itemWarnings(item, stock, qty ?: 0)
    val moq = stock?.moq ?: 1.0
    val canDone = qty != null && (qty > 0 || existing != null)
    fun step(d: Int) { val v = maxOf(0, (qty ?: 0) + d).toString(); field = TextFieldValue(v, TextRange(v.length)) }
    fun submit() { if (canDone && !busy && refused == null) onDone(qty!!) }
    fun num(v: Double?) = v?.let(::jsNum) ?: "–"
    var blocking by remember(item.code) { mutableStateOf(false) }
    if (blocking && onBlock != null) ConfirmDialog(
        "Block ${item.description.ifEmpty { item.code }} at this store?",
        "${if (existing != null) "It comes off this order and is" else "It is"} left out of the suggested order, Needs ordering, the bell and the order lists at this store. Other stores are not affected. Unblock it in Store preferences.",
        if (existing != null) "Remove and block" else "Block", onConfirm = onBlock, onDismiss = { blocking = false },
    )

    HswDialog(item.description, onClose) {
        ItemPhoto(item.code, item.description.ifEmpty { item.code })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
            Muted(item.code + (vendor?.let { ", $it" } ?: ""))
            if (item.status.isNotEmpty() && item.status != "ACTIVE") ToneChip(item.status, Tone.Warn)
        }
        FactRow("In stock", num(stock?.let { maxOf(0.0, it.inventory) }))
        FactRow("On order", num(stock?.qtyOnPo))
        FactRow("Transfer in", num(stock?.transferIn))
        if ((stock?.unavailable ?: 0.0) > 0) FactRow("Unavailable", num(stock?.unavailable))
        if (SHOW_SALES) FactRow("Sold last week", num(stock?.salesQty))
        FactRow("MOQ", num(stock?.moq))
        FactRow("Cost ex GST", stock?.let { if (it.storeCost > 0) money(it.storeCost) else "No cost" } ?: "–")
        stock?.costPromoUntil?.takeIf { stock.storeCost > 0 }?.let { u -> Muted(au.com.hsw.orders.domain.promoCostTip(u, stock.normalCost)) }
        FactRow("Price inc GST", item.price?.let(::money) ?: "–")
        Muted(syncedLabel(stock?.syncedAt))

        Text("Sales at this store", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = HswSize.spaceXs))
        when (val sales = sheet.sales) {
            SalesLoad.Loading -> LoadingBlock(80.dp)
            SalesLoad.Failed -> Muted("Sales are not available right now.")
            is SalesLoad.Ready -> if (sales.weeks.isEmpty()) Muted("No sales recorded for this item in the weeks loaded. The weekly report lists an item only when it sold, was ranked or lost sales.") else {
                val w = sales.weeks[0]
                Text(buildString {
                    append("${weekLabel(w)}: sold ${jsNum(w.qty)} (${money2(w.netSales)})")
                    w.storeRank?.takeIf { it != 0 }?.let { append(", ${ordinal(it)} in this store") }
                    w.businessRank?.takeIf { it != 0 }?.let { append(", ${ordinal(it)} in the business") }
                    append(".")
                    if (w.storesStocking > 0) append(" The average store that stocks it sold ${jsRound(w.groupQty / w.storesStocking)}.")
                    if (w.potentialLoss > 0) append(" Estimated sales lost while out of stock: ${money2(w.potentialLoss)}.")
                }, style = MaterialTheme.typography.bodyMedium)
                Row(Modifier.fillMaxWidth()) {
                    // Figures right-aligned under their headings, so the columns line up.
                    listOf("Week" to 2f, "Sold" to 1f, "Sales" to 1.4f, "Lost" to 1.4f).forEachIndexed { i, (h, wgt) ->
                        Text(h, Modifier.weight(wgt), style = MaterialTheme.typography.bodySmall, color = HswColor.muted, textAlign = if (i == 0) TextAlign.Start else TextAlign.End)
                    }
                }
                sales.weeks.take(6).forEach { x ->
                    Rule()
                    Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space2xs)) {
                        val cell = MaterialTheme.typography.bodyMedium.tabular()
                        Text(weekLabel(x), Modifier.weight(2f), style = cell)
                        Text(jsNum(x.qty), Modifier.weight(1f), style = cell, textAlign = TextAlign.End)
                        Text(money2(x.netSales), Modifier.weight(1.4f), style = cell, textAlign = TextAlign.End)
                        Text(if (x.potentialLoss > 0) money2(x.potentialLoss) else "–", Modifier.weight(1.4f), style = cell, textAlign = TextAlign.End)
                    }
                }
                Muted("Item sales are before GST. A week that is missing had no sale, rank or lost sales recorded.")
            }
        }

        var about by remember { mutableStateOf(false) }
        Disclosure("More about this item", about, { about = !about })
        Reveal(about, spacing = HswSize.spaceSm) {
            listOf(
                "Barcode" to item.barcode, "Vendor item no." to item.vendorItemNo, "Division" to item.division, "Category" to item.category,
                "Status" to item.status, "Unit of measure" to (item.salesUom ?: item.baseUom),
            ).filter { !it.second.isNullOrEmpty() }.forEach { (k, v) -> FactRow(k, v!!) }
        }

        if (conflict != null) Note(
            (conflict.line?.let { "${it.updatedBy ?: "Someone"} changed this line to ${it.qty} just now." } ?: "Someone removed this line just now.") +
                " Check the quantity and press ${if (existing != null) "Update order" else "Add to order"} again.", bad = true,
        )
        if (existing != null && conflict == null) Note("Already on this order: ${existing.qty}${existing.updatedBy?.let { ", saved by $it" } ?: ""}.")

        if (refused != null) Text(refused, color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        else {
            Text("Order quantity" + if (moq > 1) "  (minimum ${jsNum(moq)})" else "", style = MaterialTheme.typography.labelMedium)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswIconButton(ICON_MINUS, "One less", { step(-1) }, enabled = (qty ?: 0) > 0)
                androidx.compose.foundation.text.BasicTextField(
                    value = field, onValueChange = { field = it }, singleLine = true,
                    textStyle = MaterialTheme.typography.titleLarge.tabular().copy(color = HswColor.ink, textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { submit() }),
                    cursorBrush = androidx.compose.ui.graphics.SolidColor(HswColor.focus),
                    modifier = Modifier.weight(1f).heightIn(min = HswNative.touch).focusRequester(focus),
                    decorationBox = { inner ->
                        androidx.compose.foundation.layout.Box(
                            Modifier.fillMaxWidth().heightIn(min = HswNative.touch).background(HswColor.paper2, MaterialTheme.shapes.small).border(1.dp, HswColor.field, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceSm), contentAlignment = Alignment.Center,
                        ) { inner() }
                    },
                )
                HswIconButton(ICON_PLUS, "One more", { step(1) })
            }
            if (moq > 1) HswButton("Add ${jsNum(moq)}", { step(moq.toInt()) }, primary = false)
            if (qty == null) Text("Enter a whole number, like 6.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            warnings.forEach { w -> Text(w.text, color = if (w.level == Level.Error) HswColor.error else HswColor.warn, style = MaterialTheme.typography.bodyMedium) }
            if (qty != null && qty > 0 && stock != null) Text("Costs ${money(lineCost(qty, stock.storeCost))}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
        }
        FlowRow(Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            if (existing != null) DangerButton("Remove from order", onRemove, enabled = !busy)
            if (onBlock != null) HswButton(if (existing != null) "Remove and block" else "Block at this store", { blocking = true }, primary = false, enabled = !busy)
            HswButton("Cancel", onClose, primary = false)
            if (refused == null) HswButton(if (busy) "Saving…" else if (existing != null) "Update order" else "Add to order", ::submit, enabled = canDone, busy = busy)
        }
    }
}

/** Math.round as the web does it: halves go up. */
private fun jsRound(v: Double) = kotlin.math.floor(v + 0.5).roundToLong()

/** The web .btn.danger: a plain button whose words are in the error colour, for removing or deleting. */
@Composable
fun DangerButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    // The same size, padding, press and focus ring as HswButton, so it lines up beside one.
    val source = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val shape = MaterialTheme.shapes.small
    androidx.compose.material3.OutlinedButton(
        onClick = onClick, enabled = enabled, shape = shape, interactionSource = source,
        modifier = modifier.heightIn(min = HswNative.touch).focusRing(source, shape).pressFeedback(source),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs),
        colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(containerColor = HswColor.paper2, contentColor = HswColor.error, disabledContentColor = HswColor.muted),
        border = androidx.compose.foundation.BorderStroke(1.dp, if (enabled) HswColor.error else HswColor.rule),
    ) { Text(text, style = MaterialTheme.typography.labelLarge) }
}

/** Copy for NAV: one copy and one paste of the order's purchase lines, then the NAV order number once it is entered. */
@Composable
fun CopyDialog(lines: List<OrderLine>, wasCopied: Boolean, onMessage: (String) -> Unit, onCopied: () -> Unit, onOrdered: (String) -> Unit, onDelete: () -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val groups = groupByVendor(lines)
    val copied = remember { mutableStateListOf<String>() } // vendors copied in this visit
    var ref by remember { mutableStateOf("") }
    val startedCopied = remember { wasCopied } // was the order already copied before this dialog opened?
    var asked by remember { mutableStateOf(false) }
    var askDelete by remember { mutableStateOf(false) }

    fun copy(vendor: String): Boolean {
        val g = groups.first { it.vendor == vendor }
        if (!copyText(context, "LS lines", navText(g))) { onMessage("Could not copy. Select the lines and copy them by hand."); return false }
        if (vendor !in copied) copied.add(vendor)
        if (!startedCopied && !asked) onCopied()
        onMessage("Copied ${g.lines.size} ${if (g.lines.size == 1) "line" else "lines"} for $vendor. Paste them into LS.")
        // The first time an order is copied, offer to delete it: some stores only need the app to get the lines into NAV.
        if (!startedCopied && !asked) { asked = true; askDelete = true }
        return true
    }
    val valid = ref.trim().isNotEmpty()

    HswDialog("Copy for LS", onClose) {
        Muted("Copy the lines, then paste them into the first empty line of the LS purchase order for this vendor. LS fills in the costs.")
        // A dialog is already a card: each vendor is a section between hairlines, not a card of its own.
        groups.forEach { g ->
            Rule()
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                Text(g.vendor, style = MaterialTheme.typography.titleMedium)
                if (g.vendor in copied) ToneChip("Copied", Tone.Ok)
            }
            Text("${g.totals.lines} ${if (g.totals.lines == 1) "line" else "lines"}, ${g.totals.units} units, ${money(g.totals.cost)}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
            val check = rememberDone() // a check on the button the moment the lines are on the clipboard
            HswButton(if (g.vendor in copied) "Copy again" else "Copy", { if (copy(g.vendor)) check.flash() }, Modifier.fillMaxWidth(), primary = false, done = check.shown)
        }
        Rule()
        Text("Entered in LS?", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = HswSize.space2xs))
        HswField("LS order number", ref, { ref = it }, placeholder = "PO-004512", imeAction = ImeAction.Done, onDone = { if (valid) onOrdered(ref.trim()) })
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Not yet", onClose, primary = false)
            HswButton("Mark as ordered", { onOrdered(ref.trim()) }, enabled = valid)
        }
    }
    if (askDelete) ConfirmDialog(
        "Copied for LS", "The lines are on your clipboard. Do you want to delete this order now, or keep it to record the LS order number?",
        "Delete order", onConfirm = onDelete, onDismiss = { askDelete = false }, danger = true, cancelLabel = "Keep it",
    )
}

private val shortDay = DateTimeFormatter.ofPattern("d MMM", AU)

/**
 * A store's ordering preferences, shown on the Order screen before a vendor is chosen. For now one: items the store will not order
 * (not sellable here, or in clearance). Only the store's manager (and the admin) see it, and the database enforces that too.
 */
@Composable
fun StorePrefs(storeName: String, blocked: List<BlockedItem>?, failed: Boolean, vm: OrderViewModel) {
    val prefs by vm.prefs.collectAsState()
    var open by remember { mutableStateOf(false) }
    val list = blocked ?: emptyList()
    val isBlocked = list.map { it.itemCode }.toSet()
    OrderCard {
        Disclosure("Store preferences", open, { open = !open }, aside = false, trailing = if (list.isNotEmpty()) ({ ToneChip("${list.size} blocked", Tone.Warn) }) else null)
        if (!open) return@OrderCard
        Text("Items this store will not order", style = MaterialTheme.typography.titleMedium)
        Muted("Not sellable here, or in clearance? Block it. It is left out of the suggested order, Needs ordering, the bell and the order lists at $storeName only. Other stores are not affected.")
        HswField("Find an item to block", prefs.text, vm::prefsText, placeholder = "Number, barcode or name", imeAction = ImeAction.Search)
        Picker("Reason", PREF_REASONS.map { it to it }, prefs.reason, vm::prefsReason)
        prefs.hits.take(8).forEach { h ->
            val name = h.item.description.ifEmpty { h.item.code }
            val v = h.stock?.vendorNo ?: h.item.vendorNo
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                Column(Modifier.weight(1f)) {
                    Text(name, style = MaterialTheme.typography.titleMedium)
                    Text(h.item.code + (v?.let { ", $it" } ?: ""), style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                }
                if (h.item.code in isBlocked) ToneChip("Already blocked")
                else HswButton(if (prefs.busy == h.item.code) "Blocking…" else "Block", { vm.setBlocked(h.item.code, name, true) }, primary = false, enabled = prefs.busy != h.item.code)
            }
        }
        if (failed) Note("The blocked list did not load, so items blocked here may still show. Reload to try again.", bad = true)
        when {
            blocked == null -> LoadingBlock(96.dp)
            failed && list.isEmpty() -> Unit
            list.isEmpty() -> Muted("No blocked items at $storeName.")
            else -> list.forEach { b ->
                Rule()
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Column(Modifier.weight(1f)) {
                        Text(b.description, style = MaterialTheme.typography.titleMedium)
                        val day = parseInstant(b.blockedAt)?.let { shortDay.format(it.atZone(ZoneId.systemDefault())) } ?: ""
                        Text(b.itemCode + (b.vendorNo?.let { ", $it" } ?: "") + (b.blockedBy?.let { ", blocked by ${it.split('@')[0]}" } ?: "") + ", $day",
                            style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                        if (b.reason.isNotEmpty()) ToneChip(b.reason, modifier = Modifier.padding(top = HswSize.space2xs))
                    }
                    HswButton(if (prefs.busy == b.itemCode) "Working…" else "Unblock", { vm.setBlocked(b.itemCode, b.description, false) }, primary = false, enabled = prefs.busy != b.itemCode)
                }
            }
        }
    }
}
