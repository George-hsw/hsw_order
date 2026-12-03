package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.BackLink
import au.com.hsw.orders.ui.components.Disclosure
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.Stat
import au.com.hsw.orders.ui.components.StatGrid
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.clickable
import au.com.hsw.orders.ui.theme.animatedItems
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ClosureDetail
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.domain.REQUEST_CHIP
import au.com.hsw.orders.domain.REQUEST_LABEL
import au.com.hsw.orders.domain.ShortNeed
import au.com.hsw.orders.domain.byItem
import au.com.hsw.orders.domain.byStore
import au.com.hsw.orders.domain.canTakeBack
import au.com.hsw.orders.domain.closureProgress
import au.com.hsw.orders.domain.leftOverAfter
import au.com.hsw.orders.domain.localeCompare
import au.com.hsw.orders.domain.reconcile
import au.com.hsw.orders.domain.summary
import au.com.hsw.orders.domain.units
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.LoadingState
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.launch

private fun u(n: Int) = units(n.toDouble())
private fun js(n: Double) = au.com.hsw.orders.domain.jsNum(n)

/** One closure or push: the planner while it is a draft, how stores answered once it is sent (the web ClosureDashboard). */
@Composable
fun ClosureDetailScreen(id: String, stores: List<StoreRow>, access: Access, onMessage: (String) -> Unit, onBack: () -> Unit, vm: ClosureDetailViewModel) {
    val s by vm.state.collectAsState()
    LaunchedEffect(Unit) { vm.start(id, stores) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    val d = when (val st = s.detail) {
        Loaded.Loading, Loaded.Off -> return LoadingState()
        Loaded.Failed -> return Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            StateBlock("The transfer did not load", error = true, onRetry = vm::load)
            HswButton("Back to transfers", onBack, primary = false)
        }
        is Loaded.Ready -> st.data
    }
    val storeName = { sid: String -> stores.firstOrNull { it.id == sid }?.name ?: "A store" }
    val plan = s.plan
    if (plan != null) Planner(d, plan, stores, storeName, access, vm, onMessage, onBack) else Sent(d, s.offer, stores, storeName, access, vm, onBack)
}

private sealed interface PlanAsk {
    data object Suggest : PlanAsk
    data object Fill : PlanAsk
    data object Delete : PlanAsk
    data class Send(val lines: List<String>) : PlanAsk
}

