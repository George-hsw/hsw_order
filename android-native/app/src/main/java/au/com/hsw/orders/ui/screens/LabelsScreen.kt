package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.rememberBarcodeScanner
import android.content.ClipData
import au.com.hsw.orders.ui.theme.animatedItems
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.LabelJob
import au.com.hsw.orders.domain.LabelTemplate
import au.com.hsw.orders.domain.MAX_QTY
import au.com.hsw.orders.domain.PRICE
import au.com.hsw.orders.domain.customProblem
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.priceOf
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.PriceItem
import au.com.hsw.orders.domain.QueueItem
import au.com.hsw.orders.domain.TEMPLATES
import au.com.hsw.orders.domain.discountOf
import au.com.hsw.orders.domain.dollars
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.nowPrice
import au.com.hsw.orders.domain.problemOf
import au.com.hsw.orders.domain.searchItems
import au.com.hsw.orders.domain.templateOf
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_MINUS
import au.com.hsw.orders.ui.components.ICON_PLUS
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.SectionTitle
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.MotionEnter
import kotlinx.coroutines.launch
import java.io.File

internal sealed interface LabelsAsk {
    data object Clear : LabelsAsk
    data object SpacesLeft : LabelsAsk
    data class Delete(val job: LabelJob) : LabelsAsk
    /** Add your own item, or (with a line) change one already waiting. */
    data class Own(val line: QueueItem? = null) : LabelsAsk
}

private const val SORT_KEY = "\u0000sort" // the To sort button in the type switch
private const val PRICE_KEY = "\u0000price" // the Price updates button in the type switch

/**
 * Labels: a print queue for price labels, shared by every device in the store and kept up to date live (items are added here or from
 * Price check on any device). Print when the sheet is full, or print what you have. Every print is kept under Past prints.
 */
@Composable
fun LabelsScreen(access: Access, onMessage: (String) -> Unit, vm: LabelsViewModel) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val stores = access.stores
    val s by vm.state.collectAsState()
    ShareScreen(s.storeId) // George answers about the store chosen here
    val v = remember(s) { LabelsView(s) }
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    LaunchedEffect(Unit) {
        val saved = prefs.getString(STORE_KEY, null) // the same store Price check and the Order tab last used
        vm.start(stores.firstOrNull { it.id == saved }?.id ?: stores.firstOrNull()?.id ?: "")
    }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    LaunchedEffect(Unit) { vm.sheets.collect { if (!sharePdf(context, it.bytes)) onMessage("The labels could not be opened. Try again.") } }
    LaunchedEffect(v.asking) { if (!v.asking) vm.clearPicked() }
    LaunchedEffect(s.draft?.job?.id) { if (s.draft != null) list.animateScrollToItem(0) }
    var ask by remember { mutableStateOf<LabelsAsk?>(null) }

    // A scan session: the scanner reads one code at a time, so it opens again after each item until it is closed or a scan misses.
    var scanning by remember { mutableStateOf(false) }
    val scanner = rememberBarcodeScanner(onMessage)
    fun scan() {
        scanning = true
        scanner.read({ scanning = false }) { value ->
                scope.launch {
                    val st = vm.state.value
                    val now = LabelsView(st)
                    // Not in the price list: an EX-APL item no store ranges is looked up online.
                    val it = findByScan(value, PriceIndex(st.items))
                        ?: if (st.items.isNotEmpty()) try { vm.lookup(value) } catch (e: Exception) { e.unlessCancelled(); null } else null
                    when {
                        it == null -> {
                            Beep.miss(); scanning = false
                            onMessage(if (st.items.isNotEmpty()) "$value is not in the price list" else "The item list is still loading. Scan again in a moment.")
                        }
                        now.asking -> { Beep.ok(); vm.pick(it) } // the card asks; scanning carries on once it is answered
                        !vm.add(it.code, it.description, 1) -> { Beep.miss(); scanning = false; onMessage("${it.description} was not added. Scan it again.") }
                        else -> { Beep.ok(); onMessage("Added 1: ${it.description}"); scan() }
                    }
                }
            }
    }
    val afterCard = { if (scanning) scan() }

    if (stores.isEmpty()) { StateBlock("No stores yet", "Add a store on the Stores tab first."); return }

    LabelsBody(access, s, v, vm, list, onScan = ::scan, afterCard = afterCard, onStore = { id ->
        scanning = false
        prefs.edit().putString(STORE_KEY, id).apply(); vm.changeStore(id)
    }, onMessage = onMessage, onAsk = { ask = it })

    when (val a = ask) {
        LabelsAsk.Clear -> ConfirmDialog(
            "Clear the queue?",
            "The ${v.total} ${if (v.onPrice) "price update " else if (v.split) "${if (v.onToSort) "unsorted" else v.t.name} " else ""}${if (v.total == 1) "label" else "labels"} waiting will be removed${if (s.draft != null) "" else " on every device in this store"}.",
            "Clear queue", onConfirm = vm::clearAll, onDismiss = { ask = null }, danger = true,
        )
        LabelsAsk.SpacesLeft -> ConfirmDialog(
            "${v.sheet.spaceLeft} ${if (v.sheet.spaceLeft == 1) "space" else "spaces"} left on the sheet",
            "The last sheet has ${v.sheet.onLast} of ${v.per} labels. Add more to fill it, or print now and keep the rest of the sheet for next time.",
            "Print now", onConfirm = vm::printAll, onDismiss = { ask = null }, cancelLabel = "Add more",
        )
        is LabelsAsk.Delete -> ConfirmDialog(
            "Delete this past print?",
            "${a.job.labelCount} ${if (a.job.labelCount == 1) "label" else "labels"} printed ${vm.whenPrinted(a.job.printedAt)}. This cannot be undone.",
            "Delete", onConfirm = { vm.deleteJob(a.job) }, onDismiss = { ask = null }, danger = true,
        )
        is LabelsAsk.Own -> OwnItemDialog(a.line, onSave = { o -> vm.saveOwn(a.line, o).also { failed -> if (failed == null) ask = null } }, onClose = { ask = null })
        null -> Unit
    }
}

