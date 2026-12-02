package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.CountLine
import au.com.hsw.orders.data.CountRow
import au.com.hsw.orders.data.Uncounted
import au.com.hsw.orders.domain.SIDE_HELP
import au.com.hsw.orders.domain.SIDE_LABEL
import au.com.hsw.orders.domain.Side
import au.com.hsw.orders.domain.VerdictKind
import au.com.hsw.orders.domain.addCounts
import au.com.hsw.orders.domain.adjustValue
import au.com.hsw.orders.domain.byImpact
import au.com.hsw.orders.domain.countTotals
import au.com.hsw.orders.domain.fmtDiff
import au.com.hsw.orders.domain.fmtQty
import au.com.hsw.orders.domain.navAdjustText
import au.com.hsw.orders.domain.parseQty
import au.com.hsw.orders.domain.scopeLabel
import au.com.hsw.orders.domain.sideTotals
import au.com.hsw.orders.domain.sidesToPost
import au.com.hsw.orders.domain.splitAdjustments
import au.com.hsw.orders.domain.syncedLabel
import au.com.hsw.orders.domain.variance
import au.com.hsw.orders.domain.vendorOf
import au.com.hsw.orders.domain.verdict
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_MINUS
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.launch
import kotlin.math.abs

// The stock take's popups: one item's count (the web CountSheet), the end of a count (CountFinish) and Copy for NAV (CountNavDialog).

private enum class CountMode { Add, Replace }

/**
 * One item in a stock take. Step 1: type what is on the shelf (the system's number stays hidden so nobody counts to match it).
 * Step 2: the system's number appears. A match saves straight away; a difference asks "Keep this count?" before it saves.
 */
@Composable
fun CountSheet(sheet: CountSheetState, existing: CountLine?, busy: Boolean, onSave: (Int) -> Unit, onRemove: () -> Unit, onClose: () -> Unit) {
    val p = sheet.product
    val item = p.item
    val stock = p.stock
    val vendor = vendorOf(item, stock)
    val conflict = sheet.conflict
    // A conflict starts the sheet again, as the web remounts it.
    var field by remember(item.code, conflict != null) { mutableStateOf(TextFieldValue("")) }
    var mode by remember(item.code, conflict != null) { mutableStateOf(CountMode.Add) } // counted before: add this count to the earlier one, or replace it
    var checked by remember(item.code, sheet.version) { mutableStateOf<Int?>(null) } // the total that is being compared, once the count is typed in
    val focus = remember { FocusRequester() }
    LaunchedEffect(checked == null, sheet.version) { if (checked == null) runCatching { focus.requestFocus() } }

    val system = existing?.systemQty ?: stock?.inventory ?: 0.0
    val typed = parseQty(field.text)
    val badQty = field.text.trim().isNotEmpty() && typed == null
    fun total(n: Int) = if (existing != null && mode == CountMode.Add) addCounts(existing.counted, n) else n
    fun submit() {
        if (typed == null || busy) return
        val t = total(typed)
        if (verdict(t, system).kind == VerdictKind.Match) onSave(t) else checked = t // a match: nothing to decide, save and move on
    }
    fun step(d: Int) { val v = maxOf(0, (typed ?: 0) + d).toString(); field = TextFieldValue(v, TextRange(v.length)) }

    HswDialog(item.description, onClose) {
        Text(item.code + (vendor?.let { ", $it" } ?: "") + (item.barcode?.takeIf { it.isNotEmpty() }?.let { ", barcode $it" } ?: ""), style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
        if (conflict != null) Note(
            (conflict.current?.let { "${it.updatedBy ?: "Someone"} counted this as ${it.counted} just now." } ?: "Someone removed this count just now.") + " Check it and count again.",
            bad = true,
        )
        if (existing != null && conflict == null) Note("Counted earlier: ${existing.counted}${existing.updatedBy?.let { ", by $it" } ?: ""}.")

        val c = checked
        if (c == null) {
            if (existing != null) Segmented(listOf(CountMode.Add to "Add to the ${existing.counted} counted", CountMode.Replace to "Replace it"), mode, { mode = it })
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                Text("How many are there?", style = MaterialTheme.typography.labelMedium)
                Text(if (existing != null && mode == CountMode.Add) "a shelf, the back room, another bay" else "count what you can see", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswIconButton(ICON_MINUS, "One fewer", { step(-1) }, enabled = (typed ?: 0) > 0)
                BasicTextField(
                    value = field, onValueChange = { field = it }, singleLine = true,
                    textStyle = MaterialTheme.typography.titleLarge.tabular().copy(color = HswColor.ink, textAlign = TextAlign.Center),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    cursorBrush = SolidColor(HswColor.focus),
                    modifier = Modifier.weight(1f).heightIn(min = HswSize.hit).focusRequester(focus).semantics { contentDescription = "Quantity counted" },
                    decorationBox = { inner ->
                        Box(
                            Modifier.fillMaxWidth().background(HswColor.paper2, MaterialTheme.shapes.small)
                                .border(1.dp, if (badQty) HswColor.error else HswColor.field, MaterialTheme.shapes.small).padding(HswSize.spaceSm),
                            contentAlignment = Alignment.Center,
                        ) { inner() }
                    },
                )
                HswIconButton(ICON_PLUS, "One more", { step(1) })
            }
            if (badQty) Text("Enter a whole number, like 6. Use 0 if there are none.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            FlowRow(Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                if (existing != null) DangerButton("Remove this count", onRemove, enabled = !busy)
                HswButton("Cancel", onClose, primary = false)
                HswButton(if (busy) "Saving…" else "Check against the system", ::submit, enabled = typed != null && !busy)
            }
        } else {
            val diff = c - system
            FactRow("System says", fmtQty(system))
            FactRow("You counted", c.toString())
            FactRow("Difference", fmtDiff(diff))
            Muted((if (existing != null) "Compared with the stock when this item was first counted." else syncedLabel(stock?.syncedAt)) +
                (if (stock == null) " This store has no stock record for the item, so the system says 0." else ""))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                ToneChip(fmtDiff(diff), if (diff < 0) Tone.Bad else Tone.Warn)
                Text("${fmtQty(abs(diff))} ${if (diff > 0) "more" else "fewer"} than the system, worth ${money(adjustValue(c, system, stock?.storeCost ?: existing?.unitCost ?: 0.0))} at cost.",
                    style = MaterialTheme.typography.bodyMedium)
            }
            Text("Keep this count?", style = MaterialTheme.typography.titleMedium)
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("No, recount", { checked = null; field = TextFieldValue("") }, primary = false, enabled = !busy)
                HswButton(if (busy) "Saving…" else "Yes, keep it", { onSave(c) }, enabled = !busy)
            }
        }
    }
}