/** A draft: choose the stores, see the suggestion, adjust, send (the web Planner). */
@Composable
internal fun Planner(d: ClosureDetail, p: PlanState, stores: List<StoreRow>, storeName: (String) -> String, access: Access, vm: ClosureDetailViewModel, onMessage: (String) -> Unit, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf<PlanAsk?>(null) }
    val isPush = d.closure.kind == "push" // a push has no stock pool: every chosen store is asked for its own quantity
    val closingStore = stores.firstOrNull { it.id == d.closure.closingStoreId }
    val candidates = remember(stores, d.closure.closingStoreId) { vm.candidates(d.closure.closingStoreId) }
    val closing = remember(p.lines) { p.closing }
    val cost = remember(p.lines) { p.lines.associate { it.itemCode to it.unitCost } }
    val info = remember(p.lines) { p.lines.associateBy { it.itemCode } }
    val needLines = remember(p.need) { p.need.map { ShortNeed(it.storeId, it.itemCode, it.shortfall) } }
    val sum = remember(p.alloc, closing, cost) { summary(p.alloc, closing, cost) }
    val problems = remember(p.alloc, closing, isPush) { if (isPush) emptyList() else reconcile(p.alloc, closing) }
    val storeRows = remember(p.alloc, needLines, p.suggested) { byStore(p.alloc, needLines, p.suggested).filter { r -> r.lines.any { it.qty > 0 || it.suggested > 0 } } }
    val itemRows = remember(p.alloc, needLines, closing) { byItem(p.alloc, needLines, closing) }
    val stale = p.picked.sorted() != p.savedStores.sorted() && p.planned
    val hasPlan = sum.allocated > 0
    val asking = storeRows.count { it.units > 0 }
    val title = d.closure.name.ifEmpty { if (isPush) "Push to stores" else "${closingStore?.name ?: "Store"} closing" }
    val again = if (isPush) "Set them again" else "Work out the suggestions again"

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                BackLink(if (isPush) "All sends" else "All transfers", onBack)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    ToneChip("Draft", Tone.Warn)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                    Muted(
                        (if (isPush) "${sum.items} ${if (sum.items == 1) "item" else "items"} to send to stores${closingStore?.let { ", from ${it.name}" } ?: ""}"
                        else "${closingStore?.name ?: "Closing store"}, ${sum.items} items, ${u(sum.units)} units") +
                            ". Started ${transferDay(d.closure.createdAt)}${if (d.closure.createdBy.isNotEmpty()) " by ${access.who(d.closure.createdBy)}" else ""}.",
                    )
                }
            }
        }

        item(key = "stores") {
            OrderCard {
                SectionHead(if (isPush) "Which stores" else "Which stores take part",
                    if (isPush) "Choose every store, or only some. Each chosen store is asked to buy the items." else "Only these stores are offered the stock. Stock and sales are as at the last nightly sync.")
                StoreTicks(candidates.map { it.id to it.name }, p.picked) { sid, on -> vm.pick(sid, on) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Choose all", vm::pickAll, primary = false)
                    HswButton("Choose none", vm::pickNone, primary = false)
                    if (isPush) HswButton(if (p.working) "Setting quantities…" else if (p.planned) "Give every store the listed quantity again" else "Give every store the listed quantity",
                        { if (p.hasAny) ask = PlanAsk.Fill else vm.fillSame() }, primary = !p.planned, enabled = !p.working && p.picked.isNotEmpty())
                    else HswButton(if (p.working) "Working it out…" else if (p.planned) "Work out the suggestions again" else "Work out the suggestions",
                        { if (p.picked.isEmpty()) onMessage("Choose at least one store.") else if (p.hasAny) ask = PlanAsk.Suggest else vm.suggest() },
                        primary = !p.planned, enabled = !p.working && p.picked.isNotEmpty())
                }
                if (stale) Note("The stores have changed since the quantities were set. $again to include the change.")
            }
        }

        item(key = "list") {
            var open by remember { mutableStateOf(p.lines.isEmpty()) }
            OrderCard {
                Disclosure("Items on this list (${p.lines.size})", open, { open = !open }, aside = false)
                Muted("Add, change or remove${if (isPush) ". The quantity is what each store is asked for" else ""}")
                if (open) {
                    ItemPicker(disabled = p.listBusy, onMessage = onMessage) { item, qty -> vm.addLine(item.code, qty) }
                    p.lines.forEach { l ->
                        Rule()
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                            Column(Modifier.weight(1f)) {
                                Text(l.description, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(l.itemCode, style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                            }
                            CommitQtyBox(l.qty, "${if (isPush) "Per store" else "Quantity"} of ${l.itemCode}", enabled = !p.listBusy) { q -> q != l.qty && vm.changeLine(l.itemCode, q) }
                            HswIconButton(ICON_CLOSE, "Remove ${l.itemCode}", { scope.launch { vm.changeLine(l.itemCode, 0) } }, enabled = !p.listBusy)
                        }
                    }
                }
                if (p.listChanged && p.planned) Note("The list has changed since the quantities were set. $again to include the change.")
            }
        }

        if (p.planned) {
            item(key = "kpis") {
                Kpis {
                    val m = Modifier.weight(1f)
                    if (isPush) {
                        StatTile("Units asked for", u(sum.allocated), "${sum.items} ${if (sum.items == 1) "item" else "items"}", m)
                        if (sum.valueAllocated > 0) StatTile("Value, at cost", money(sum.valueAllocated), "all stores together", m)
                    } else {
                        StatTile("Units going to stores", "${u(sum.allocated)} of ${u(sum.units)}", "${js(sum.pctAllocated)}% of the stock", m)
                        if (sum.valueTotal > 0) StatTile("Value going, at cost", money(sum.valueAllocated), "of ${money(sum.valueTotal)}", m)
                        StatTile("Left over", u(sum.left), if (sum.valueTotal > 0) "${money(sum.valueLeft)} at cost" else "units", m)
                    }
                    StatTile("Stores asked", storeRows.count { it.units > 0 }.toString(), "of ${p.picked.size} taking part", m)
                }
            }
            if (problems.isNotEmpty()) item(key = "problems") {
                Note("This cannot be sent yet\n" + problems.take(5).joinToString("\n") { "• ${it.message}" }, bad = true)
            }
            item(key = "whohead") {
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    SectionHead("Who gets what",
                        "Change any quantity, or set one to 0 to leave a store out for that item. " +
                            (if (isPush) "A store’s need is shown beside it for guidance." else "A store’s need is worked out from its sales and stock, so a quantity above it is marked.") +
                            when (p.saving) { "saving" -> " Saving…"; "saved" -> " Saved."; else -> "" })
                    Segmented(listOf("store" to "By store", "item" to "By item (${sum.items})"), p.view, vm::setView)
                }
            }
            if (p.view == "store") {
                if (storeRows.isEmpty()) item(key = "nothing") { StateBlock("Nothing suggested", "None of the chosen stores falls short of these items. Place items by hand under By item.", compact = true) }
                else animatedItems(storeRows, key = { "s-" + it.store }) { r ->
                    OrderCard {
                        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                            Text(storeName(r.store), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Text("${unitsWord(r.units)}, ${money(r.lines.sumOf { it.qty * (cost[it.code] ?: 0.0) })}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                        }
                        r.lines.forEach { l ->
                            Rule()
                            Text(boldCode(l.code, " ${info[l.code]?.description ?: ""}"), style = MaterialTheme.typography.bodyMedium)
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                                StatGrid(buildList {
                                    if (!isPush) add(Stat("Available", (info[l.code]?.qty ?: 0).toString()))
                                    add(Stat("Store needs", l.shortfall.toString()))
                                    if (!isPush) add(Stat("Suggested", l.suggested.toString()))
                                }, Modifier.weight(1f), columns = 3)
                                Column(horizontalAlignment = Alignment.End) {
                                    SelectQtyBox(l.qty, { q -> vm.setQty(r.store, l.code, q) }, "Units of ${l.code} for ${storeName(r.store)}")
                                    if (!isPush && l.over && l.qty > 0) ToneChip("Above need", Tone.Warn)
                                }
                            }
                        }
                    }
                }
            } else {
                animatedItems(itemRows, key = { "i-" + it.code }) { r ->
                    OrderCard(if (r.overAllocated) Modifier.alpha(0.6f) else Modifier) {
                        Text(boldCode(r.code, " ${info[r.code]?.description ?: ""}"), style = MaterialTheme.typography.bodyMedium, color = if (r.overAllocated) HswColor.muted else HswColor.ink)
                        val going = r.stores.filter { it.qty > 0 }
                        if (going.isEmpty()) Muted("No one yet") else going.forEach { st -> Text(buildAnnotatedString { append(storeName(st.store) + " "); withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum")) { append(st.qty.toString()) } }, style = MaterialTheme.typography.bodyMedium) }
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm), verticalAlignment = Alignment.CenterVertically) {
                                if (!isPush) {
                                    CountFact("Available", r.closing.toString())
                                    if (r.left > 0) ToneChip("Left over ${r.left}", Tone.Warn) else CountFact("Left over", r.left.toString())
                                }
                            }
                            HswButton(if (!isPush && r.left > 0) "Place" else "Change", { vm.openItem(r.code) }, primary = false)
                        }
                    }
                }
            }
        }

        item(key = "send") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton(if (p.sending) "Sending…" else if (asking > 0) "Send to $asking ${if (asking == 1) "store" else "stores"}" else "Send to stores", {
                    scope.launch { vm.prepareSend(storeName)?.let { ask = PlanAsk.Send(it) } }
                }, Modifier.fillMaxWidth(), enabled = hasPlan && problems.isEmpty() && !p.sending && !p.working)
                if (!p.planned) Muted(if (isPush) "Choose the stores and set the quantities to see who gets what." else "Choose the stores and work out the suggestions to see who gets what.")
                DangerButton("Delete draft", { ask = PlanAsk.Delete }, Modifier.padding(top = HswSize.spaceSm))
            }
        }
    }

    p.openItem?.let { code ->
        val left = itemRows.firstOrNull { it.code == code }?.left ?: 0
        HswDialog(code, { vm.openItem(null) }) {
            Muted("${info[code]?.description ?: ""}." + if (isPush) " Set how many each store is asked for." else " The closing store has ${info[code]?.qty ?: 0}, and $left ${if (left == 1) "is" else "are"} left over.")
            candidates.filter { it.id in p.picked }.forEach { st ->
                val sf = p.need.firstOrNull { it.storeId == st.id && it.itemCode == code }
                val q = p.alloc[st.id]?.get(code) ?: 0
                Rule()
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Column(Modifier.weight(1f)) {
                        Text(st.name, style = MaterialTheme.typography.titleMedium)
                        Muted(if (sf != null) "needs ${js(sf.shortfall)}" else "does not stock it")
                        if (sf != null && q > sf.shortfall) ToneChip("Above need", Tone.Warn)
                    }
                    SelectQtyBox(q, { n -> vm.setQty(st.id, code, n) }, "Units for ${st.name}")
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { HswButton("Done", { vm.openItem(null) }) }
        }
    }

    when (val a = ask) {
        PlanAsk.Suggest -> ConfirmDialog("Work out the suggestions again?", "This replaces the quantities you have now, including any changes you made by hand.", "Replace them",
            onConfirm = vm::suggest, onDismiss = { ask = null })
        PlanAsk.Fill -> ConfirmDialog("Replace the quantities?", "Every chosen store will be given the listed quantity again, replacing any change you made by hand.", "Replace them",
            onConfirm = vm::fillSame, onDismiss = { ask = null })
        PlanAsk.Delete -> ConfirmDialog("Delete this draft?", "The uploaded list and the quantities are removed. Nothing has been sent to any store.", "Delete draft",
            onConfirm = { vm.deleteDraft(onBack) }, onDismiss = { ask = null }, danger = true)
        is PlanAsk.Send -> ConfirmDialog(
            "Send to ${a.lines.size} ${if (a.lines.size == 1) "store" else "stores"}?",
            (if (isPush) "Each store is asked to buy these items and is told straight away." else "Each store is asked to accept, lower or decline its share, and is told straight away.") +
                " You cannot change the quantities after this, but you can take back a request that has not been answered and offer what is left to other stores.\n\n" +
                a.lines.joinToString("\n") { "• $it" } +
                "\n\nStock figures are as at the last nightly sync, so a store’s need may have changed since.",
            "Send the requests", onConfirm = { vm.send(a.lines.size) }, onDismiss = { ask = null },
        )
        null -> Unit
    }
}