/** The Labels screen for a state: the type switch, the finder, the queue and past prints. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun LabelsBody(
    access: Access, s: LabelsState, v: LabelsView, vm: LabelsViewModel, list: androidx.compose.foundation.lazy.LazyListState, onScan: () -> Unit, afterCard: () -> Unit,
    onStore: (String) -> Unit, onMessage: (String) -> Unit, onAsk: (LabelsAsk) -> Unit,
) {
    val stores = access.stores
    val t = v.t
    val queue = v.queue

    LazyColumn(Modifier.fillMaxSize().imePadding(), state = list, contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            // The bar says Labels: the first line here says what the queue is for.
            ScreenLead("Scan or search items to add their labels, here or from Price check on any device", detail = "Print when the sheet is full, or print what you have.")
        }
        s.draft?.let { d ->
            item(key = "draft") {
                NoteWithAction(AnnotatedString("Editing the print from ${vm.whenPrinted(d.job.printedAt)}. Printing saves your changes to it."), "Stop editing", vm::stopEditing)
            }
        }
        item(key = "bar") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                if (stores.size > 1) Picker("Store", stores.map { it.id to it.name }, s.storeId, onStore)
                TypeSwitch(
                    TEMPLATES.map { x -> Triple(x.id, x.name + (v.countIn(x.id).takeIf { it > 0 }?.let { " · $it" } ?: ""), x.hint) } +
                        (if (v.split && v.toSort > 0) listOf(Triple(SORT_KEY, "To sort · ${v.toSort}", "")) else emptyList()) +
                        (if (s.draft == null && v.priceUpdates > 0) listOf(Triple(PRICE_KEY, "Price updates · ${v.priceUpdates}", "")) else emptyList()),
                    selected = if (v.onPrice) PRICE_KEY else if (v.onToSort) SORT_KEY else v.view.template,
                ) { id -> when (id) { SORT_KEY -> vm.showToSort(); PRICE_KEY -> vm.showPrice(); else -> vm.changeTemplate(id) } }
                if (t.clearance) {
                    HswField("Usual discount %", v.view.defaultDiscount, vm::setDefaultDiscount, keyboard = KeyboardType.Decimal, imeAction = ImeAction.Done)
                } else {
                    CheckRow("Barcode number", v.view.barcode, onChange = vm::setBarcode)
                    CheckRow("Teal band", v.view.teal, onChange = vm::setTeal)
                }
                CheckRow("Separate by label type", v.separate, enabled = v.known && s.draft == null, onChange = vm::toggleSeparate)
            }
        }
        when {
            v.locked -> item(key = "mode") { NoteWithAction(buildBold("Scans go to ", templateOf(v.view.template).name, ". Choose another type to swap."), "Unlock") { vm.setLocked(false) } }
            v.asking && !v.plain -> item(key = "mode") { NoteWithAction(AnnotatedString("Each scan asks which label type."), "Lock scans to ${t.name}") { vm.setLocked(true) } }
            !v.separate && s.draft == null && v.separated > 0 -> item(key = "mode") {
                Note("${v.separated} ${if (v.separated == 1) "label is" else "labels are"} waiting under a label type. Switch on Separate by label type to see ${if (v.separated == 1) "it" else "them"}.")
            }
        }
        item(key = "finder") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                ItemFinder(
                    items = s.items, asking = v.asking, onScan = onScan, onMessage = onMessage,
                    onPick = vm::pick, onAdd = { it, n -> vm.add(it.code, it.description, n) }, lookup = vm::lookup,
                )
                val p = s.picked
                MotionEnter(visible = v.asking && p != null) {
                    if (p != null) LabelCard(p, onAdd = { n, to, lock -> vm.addPicked(n, to, lock).also { ok -> if (ok) afterCard() } }, onSkip = { vm.skip(); afterCard() })
                }
                if (v.asking && s.note.isNotEmpty()) Note(s.note)
                HswButton("Add your own item", { onAsk(LabelsAsk.Own()) }, primary = false, enabled = s.storeId.isNotEmpty())
                Muted("For anything that is not on the system.")
            }
        }

        when {
            v.loading -> item(key = "qstate") {
                if (s.waitingFailed) StateBlock("The labels waiting did not load", error = true, onRetry = vm::loadWaiting)
                else LoadingBlock(120.dp)
            }
            queue.isEmpty() -> item(key = "qstate") {
                StateBlock("No ${if (v.split) "${t.name} " else ""}labels waiting", "Scan an item or search for it, give the number of labels, and add it.")
            }
            else -> {
                item(key = "sheet") {
                    if (v.onPrice) Note("Sent by operations for a price change: the items your store has stock of. ${if (v.split) "Choose a type for each item under Move to." else "Add them to your labels to print them."}")
                    else if (v.onToSort) Note("Choose a type for each item under Move to.")
                    else SheetNote(v.sheet.sheets, v.sheet.onLast, v.per, v.sheet.spaceLeft, t, v.startAt)
                }
                animatedItems(queue, key = { "${v.category}-${it.code}" }) { i ->
                    QueueLine(i, t, v.split, v.category, v.onPrice,
                        onQty = { vm.setQty(i.code, it) }, onDiscount = { vm.setDiscount(i.code, it) },
                        onMove = { to -> vm.move(i.code, to) }, onRemove = { vm.remove(i.code) }, onEdit = { onAsk(LabelsAsk.Own(i)) })
                }
                item(key = "actions") {
                    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        if (!v.plain) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                                Text("First label goes in position", Modifier.weight(1f), style = MaterialTheme.typography.labelMedium)
                                QtyBox(v.startAt.toString(), vm::typeStartAt, "First label goes in position")
                            }
                            Muted("of ${v.per}. Use this to carry on with a sheet that is already part used.")
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                            if (v.onPrice && !v.split) HswButton("Add all to labels", vm::addAllToList)
                            if (!v.plain) HswButton("Print ${v.total} ${if (v.total == 1) "label" else "labels"}", { if (v.sheet.spaceLeft > 0) onAsk(LabelsAsk.SpacesLeft) else vm.printAll() }, enabled = v.total != 0)
                            if (!v.plain && v.sheet.spaceLeft > 0 && v.full.print.isNotEmpty()) HswButton("Print full sheets only (${v.full.print.size})", vm::printFull, primary = false)
                            DangerButton("Clear queue", { onAsk(LabelsAsk.Clear) })
                        }
                    }
                }
            }
        }

        item(key = "pasthead") {
            SectionTitle("Past prints", Modifier.padding(top = HswSize.spaceMd), count = s.jobs.data?.size?.toString())
        }
        when (val jobs = s.jobs) {
            Loaded.Loading -> item(key = "pastload") { LoadingBlock(96.dp) }
            Loaded.Failed -> item(key = "pastfail") { StateBlock("The past prints did not load", error = true, onRetry = vm::loadJobs) }
            is Loaded.Ready -> if (jobs.data.isEmpty()) item(key = "pastnone") {
                StateBlock("Nothing printed yet", "Each print is kept here, so you can see it, change it, print it again or delete it.")
            } else items(jobs.data, key = { "job-" + it.id }) { j ->
                PastPrint(j, vm.whenPrinted(j.printedAt), access.names[j.printedBy.lowercase()] ?: j.printedBy,
                    onEdit = { vm.editJob(j) }, onReprint = { vm.reprintJob(j) }, onDelete = { onAsk(LabelsAsk.Delete(j)) })
            }
            Loaded.Off -> Unit
        }
    }
}

private fun buildBold(before: String, bold: String, after: String) = buildAnnotatedString {
    append(before); withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(bold) }; append(after)
}

/** The web .note with a quiet button at its end (Stop editing, Unlock, Lock scans to …). */
@Composable
private fun NoteWithAction(text: AnnotatedString, action: String, onAction: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(start = HswSize.spaceMd, end = HswSize.spaceXs, top = HswSize.spaceSm)) {
        Text(text, color = HswColor.ink, style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = onAction, modifier = Modifier.heightIn(min = HswNative.touch)) { Text(action, color = HswColor.link, style = MaterialTheme.typography.labelLarge) }
    }
}