private enum class FinishStep { Choose, Review }

/** The end of a count: the totals, then Review the differences or Save. A full count also lists what was never scanned. */
@Composable
fun CountFinish(
    count: CountRow, lines: List<CountLine>, canManage: Boolean, uncounted: Loaded<Uncounted>, busy: Boolean,
    onRecount: (CountLine) -> Unit, onBack: () -> Unit, onSave: () -> Unit, onZero: () -> Unit, onRetryUncounted: () -> Unit,
) {
    var step by remember { mutableStateOf(FinishStep.Choose) }
    var askSave by remember { mutableStateOf(false) }
    var askZero by remember { mutableStateOf(false) }
    val t = countTotals(lines)
    val full = count.kind == "full"
    val left = if (full) uncounted.data else null
    val n = left?.total ?: 0

    HswDialog(if (step == FinishStep.Choose) "Finish this count" else "Review the differences", onBack) {
        Muted(scopeLabel(count) + if (count.name.isNotEmpty()) ", ${count.name}" else "")
        FactRow("Items counted", t.counted.toString())
        FactRow("Matched the system", t.matched.toString())
        FactRow("Differences", t.differ.toString())
        FactRow("More than the system", "+${fmtQty(t.gainUnits)} (${money(t.gainValue)})")
        FactRow("Fewer than the system", "−${fmtQty(t.lossUnits)} (${money(t.lossValue)})")
        Muted("Values are at store cost, ex GST.")

        if (left != null && n > 0) Column(
            Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
            verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
        ) {
            Text("$n ${if (n == 1) "item has" else "items have"} stock on the system but ${if (n == 1) "was" else "were"} not scanned. They are left alone unless you decide otherwise.",
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold))
            left.items.take(5).forEach { u -> Text("${u.itemCode} ${u.description} (system ${fmtQty(u.inventory)})", style = MaterialTheme.typography.bodyMedium.tabular()) }
            if (n > 5) Muted("…and ${n - 5} more, the highest value first.")
            if (canManage) DangerButton("Treat all $n as zero", { askZero = true }, enabled = !busy)
            else Muted("Only a manager can treat uncounted items as zero.")
        }
        if (full && uncounted is Loaded.Failed) Row(
            Modifier.fillMaxWidth().background(HswColor.errorSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Could not check for items that were not counted.", Modifier.weight(1f), color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick = onRetryUncounted) { Text("Try again", color = HswColor.link) }
        }

        if (step == FinishStep.Review) {
            val shown = byImpact(lines).filter { variance(it) != 0.0 }
            if (shown.isEmpty()) StateBlock("Every counted item matched the system", compact = true)
            else shown.forEach { l -> CountLineCard(l, showValue = true, systemFirst = true) { HswButton("Recount", { onRecount(l) }, primary = false) } }
        }

        FlowRow(Modifier.fillMaxWidth().padding(top = HswSize.spaceXs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Back to counting", onBack, primary = false, enabled = !busy)
            if (step == FinishStep.Choose) HswButton("Review differences", { step = FinishStep.Review }, primary = false, enabled = !busy)
            HswButton(if (busy) "Saving…" else "Save count", { if (left != null && n > 0) askSave = true else onSave() }, enabled = !busy && t.counted > 0)
        }
    }
    if (askSave) ConfirmDialog(
        "$n ${if (n == 1) "item was" else "items were"} not counted",
        "They have stock on the system but nobody scanned them. Saving leaves their stock exactly as it is: no adjustment is made for them.",
        "Save anyway", onConfirm = onSave, onDismiss = { askSave = false }, cancelLabel = "Keep counting",
    )
    if (askZero) ConfirmDialog(
        "Treat $n ${if (n == 1) "item" else "items"} as zero?",
        "Every item with stock on the system that was not scanned will be counted as 0, so NAV gets a negative adjustment for all of it. Only do this if the whole store really has been counted.",
        "Treat as zero", onConfirm = onZero, onDismiss = { askZero = false }, danger = true,
    )
}

/** Copy for NAV, for a stock take: a Positive adjustment tab and a Negative adjustment tab, because NAV takes them as two item journal entry types. */
@Composable
fun CountNavDialog(
    count: CountRow, lines: List<CountLine>, onRecord: suspend (Side, String) -> CountRow, onChanged: (CountRow) -> Unit,
    onClose: () -> Unit, onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val split = remember(lines) { splitAdjustments(lines) }
    var tab by remember { mutableStateOf(sidesToPost(count.navPosRef, count.navNegRef, split).firstOrNull() ?: Side.Positive) }
    val copied = remember { mutableStateListOf<Side>() }
    var ref by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    val mine = split[tab]
    val totals = sideTotals(mine)
    val entered = (if (tab == Side.Positive) count.navPosRef else count.navNegRef)?.takeIf { it.isNotEmpty() }
    val adjmt = if (tab == Side.Positive) "Positive Adjmt." else "Negative Adjmt."

    fun copy() {
        if (!copyText(context, "NAV adjustment", navAdjustText(lines, tab))) return onMessage("Could not copy. Select the lines and copy them by hand.")
        if (tab !in copied) copied.add(tab)
        onMessage("Copied ${mine.size} ${if (mine.size == 1) "line" else "lines"}. Paste them into a NAV item journal as $adjmt entries.")
    }
    fun record() {
        if (ref.trim().isEmpty() || busy) return
        val side = tab
        busy = true
        scope.launch {
            try {
                val next = onRecord(side, ref.trim())
                onChanged(next)
                ref = ""
                onMessage(if (next.status == "posted") "Both adjustments are entered in NAV. This count is complete." else "${SIDE_LABEL.getValue(side)} recorded.")
                sidesToPost(next.navPosRef, next.navNegRef, split).firstOrNull()?.let { tab = it }
            } catch (e: Exception) {
                e.unlessCancelled()
                Usage.trackError("count nav", e)
                onMessage("Could not record that. Try again.")
            } finally { busy = false }
        }
    }

    HswDialog("Copy for NAV", onClose) {
        Muted("NAV takes gains and losses as two kinds of item journal entry. Copy one tab, paste it into an item journal, then do the other.")
        Segmented(listOf(Side.Positive to "Positive (${split.positive.size})", Side.Negative to "Negative (${split.negative.size})"), tab, { tab = it })
        Muted(SIDE_HELP.getValue(tab))
        if (mine.isEmpty()) StateBlock("Nothing to adjust", "No item came out ${if (tab == Side.Positive) "above" else "below"} the system in this count.", compact = true)
        else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                Text("${totals.lines} ${if (totals.lines == 1) "line" else "lines"}, ${fmtQty(totals.units)} units, ${money(totals.value)}", style = MaterialTheme.typography.titleMedium.tabular())
                Text("at store cost", style = MaterialTheme.typography.bodyMedium)
                if (entered != null) ToneChip("Entered in NAV", Tone.Ok) else if (tab in copied) ToneChip("Copied", Tone.Promo)
            }
            mine.forEach { l ->
                Rule()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Column(Modifier.weight(1f)) {
                        Text(l.description, style = MaterialTheme.typography.bodyMedium)
                        Text(l.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("× ${fmtQty(abs(variance(l)))}", style = MaterialTheme.typography.titleMedium.tabular())
                        Text(money(abs(variance(l)) * l.unitCost), style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                    }
                }
            }
            // One primary at a time: Copy until this tab is copied, then Mark as entered.
            HswButton(if (tab in copied) "Copy again" else "Copy ${SIDE_LABEL.getValue(tab).lowercase()}", ::copy, Modifier.fillMaxWidth(), primary = tab !in copied || entered != null)
            if (entered != null) Note("Entered in NAV as $entered.")
            else {
                Text("Entered in NAV?", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = HswSize.spaceSm))
                HswField("NAV journal batch or document number", ref, { ref = it }, placeholder = "STOCKTAKE-001", imeAction = ImeAction.Done, onDone = ::record)
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Not yet", onClose, primary = false)
                    HswButton(if (busy) "Saving…" else "Mark as entered", ::record, primary = tab in copied, enabled = ref.trim().isNotEmpty() && !busy)
                }
            }
        }
        if (count.status == "posted") Note("Both adjustments are entered in NAV. This count is complete.")
    }
}

/** The web Loaded spinner, sized for a popup. */
@Composable
internal fun PopupLoading() { Box(Modifier.fillMaxWidth().heightIn(min = 96.dp)) { LoadingState() } }