/** A sent closure: how each store answered, what is left, and a way to offer the left over to other stores (the web ClosureSent). */
@Composable
internal fun Sent(d: ClosureDetail, offer: ReofferState?, stores: List<StoreRow>, storeName: (String) -> String, access: Access, vm: ClosureDetailViewModel, onBack: () -> Unit) {
    var takeBack by remember { mutableStateOf<Pair<String, String>?>(null) }
    val closingStore = stores.firstOrNull { it.id == d.closure.closingStoreId }
    val progress = remember(d) { closureProgress(d.requests.map { it.status }) }
    val left = remember(d) { leftOverAfter(d.lines, d.requests, d.requestLines) }
    val leftItems = d.lines.filter { (left[it.itemCode] ?: 0) > 0 }
    val leftUnits = leftItems.sumOf { left[it.itemCode] ?: 0 }
    fun linesOf(rid: String) = d.requestLines.filter { it.requestId == rid }
    val requests = remember(d) { d.requests.sortedWith { a, b -> localeCompare(storeName(a.toStoreId), storeName(b.toStoreId)).takeIf { it != 0 } ?: a.round.compareTo(b.round) } }
    val title = d.closure.name.ifEmpty { if (d.closure.kind == "push") "Push to stores" else "${closingStore?.name ?: "Store"} closing" }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        item(key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                BackLink("All transfers", onBack)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    ToneChip("Sent", Tone.Ok)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                    Muted("${closingStore?.name ?: if (d.closure.kind == "push") "No sending store, so stores were asked to order" else "Closing store"}, sent ${transferWhen(d.closure.sentAt)}${if (d.closure.createdBy.isNotEmpty()) " by ${access.who(d.closure.createdBy)}" else ""}.")
                }
                HswButton("Refresh", { vm.refresh() }, primary = false)
            }
        }
        item(key = "kpis") {
            Kpis {
                val m = Modifier.weight(1f)
                StatTile("Waiting for an answer", progress.waiting.toString(), "of ${progress.total} ${if (progress.total == 1) "request" else "requests"}", m)
                StatTile("Accepted", (progress.accepted + progress.received).toString(), "${progress.received} received", m)
                StatTile("Declined", progress.declined.toString(), modifier = m)
                StatTile("Left over", u(leftUnits), "${leftItems.size} ${if (leftItems.size == 1) "item" else "items"}", m)
            }
        }
        item(key = "answershead") { SectionHead("How each store answered", "Stores are told the moment a request is sent. This list updates when you refresh.") }
        animatedItems(requests, key = { it.id }) { r ->
            val lines = linesOf(r.id)
            OrderCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(storeName(r.toStoreId), style = MaterialTheme.typography.titleMedium)
                        if (r.round > 1) Muted("Offered again, round ${r.round}")
                    }
                    ToneChip(REQUEST_LABEL[r.status] ?: r.status, chipTone(REQUEST_CHIP[r.status] ?: ""))
                }
                StatGrid(listOf(
                    Stat("Asked", "${lines.sumOf { it.qtyRequested }} (${money(lines.sumOf { it.qtyRequested * it.unitCost })})"),
                    Stat("Accepted", if (r.status == "sent" || r.status == "cancelled") "–" else "${lines.sumOf { it.qtyAccepted ?: 0 }} (${money(lines.sumOf { (it.qtyAccepted ?: it.qtyRequested) * it.unitCost })})"),
                ), columns = 2)
                when {
                    r.status == "declined" -> { Text(r.declineReason, style = MaterialTheme.typography.bodyMedium); Muted("${access.who(r.respondedBy)}, ${transferWhen(r.respondedAt)}") }
                    r.respondedAt != null -> Muted("${access.who(r.respondedBy)}, ${transferWhen(r.respondedAt)}${if (r.receivedAt != null) ". Received ${transferWhen(r.receivedAt)}" else if (r.copiedAt != null) ". Copied for NAV" else ""}")
                    else -> Muted("Not yet")
                }
                if (canTakeBack(r.status)) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { DangerButton("Take back", { takeBack = r.id to storeName(r.toStoreId) }) }
            }
        }
        item(key = "lefthead") { SectionHead("Left over", "What no live request holds: stock declined, lowered or taken back, and anything nobody needed.") }
        if (leftItems.isEmpty()) item(key = "noleft") { Muted("Everything on the sheet is with a store.") }
        else {
            items(leftItems.take(30), key = { "l-" + it.itemCode }) { l ->
                OrderCard {
                    Text(boldCode(l.itemCode, " ${l.description}"), style = MaterialTheme.typography.bodyMedium)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        StatGrid(listOf(Stat("On the sheet", l.qty.toString()), Stat("With stores", (l.qty - (left[l.itemCode] ?: 0)).toString())), Modifier.weight(1f), columns = 2)
                        ToneChip("Left over ${left[l.itemCode]}", Tone.Warn)
                    }
                }
            }
            item(key = "leftmore") {
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    if (leftItems.size > 30) Muted("The first 30 of ${leftItems.size} items are shown.")
                    HswButton("Offer the left over to other stores", vm::openOffer, Modifier.fillMaxWidth())
                }
            }
        }
    }

    offer?.let { o -> Reoffer(d, o, left, storeName, vm) }
    takeBack?.let { (rid, store) ->
        ConfirmDialog("Take back the request to $store?", "The store will no longer see it, and its stock goes back to what is left over.", "Take it back",
            onConfirm = { vm.takeBack(rid) }, onDismiss = { takeBack = null }, danger = true)
    }
}