/** A checkbox and its words, the whole row a 44 dp target (the web label.inline with a checkbox). */
@Composable
private fun CheckRow(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = HswNative.touch).clip(MaterialTheme.shapes.small)
            .clickable(enabled = enabled, role = Role.Checkbox) { onChange(!checked) },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) {
        Checkbox(checked, null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = HswColor.accent, checkmarkColor = HswColor.accentInk, uncheckedColor = HswColor.field))
        Text(label, color = if (enabled) HswColor.ink else HswColor.muted, style = MaterialTheme.typography.bodyLarge)
    }
}

/** The label types as the web's .segmented group: each with its size under it, and To sort when there is anything to sort. */
@Composable
private fun TypeSwitch(options: List<Triple<String, String, String>>, selected: String, onSelect: (String) -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().border(1.dp, HswColor.field, MaterialTheme.shapes.small).background(HswColor.paper2, MaterialTheme.shapes.small).padding(HswSize.space3xs),
        horizontalArrangement = Arrangement.spacedBy(HswSize.space3xs), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs), maxItemsInEachRow = 2,
    ) {
        options.forEach { (id, label, hint) ->
            val on = id == selected
            Column(
                Modifier.weight(1f).heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small)
                    .background(if (on) HswColor.paper3 else HswColor.paper2)
                    .border(if (on) 1.dp else 0.dp, if (on) HswColor.ink else Color.Transparent, MaterialTheme.shapes.small)
                    .clickable(role = Role.Tab) { onSelect(id) }
                    .semantics { contentDescription = label + (if (hint.isNotEmpty()) ", $hint" else "") + if (on) ", chosen" else "" }
                    .padding(horizontal = HswSize.spaceXs, vertical = HswSize.space2xs),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
            ) {
                Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) HswColor.ink else HswColor.ink2, maxLines = 1)
                if (hint.isNotEmpty()) Text(hint, style = MaterialTheme.typography.bodySmall, color = HswColor.muted, maxLines = 1)
            }
        }
    }
}

/** How the queue fills the sheets, and the map of the (first) sheet: spaces used before, labels on it, and empty ones. */
@Composable
private fun SheetNote(sheets: Int, onLast: Int, per: Int, spaceLeft: Int, t: LabelTemplate, startAt: Int) {
    Column(Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm)) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("${if (sheets == 1) "Sheet 1" else "$sheets sheets"}: $onLast of $per used on the last") }
                append(if (spaceLeft > 0) ". $spaceLeft ${if (spaceLeft == 1) "space" else "spaces"} left. Add ${if (spaceLeft == 1) "one more" else "$spaceLeft more"} to fill it." else ". The sheet is full.")
            },
            color = HswColor.ink, style = MaterialTheme.typography.bodyMedium,
        )
        val dash = remember { PathEffect.dashPathEffect(floatArrayOf(6f, 6f)) }
        Column(Modifier.padding(top = HswSize.spaceXs).widthIn(max = 256.dp).clearAndSetSemantics {}, verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            for (r in 0 until t.rows) Row(horizontalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
                for (c in 0 until t.cols) {
                    val n = r * t.cols + c
                    val kind = if (sheets <= 1) (if (n < startAt - 1) "used" else if (n < onLast) "on" else "") else "on"
                    Spacer(
                        Modifier.weight(1f).height(HswSize.spaceMd).clip(MaterialTheme.shapes.extraSmall)
                            .background(when (kind) { "on" -> HswColor.accent; "used" -> HswColor.paper3; else -> HswColor.paper2 })
                            .drawBehind {
                                val radius = CornerRadius(HswSize.radiusPill.toPx())
                                drawRoundRect(if (kind == "on") HswColor.accentEdge else HswColor.field, cornerRadius = radius, style = Stroke(1.dp.toPx(), pathEffect = if (kind == "used") dash else null))
                            },
                    )
                }
            }
        }
    }
}