/** Choose stores for the left over, see the suggested split, and send it as new requests (the next round). */
@Composable
private fun Reoffer(d: ClosureDetail, o: ReofferState, left: Map<String, Int>, storeName: (String) -> String, vm: ClosureDetailViewModel) {
    val asked = remember(d) { d.requests.filter { it.status != "cancelled" }.map { it.toStoreId }.toSet() }
    val declined = remember(d) { d.requests.filter { it.status == "declined" }.map { it.toStoreId }.toSet() }
    val candidates = remember(d) { vm.candidates(d.closure.closingStoreId) }
    val codes = remember(d, left) { d.lines.filter { (left[it.itemCode] ?: 0) > 0 }.map { it.itemCode } }
    val plan = o.plan
    val perStore = plan?.map { it.first }?.distinct()?.map { s -> Triple(s, plan.filter { it.first == s }.sumOf { it.third }, plan.count { it.first == s }) } ?: emptyList()
    val unplaced = if (plan == null) 0 else codes.sumOf { c -> (left[c] ?: 0) - plan.filter { it.second == c }.sumOf { it.third } }

    HswDialog("Offer the left over", vm::closeOffer) {
        Muted("Choose the stores to offer it to. The app suggests a split from what each store needs. A store that declined is not ticked, and one you have already asked is only ticked if you choose it.")
        StoreTicks(candidates.map { it.id to it.name + if (it.id in declined) " (declined)" else if (it.id in asked) " (asked)" else "" }, o.picked) { sid, on -> vm.offerPick(sid, on) }
        if (plan != null) {
            if (perStore.isEmpty()) Note("Nothing would go to these stores.")
            else perStore.forEach { (s, unitsN, lines) ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Text(storeName(s), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                    Text("$lines ${if (lines == 1) "item" else "items"}, ${unitsWord(unitsN)}", style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
                }
            }
            if (unplaced > 0) Muted("$unplaced units would still be left over.")
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton(if (o.busy) "Working…" else if (plan != null) "Work it out again" else "Work out the split", { vm.workOffer(left, codes) }, primary = false, enabled = o.picked.isNotEmpty(), busy = o.busy)
            HswButton(if (perStore.isEmpty()) "Send to stores" else "Send to ${perStore.size} ${if (perStore.size == 1) "store" else "stores"}", vm::sendOffer, enabled = !o.busy && !plan.isNullOrEmpty())
        }
    }
}