/** A small box in the shared list that keeps what is being typed to itself and hands it over on leaving the box or pressing Done (the web CommitInput), so a live update never overwrites it half way. */
@Composable
private fun CommitBox(value: String, label: String, keyboard: KeyboardType, onCommit: (String) -> Unit) {
    var typed by remember { mutableStateOf<String?>(null) }
    val focus = LocalFocusManager.current
    QtyBox(typed ?: value, { typed = it }, label, keyboard = keyboard, onIme = { focus.clearFocus() }, onBlur = {
        val t = typed
        if (t != null && t != value) onCommit(t)
        typed = null
    })
}

/** One waiting line, in the web's phone layout of the list: the description, then the item, price, discount, labels and where it goes. */
@Composable
private fun QueueLine(
    i: QueueItem, t: LabelTemplate, split: Boolean, category: String, onPrice: Boolean, onQty: (String) -> Unit, onDiscount: (String) -> Unit, onMove: (String) -> Unit, onRemove: () -> Unit,
    onEdit: () -> Unit,
) {
    val bad = problemOf(i, t)
    val d = discountOf(i.discount)
    OrderCard {
        Text(i.description, style = MaterialTheme.typography.titleMedium)
        if (i.custom) Text("Own item", color = HswColor.muted, style = MaterialTheme.typography.bodySmall)
        if (bad.isNotEmpty()) Text(bad, color = HswColor.error, style = MaterialTheme.typography.bodySmall)
        FactRow("Item", i.code)
        FactRow(if (t.clearance) "Was" else "Price", i.price?.let(::dollars) ?: "–")
        if (t.clearance) {
            BoxRow("Discount %") { CommitBox(i.discount, "Discount percent for ${i.code}", KeyboardType.Decimal, onDiscount) }
            FactRow("Now", if (i.price != null && d != null) dollars(nowPrice(i.price, d)) else "–")
        }
        BoxRow("Labels") { CommitBox(i.qty.toString(), "Number of labels for ${i.code}", KeyboardType.Number, onQty) }
        if (split) Picker("Move to", (if (onPrice) listOf(PRICE to "Price updates") else emptyList()) + listOf("" to "To sort") + TEMPLATES.map { it.id to it.name }, category, onMove)
        FlowRow(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            if (i.custom) HswButton("Edit", onEdit, primary = false)
            if (onPrice && !split) HswButton("Add to labels", { onMove("") }, primary = false)
            HswButton("Remove", onRemove, primary = false)
        }
    }
}

/** A label for something that is not on the system: staff type its item number, description and price themselves (the web CustomLabelDialog). */
@Composable
private fun OwnItemDialog(line: QueueItem?, onSave: suspend (OwnItem) -> String?, onClose: () -> Unit) {
    var code by remember { mutableStateOf(line?.code ?: "") }
    var description by remember { mutableStateOf(line?.description ?: "") }
    var price by remember { mutableStateOf(line?.price?.let { jsFixed(it, 2) } ?: "") }
    var qty by remember { mutableStateOf("1") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun submit() {
        if (busy) return
        val n = minOf(MAX_QTY, qty.toIntOrNull() ?: 0)
        val problem = customProblem(code, description, price).ifEmpty { if (line == null && n < 1) "Enter 1 label or more." else "" }
        if (problem.isNotEmpty()) { error = problem; return }
        val p = priceOf(price) ?: return
        busy = true; error = ""
        scope.launch {
            val failed = try { onSave(OwnItem(code.trim().uppercase(), description.trim(), p, n)) } finally { busy = false }
            if (failed != null) error = failed
        }
    }
    HswDialog(if (line != null) "Change your own item" else "Add your own item", onClose) {
        Muted("For anything that is not on the system. It prints like any other label.")
        HswField("Item number", code, { code = it.take(60) })
        HswField("Description", description, { description = it.take(250) })
        HswField("Price (including GST)", price, { price = it }, keyboard = KeyboardType.Decimal, imeAction = if (line == null) ImeAction.Next else ImeAction.Done, onDone = { if (line != null) submit() })
        if (line == null) HswField("Labels", qty, { qty = it.filter { c -> c in '0'..'9' }.take(2) }, keyboard = KeyboardType.Number, imeAction = ImeAction.Done, onDone = { submit() })
        if (error.isNotEmpty()) Text(error, color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End)) {
            HswButton("Cancel", onClose, primary = false, enabled = !busy)
            HswButton(if (busy) "Saving…" else if (line != null) "Save" else "Add", { submit() }, enabled = !busy)
        }
    }
}

@Composable
private fun BoxRow(label: String, box: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Text(label, Modifier.weight(1f), color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        box()
    }
}

@Composable
private fun PastPrint(j: LabelJob, printed: String, by: String, onEdit: () -> Unit, onReprint: () -> Unit, onDelete: () -> Unit) {
    OrderCard {
        FactRow("Printed", printed)
        FactRow("By", by)
        FactRow("Type", templateOf(j.template).name)
        FactRow("Labels", j.labelCount.toString())
        Text("Items", color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        Text(j.lines.take(3).joinToString(", ") { "${it.qty} × ${it.code}" } + if (j.lines.size > 3) " and ${j.lines.size - 3} more" else "", style = MaterialTheme.typography.bodyMedium.tabular())
        FlowRow(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Edit", onEdit, primary = false)
            HswButton("Print again", onReprint, primary = false)
            DangerButton("Delete", onDelete)
        }
    }
}

/**
 * Find an item by code, barcode or name, choose it, give a quantity and add it (the web ItemPicker). While each scan asks for its type,
 * choosing an item hands it to the card instead.
 */
@Composable
private fun ItemFinder(
    items: List<PriceItem>, asking: Boolean, onScan: () -> Unit, onMessage: (String) -> Unit, onPick: (PriceItem) -> Unit, onAdd: suspend (PriceItem, Int) -> Boolean,
    /** Looked up online when a code typed and entered is not in the price list (EX-APL items no store ranges). */
    lookup: suspend (String) -> PriceItem?,
) {
    var find by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<PriceItem?>(null) }
    var qty by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val index = remember(items) { PriceIndex(items) }
    val matches = remember(items, find, picked) { if (picked != null) emptyList() else searchItems(items, find) }

    fun choose(it: PriceItem) {
        find = ""
        if (asking) { onPick(it); return }
        picked = it; qty = ""
    }
    fun add() {
        val p = picked ?: return
        val n = qty.filter { it in '0'..'9' }.toDoubleOrNull()?.toInt() ?: 0
        if (n < 1) return onMessage("Enter a quantity of 1 or more.")
        busy = true
        scope.launch {
            try { if (onAdd(p, n)) { picked = null; qty = "" } } finally { busy = false }
        }
    }

    val p = picked
    if (p != null) {
        OrderCard {
            Text(buildBold("", p.code, " ${p.description}"), style = MaterialTheme.typography.bodyLarge)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                QtyBox(qty, { qty = it }, "Quantity of ${p.code}", placeholder = "Qty", onIme = ::add)
                HswButton("Add", ::add, enabled = !busy)
                HswButton("Cancel", { picked = null; qty = "" }, primary = false, enabled = !busy)
            }
        }
    } else {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswField("Find an item", find, { find = it }, Modifier.weight(1f), placeholder = "Type a code, barcode or name…", imeAction = ImeAction.Search, onDone = {
                val exact = findByScan(find, index) ?: matches.singleOrNull()
                if (exact != null) choose(exact)
                else if (matches.isEmpty() && find.isNotBlank()) {
                    val asked = find
                    scope.launch {
                        try {
                            val it = lookup(asked)
                            if (it != null) choose(it) else onMessage("${asked.trim()} is not an item we know.")
                        } catch (e: Exception) { e.unlessCancelled(); onMessage("Could not look that item up. Check your connection and try again.") }
                    }
                }
            })
            HswButton("Scan", onScan, Modifier.heightIn(min = HswNative.field), primary = false, icon = ICON_SCAN)
        }
        if (matches.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).background(HswColor.paper2, MaterialTheme.shapes.medium)) {
            matches.forEachIndexed { n, m ->
                if (n > 0) Rule()
                Row(
                    Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable { choose(m) }.padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
                ) {
                    Text(buildBold("", m.code, " ${m.description}"), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    if (m.status.isNotEmpty() && m.status != "ACTIVE") ToneChip(m.status)
                }
            }
        }
    }
}

/** Asked after each scan or search while no type is locked: how many labels, and which type. One tap on a type adds them (the web LabelCard). */
@Composable
private fun LabelCard(item: PriceItem, onAdd: suspend (Int, String, Boolean) -> Boolean, onSkip: () -> Unit) {
    var qty by remember(item.code) { mutableStateOf("1") }
    var lock by remember(item.code) { mutableStateOf(false) }
    var busy by remember(item.code) { mutableStateOf(false) }
    var failed by remember(item.code) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val n = minOf(MAX_QTY, qty.toIntOrNull() ?: 0)
    fun add(category: String) {
        busy = true; failed = false
        scope.launch { if (!onAdd(n, category, lock)) { busy = false; failed = true } }
    }
    OrderCard(Modifier.semantics { contentDescription = "Add labels for ${item.code}" }) {
        Text(buildBold("", item.code, " ${item.description}"), style = MaterialTheme.typography.bodyLarge)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Text("Labels", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            HswIconButton(ICON_MINUS, "One label fewer", { qty = (n - 1).toString() }, enabled = !busy && n > 1)
            QtyBox(qty, { qty = it.filter { c -> c in '0'..'9' }.take(2) }, "Number of labels for ${item.code}")
            HswIconButton(ICON_PLUS, "One label more", { qty = (n + 1).toString() }, enabled = !busy && n < MAX_QTY)
        }
        CheckRow("Lock the type I choose", lock, onChange = { lock = it })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), maxItemsInEachRow = 2) {
            TEMPLATES.forEach { x -> HswButton(x.name, { add(x.id) }, Modifier.weight(1f), primary = false, enabled = !busy && n >= 1) }
            HswButton("Sort later", { add("") }, Modifier.fillMaxWidth(), primary = false, enabled = !busy && n >= 1)
        }
        if (failed) Text("Not added. Check your connection and try again.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = onSkip, enabled = !busy, modifier = Modifier.heightIn(min = HswNative.touch)) { Text("Skip this item", color = HswColor.link, style = MaterialTheme.typography.labelLarge) }
    }
}

/**
 * Gives the person the label sheet, as the web app does inside its Android build: the PDF is written to the cache and the share sheet
 * opens, offering the phone's PDF viewer, print, Drive and the rest. Returns false when nothing could be opened.
 */
private fun sharePdf(context: Context, bytes: ByteArray): Boolean = runCatching {
    val dir = File(context.cacheDir, "shared").apply { mkdirs() }
    val file = File(dir, "labels.pdf").apply { writeBytes(bytes) }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/pdf"; putExtra(Intent.EXTRA_STREAM, uri); putExtra(Intent.EXTRA_TITLE, "labels.pdf")
        clipData = ClipData.newRawUri("labels.pdf", uri); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val view = Intent(Intent.ACTION_VIEW).apply { setDataAndType(uri, "application/pdf"); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    context.startActivity(Intent.createChooser(send, "labels.pdf").apply {
        putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(view))
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    })
}.isSuccess
