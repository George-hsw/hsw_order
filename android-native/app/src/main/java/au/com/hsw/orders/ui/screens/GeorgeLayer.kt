package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.rememberWithCamera
import au.com.hsw.orders.ui.components.HswIconButton
import au.com.hsw.orders.ui.components.ICON_CLOSE
import android.Manifest
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import au.com.hsw.orders.ui.components.focusRing
import au.com.hsw.orders.ui.theme.pressFeedback
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.domain.AGENT_LABEL
import au.com.hsw.orders.domain.ChatSummary
import au.com.hsw.orders.domain.Turn
import au.com.hsw.orders.domain.UNSURE
import au.com.hsw.orders.domain.Who
import au.com.hsw.orders.domain.clock
import au.com.hsw.orders.domain.mediumWhen
import au.com.hsw.orders.domain.reportCsv
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.shareFile
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswDuration
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** What the screen behind George needs to fold the suggestions away on a tap anywhere else. */
private class PeekState { var open = false; var dock: Rect? = null; var close: () -> Unit = {} }

/**
 * Puts George over the app: the star in the corner of every screen, and the chat over everything when it is open (on a phone the web's George panel
 * fills the screen too). Only for people who belong to a store or are admin, and only once the server says George is on for them.
 */
@Composable
fun GeorgeLayer(access: Access, onMessage: (String) -> Unit, content: @Composable () -> Unit) {
    if (!access.works || access.isStoreAccount) { content(); return } // not one of a store device's four areas (ai_ok is false for it)
    val peek = remember { PeekState() }
    Box(
        Modifier.fillMaxSize().pointerInput(Unit) {
            // The suggestions fold away on a tap anywhere else; the tap still does what it does.
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                if (peek.open && peek.dock?.contains(down.position) != true) peek.close()
            }
        },
    ) {
        content()
        Scoped("george", access.email) { George(hiltViewModel(), peek, onMessage) }
    }
}

@Composable
private fun George(vm: GeorgeViewModel, peekState: PeekState, onMessage: (String) -> Unit) {
    LaunchedEffect(vm) { vm.messages.collect(onMessage) }
    val start = vm.start ?: return
    peekState.open = vm.peek; peekState.close = { vm.peek = false }
    BackHandler(enabled = vm.peek && !vm.open) { vm.peek = false }
    if (!vm.open) Dock(vm, peekState) else Panel(vm, start.photo, onMessage)
}

// ---------- The star in the corner ----------

@Composable
private fun Dock(vm: GeorgeViewModel, peekState: PeekState) {
    val reduced = rememberReducedMotion()
    val raised by GeorgeBridge.raised.collectAsState()
    val tilt by animateFloatAsState(if (vm.peek) 22.5f else 0f, if (reduced) tween(0) else tween(HswDuration.durShort), label = "tilt")
    val grow by animateFloatAsState(if (vm.peek) 1.06f else 1f, if (reduced) tween(0) else tween(HswDuration.durShort), label = "grow")
    val pills = listOf<Pair<String, () -> Unit>>("Ask anything" to { vm.enter() }) + vm.chips().filter { !it.prefill }.take(2).map { c -> c.label to { vm.enter(); vm.pick(c) } }
    Box(Modifier.fillMaxSize().navigationBarsPadding().padding(end = HswSize.spaceMd, bottom = HswSize.spaceMd + 88.dp * raised, start = HswSize.spaceMd), contentAlignment = Alignment.BottomEnd) {
        Column(
            Modifier.onGloballyPositioned { peekState.dock = it.boundsInRoot() }.semantics { contentDescription = "Suggestions" },
            horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
        ) {
            // Two quick questions and a way to type: the same few pills most assistants show, so the corner stays light. The rest are inside the chat.
            pills.withIndex().reversed().forEach { (i, p) ->
                AnimatedVisibility(
                    vm.peek,
                    enter = if (reduced) fadeIn(tween(0)) else fadeIn(tween(HswDuration.durShort, i * 45)) + slideInVertically(tween(HswDuration.durShort, i * 45)) { it / 3 },
                    exit = if (reduced) fadeOut(tween(0)) else fadeOut(tween(HswDuration.durMicro)) + slideOutVertically(tween(HswDuration.durMicro)) { it / 3 },
                ) {
                    Box(
                        Modifier.heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small).background(HswColor.paper2).border(1.dp, HswColor.rule, MaterialTheme.shapes.small)
                            .clickable(role = Role.Button, onClick = p.second).padding(horizontal = HswSize.spaceSm),
                        contentAlignment = Alignment.CenterStart,
                    ) { Text(p.first, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = if (i == 0) HswColor.accentEdge else HswColor.ink2) }
                }
            }
            // Tapping the star tilts it and the suggestions slide up out of it; tapping a suggestion opens the chat and asks it. The star itself
            // shrinks a little under the finger: no ripple, which drew a grey square behind it.
            val source = remember { MutableInteractionSource() }
            Box(
                Modifier.size(56.dp).focusRing(source, CircleShape).pressFeedback(source, pressedScale = 0.9f)
                    .clickable(interactionSource = source, indication = null, role = Role.Button) { vm.peek = !vm.peek }
                    .semantics { contentDescription = "Ask George"; stateDescription = if (vm.peek) "Suggestions showing" else "Suggestions hidden" },
                contentAlignment = Alignment.Center,
            ) { GeorgeStar(Modifier.size(56.dp).rotate(tilt).scale(grow)) }
        }
    }
}

// ---------- The chat ----------

@Composable
private fun Panel(vm: GeorgeViewModel, photoOn: Boolean, onMessage: (String) -> Unit) {
    val context = LocalContext.current
    val reduced = rememberReducedMotion()
    val canSpeak by vm.sound.canSpeak.collectAsState()
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    var deleting by remember { mutableStateOf<ChatSummary?>(null) }
    BackHandler { if (!vm.measuring) vm.close() }
    LaunchedEffect(vm.turns.size, vm.turns.lastOrNull()?.text?.length, vm.talking, vm.view) { scroll.scrollTo(scroll.maxValue) }
    val chips = vm.chips()
    val space = chips.any { it.id == "space-fit" }

    Column(Modifier.fillMaxSize().background(HswColor.paper2).statusBarsPadding().navigationBarsPadding().imePadding().semantics { contentDescription = "George, your assistant" }) {
        // Header
        Row(Modifier.fillMaxWidth().padding(start = HswSize.spaceMd, end = HswSize.spaceXs, top = HswSize.space2xs, bottom = HswSize.space2xs), verticalAlignment = Alignment.CenterVertically) {
            GeorgeStar(Modifier.size(20.dp))
            Text("George", Modifier.weight(1f).padding(start = HswSize.spaceXs), style = MaterialTheme.typography.titleLarge)
            if (canSpeak) {
                Box(Modifier.size(HswSize.hit).clip(MaterialTheme.shapes.small).clickable(role = Role.Switch) { vm.toggleAloud() }
                    .semantics { contentDescription = "Read answers aloud"; stateDescription = if (vm.aloud) "On" else "Off" }, contentAlignment = Alignment.Center) {
                    Icon(if (vm.aloud) GeorgeIcons.aloudOn else GeorgeIcons.aloudOff, null, Modifier.size(20.dp), tint = if (vm.aloud) HswColor.link else HswColor.ink2)
                }
            }
            Quiet("History", { vm.toggleHistory() }, pressed = vm.view == "history")
            if (vm.turns.isNotEmpty()) Quiet("New chat", { vm.newChat() }, enabled = !vm.busy)
            HswIconButton(ICON_CLOSE, "Close George", { vm.close() })
        }
        Rule()

        if (vm.talking) TalkView(vm, reduced, Modifier.weight(1f))
        else BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val bubble = maxWidth * 0.88f
            Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                if (vm.view == "history") History(vm) { deleting = it }
                else {
                    if (vm.turns.isEmpty()) Hello(vm, chips, space)
                    vm.turns.forEach { t -> TurnView(vm, t, bubble, reduced, onMessage) { scope.launch { scroll.scrollTo(scroll.maxValue) } } }
                }
            }
        }

        val follow = vm.follow()
        if (!vm.talking && vm.view == "chat" && vm.turns.isNotEmpty() && follow.isNotEmpty() && !vm.busy && !vm.making) {
            Rule()
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs).semantics { contentDescription = "What next" },
                horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                follow.forEach { c -> GeorgePill(c.label + if (c.prefill) "…" else "", { vm.pick(c) }) }
                if (space) GeorgePill("Measure a space", { vm.measuring = true })
            }
        }
        if (vm.attached != null || vm.preparing) {
            Rule()
            Row(Modifier.fillMaxWidth().padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceXs), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                val a = vm.attached
                Box(Modifier.size(48.dp).clip(MaterialTheme.shapes.small).border(1.dp, HswColor.rule, MaterialTheme.shapes.small).background(HswColor.paper3)) {
                    if (a != null) Image(a.thumb, "The photo you attached", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                }
                Text(
                    if (vm.preparing) "Getting the photo ready" else if (photoOn) "Read here for label codes. The photo is also sent to describe the item, and is not kept." else "Read here for label codes. The photo stays on this device.",
                    Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = HswColor.muted,
                )
                if (a != null) TextButton({ vm.attached = null }) { Text("Remove", color = HswColor.link) }
            }
        }
        if (!vm.talking) MessageBox(vm)
    }

    if (vm.measuring) SpaceMeasureDialog(vm, onUse = { q -> vm.measuring = false; vm.text = q }, onClose = { vm.measuring = false })
    deleting?.let { c ->
        ConfirmDialog("Delete this chat?", "“${c.title.ifEmpty { "Chat" }}” is removed for good. Nobody else could see it.", "Delete chat", onConfirm = { vm.remove(c) }, onDismiss = { deleting = null }, danger = true)
    }
}

@Composable
private fun Hello(vm: GeorgeViewModel, chips: List<au.com.hsw.orders.domain.Chip>, space: Boolean) {
    val many = vm.start?.many == true
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        Text((if (many) "Ask about sales, stock, orders and quotes: I answer for the store chosen on your screen. Name another store, or say “all stores”. You can also" else "Ask about your store’s sales, stock, orders and quotes, or") +
            " attach a photo of an item or its label. To make one, say “new quote” or “new customer order”.")
        Text("Answers only from what you can see in this app.", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
        if (chips.isEmpty()) Text("There are no quick questions for your account yet. Type your own below.")
        else Column(Modifier.padding(top = HswSize.spaceXs).semantics { contentDescription = "Suggested questions" }) {
            Rule()
            chips.forEach { c -> TryRow(c.label + if (c.prefill) "…" else "", AGENT_LABEL[c.agent] ?: "") { vm.pick(c) } }
            if (space) TryRow("Measure a space from a photo", "Space") { vm.measuring = true }
        }
    }
}

@Composable
private fun TryRow(label: String, agent: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.Button, onClick = onClick).padding(horizontal = HswSize.space3xs), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
        Text(agent, style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
    }
    Rule()
}

@Composable
private fun History(vm: GeorgeViewModel, onDelete: (ChatSummary) -> Unit) {
    GeorgeMemory(vm.memory, vm)
    Muted("Your earlier chats. Only you can see them, and they are removed after 90 days.")
    val chats = vm.chats
    when {
        chats == null -> Muted("Loading your chats…")
        chats.isEmpty() -> Text("No earlier chats yet.")
        else -> chats.forEach { c ->
            Rule()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).heightIn(min = HswSize.hit).clickable(role = Role.Button) { vm.reopen(c) }.padding(vertical = HswSize.spaceXs)) {
                    Text(c.title.ifEmpty { "Chat" }, style = MaterialTheme.typography.bodyLarge)
                    Text(mediumWhen(c.updatedAt), style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                }
                Quiet("Delete", { onDelete(c) }, description = "Delete the chat ${c.title.ifEmpty { "Chat" }}")
            }
        }
    }
}

@Composable
private fun TurnView(vm: GeorgeViewModel, t: Turn, bubble: androidx.compose.ui.unit.Dp, reduced: Boolean, onMessage: (String) -> Unit, onGrow: () -> Unit) {
    val context = LocalContext.current
    val me = t.who == Who.Me
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (me) Alignment.End else Alignment.Start) {
        Column(Modifier.widthIn(max = bubble), horizontalAlignment = if (me) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            val shape = RoundedCornerShape(HswSize.radiusEntry)
            val (bg, fg) = when { t.failed -> HswColor.errorSoft to HswColor.error; me -> HswColor.accent to HswColor.accentInk; else -> HswColor.paper3 to HswColor.ink }
            val bubbleMod = Modifier.clip(shape).background(bg).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm)
            when {
                !me && t.text.isEmpty() && vm.busy -> Waiting(t.status, reduced)
                !me && t.text.isNotEmpty() && !t.restored && !t.revealed -> Box(bubbleMod) { Reveal(t.text, final = !vm.busy, reduced = reduced, onGrow = onGrow, onDone = { vm.markRevealed(t.id) }) }
                t.text.isNotEmpty() || me -> Box(bubbleMod) { if (me) Text(t.text, color = fg) else Text(georgeWords(t.text), color = fg) }
            }
            t.photo?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
            t.chart?.let { GeorgeChart(it) }
            t.report?.takeIf { it.rows.isNotEmpty() }?.let { r ->
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), modifier = Modifier.semantics { contentDescription = "More on this report" }) {
                    r.follow.forEach { (label, question) -> GeorgePill(label, { vm.send(question) }, enabled = !vm.busy) }
                    GeorgePill("Download CSV", {
                        // the report as a spreadsheet file, made on the phone from the rows already on screen
                        if (!shareFile(context, "sales-report-${LocalDate.now()}.csv", "text/csv", ("﻿" + reportCsv(r.rows, r.comparable)).toByteArray())) onMessage("Could not make the file. Try again.")
                    })
                }
            }
            t.draft?.let { GeorgeDraftCard(it.meta, it.lines, vm, onMessage) }
            t.reminder?.let { GeorgeReminderCard(it, vm, onMessage) }
            t.card?.let { GeorgeQuoteCard(it, t.id == vm.lastCard(), vm, onMessage) }
            t.options?.let { opts ->
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs), modifier = Modifier.semantics { contentDescription = "Choose one" }) {
                    opts.forEach { o -> GeorgePill(o.label, { vm.stepFlow(o.value, o.label) }, wrap = true) }
                }
            }
            val last = t.id == vm.lastGeorge()
            if (!me && t.text.isNotEmpty() && !t.failed && (t.at != null || t.note != null || (t.conf != null && t.conf.level != "high") || (t.sources != null && t.agent == "ops") || (t.trace != null && last && !vm.busy))) {
                FlowRow(verticalArrangement = Arrangement.Center, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                    t.at?.let { at -> val z = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()); Text("George · ${clock(z.hour, z.minute)}", Modifier.align(Alignment.CenterVertically), style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
                    t.note?.let { Text(it, Modifier.heightIn(min = HswSize.hit).align(Alignment.CenterVertically).padding(vertical = HswSize.spaceSm), style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
                    t.conf?.takeIf { it.level != "high" }?.let { c -> Details(UNSURE[c.level] ?: c.level) { Muted(c.reasons.joinToString(" ")) } }
                    t.sources?.takeIf { t.agent == "ops" }?.let { src ->
                        Details("Sources") { Column { src.forEach { s -> Muted("${s.n}. ${s.label}"); s.detail.forEach { Muted(it, Modifier.padding(start = HswSize.spaceLg)) } } } }
                    }
                    if (t.trace != null && last && !vm.busy) Row {
                        if (t.rated) Text("Thanks", Modifier.align(Alignment.CenterVertically), style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                        else { Quiet("Helpful", { vm.rate(t, 1) }); Quiet("Not helpful", { vm.rate(t, -1) }) }
                    }
                }
            }
            if (t.failed && !t.noRetry) HswButton("Try again", { vm.retry() }, primary = false)
        }
    }
}

/** George at work: the star rocking, with what he is doing in plain words. */
@Composable
private fun Waiting(status: String?, reduced: Boolean) {
    val spin = rememberInfiniteTransition(label = "working")
    val angle by spin.animateFloat(-12f, 24f, infiniteRepeatable(tween(HswDuration.durLong * 3), RepeatMode.Reverse), label = "rock")
    Row(Modifier.heightIn(min = HswSize.hit).semantics { contentDescription = "George is working"; liveRegion = LiveRegionMode.Polite }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
        GeorgeStar(Modifier.size(24.dp).rotate(if (reduced) 22.5f else angle))
        status?.let { Text(it, color = HswColor.muted) }
    }
}

// ---------- The message box ----------

@Composable
private fun MessageBox(vm: GeorgeViewModel) {
    val start = vm.start ?: return
    var focused by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }
    val withCamera = rememberWithCamera {} // refused: nothing is taken
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> cameraUri?.let { if (ok) vm.attach(it) } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let(vm::attach) }
    val micAsk = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) pending?.invoke() else vm.micRefused(); pending = null }
    fun withMic(action: () -> Unit) { if (vm.sound.mayRecord()) action() else { pending = action; micAsk.launch(Manifest.permission.RECORD_AUDIO) } }
    // Not offered while a quote is being made: a customer's details are typed, never spoken to a model.
    val voiceOn = start.voice && vm.sound.canRecord() && !vm.making
    val canSend = !vm.busy && !vm.preparing && (vm.text.isNotBlank() || vm.attached != null)

    Column(
        Modifier.fillMaxWidth().padding(start = HswSize.spaceMd, end = HswSize.spaceMd, top = HswSize.spaceSm, bottom = HswSize.spaceMd)
            .border(if (focused) 2.dp else 1.dp, if (focused) HswColor.accentEdge else HswColor.field, RoundedCornerShape(HswSize.radiusEntry))
            .padding(horizontal = HswSize.spaceSm, vertical = HswSize.space2xs),
        verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
    ) {
        BasicTextField(
            vm.text, { vm.text = it.take(500) }, enabled = !vm.busy, singleLine = true,
            textStyle = MaterialTheme.typography.bodyLarge.copy(color = HswColor.ink),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { if (canSend) vm.send(vm.text) }),
            cursorBrush = SolidColor(HswColor.focus),
            modifier = Modifier.fillMaxWidth().heightIn(min = HswSize.hit).onFocusChanged { focused = it.isFocused }.semantics { contentDescription = "Your question" },
            decorationBox = { inner -> Box(Modifier.heightIn(min = HswSize.hit), contentAlignment = Alignment.CenterStart) { if (vm.text.isEmpty()) Text("Message George", color = HswColor.muted); inner() } },
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box {
                IconBox(GeorgeIcons.attach, "Attach a photo", enabled = !vm.busy && !vm.preparing) { choosing = true }
                DropdownMenu(choosing, { choosing = false }, containerColor = HswColor.paper2) {
                    DropdownMenuItem(text = { Text("Take a photo") }, onClick = { choosing = false; withCamera { vm.cameraFile().also { cameraUri = it; camera.launch(it) } } })
                    DropdownMenuItem(text = { Text("Choose a photo") }, onClick = { choosing = false; pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) })
                }
            }
            Spacer(Modifier.weight(1f))
            if (voiceOn) {
                val recording = vm.voice == VoiceState.Recording
                IconBox(GeorgeIcons.mic, if (recording) "Stop recording" else "Ask by voice", enabled = !vm.busy && vm.voice != VoiceState.Starting && vm.voice != VoiceState.Hearing, on = recording) { withMic { vm.mic() } }
                IconBox(GeorgeIcons.talk, "Talk with George", enabled = !vm.busy && !vm.preparing && vm.voice == VoiceState.Idle) { withMic { vm.startTalk() } }
            }
            Box(
                Modifier.size(HswSize.hit).clip(RoundedCornerShape(HswSize.radiusCard)).background(if (canSend) HswColor.accent else HswColor.paper2)
                    .clickable(enabled = canSend, role = Role.Button) { vm.send(vm.text) }.semantics { contentDescription = "Send" },
                contentAlignment = Alignment.Center,
            ) { Icon(GeorgeIcons.send, null, Modifier.size(20.dp), tint = if (canSend) HswColor.accentInk else HswColor.muted) }
        }
        if (vm.voice != VoiceState.Idle) Text(
            when (vm.voice) { VoiceState.Recording -> "Listening. Tap the microphone to stop."; VoiceState.Hearing -> "Writing it down…"; else -> "Starting the microphone…" },
            Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = HswColor.muted, style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun IconBox(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean, on: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier.size(HswSize.hit).clip(RoundedCornerShape(HswSize.radiusCard))
            .then(if (on) Modifier.background(HswColor.errorSoft).border(2.dp, HswColor.error, RoundedCornerShape(HswSize.radiusCard)) else Modifier)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, Modifier.size(22.dp), tint = when { on -> HswColor.error; enabled -> HswColor.ink2; else -> HswColor.muted }) }
}

// ---------- Talk mode ----------

@Composable
private fun TalkView(vm: GeorgeViewModel, reduced: Boolean, modifier: Modifier) {
    val stage = vm.talkStage
    val motion = rememberInfiniteTransition(label = "talk")
    // The animated values are read inside graphicsLayer (when drawing), never here: read here, the whole screen would be rebuilt every frame and the
    // microphone level 20 times a second, which made talk mode stutter and lag behind.
    val turn = motion.animateFloat(0f, 360f, infiniteRepeatable(tween(HswDuration.durLong * 6, easing = LinearEasing)), label = "turn")
    val beat = motion.animateFloat(0.96f, 1.18f, infiniteRepeatable(tween(HswDuration.durLong), RepeatMode.Reverse), label = "beat")
    val ripple = motion.animateFloat(0.72f, 1f, infiniteRepeatable(tween(HswDuration.durLong * 3 / 2), RepeatMode.Reverse), label = "ripple")
    val speaking = !reduced && stage == TalkStage.Speaking
    val thinking = !reduced && stage == TalkStage.Thinking
    val outer = { if (speaking) ripple.value else if (reduced) 0.86f else 0.72f + vm.level * 0.28f }
    val inner = { if (speaking) ripple.value else if (reduced) 0.86f else 0.82f + vm.level * 0.3f }
    val starScale = { if (speaking) beat.value else if (reduced) 1f else 1f + vm.level * 0.2f }
    val enabled = stage != TalkStage.Starting && stage != TalkStage.Thinking
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd, Alignment.CenterVertically),
    ) {
        Box(
            Modifier.size(176.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button) { vm.tapOrb() }.semantics { contentDescription = stage.tap },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.fillMaxSize().graphicsLayer { val s = outer(); scaleX = s; scaleY = s }.background(HswColor.accentSoft, CircleShape))
            Box(Modifier.fillMaxSize().padding(HswSize.spaceLg).graphicsLayer { val s = inner(); scaleX = s; scaleY = s }.background(lerp(HswColor.paper2, HswColor.accent, 0.28f), CircleShape))
            GeorgeStar(Modifier.size(72.dp).graphicsLayer { val s = starScale(); scaleX = s; scaleY = s; rotationZ = if (thinking) turn.value else 0f }, color = if (stage == TalkStage.Paused) HswColor.muted else HswColor.accent)
        }
        Text(stage.says, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, fontWeight = FontWeight.SemiBold)
        if (vm.problem.isNotEmpty()) Text(vm.problem)
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
            if (vm.heard.isNotEmpty()) Text("You said: ${vm.heard}", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
            if (vm.reply.isNotEmpty()) Text(vm.reply)
        }
        Row(Modifier.heightIn(min = HswSize.hit).clickable(role = Role.Checkbox) { vm.chooseBarge(!vm.barge) }, verticalAlignment = Alignment.CenterVertically) {
            Checkbox(vm.barge, null, colors = CheckboxDefaults.colors(checkedColor = HswColor.accent, checkmarkColor = HswColor.accentInk, uncheckedColor = HswColor.field))
            Text("Let me talk over George (trial)", Modifier.padding(start = HswSize.spaceXs), color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        }
        HswButton("End and show chat", { vm.stopTalk() }, primary = false)
    }
}

// ---------- What other screens tell George ----------

/** A screen says what is chosen on it (the store, and on Order the vendor), so George answers about that. Forgotten when the person leaves the screen. */
@Composable
fun ShareScreen(storeId: String, vendor: String? = null) {
    androidx.compose.runtime.DisposableEffect(storeId, vendor) {
        GeorgeBridge.setScreen(au.com.hsw.orders.data.ScreenContext(storeId.ifEmpty { null }, vendor?.ifEmpty { null }))
        onDispose { GeorgeBridge.setScreen(au.com.hsw.orders.data.ScreenContext()) }
    }
}

/** A bar fixed to the bottom of a screen: George's star moves up above it while it shows (the web's --actionbar). */
@Composable
fun RaiseGeorge(on: Boolean = true) {
    androidx.compose.runtime.DisposableEffect(on) {
        if (on) GeorgeBridge.raise(true)
        onDispose { if (on) GeorgeBridge.raise(false) }
    }
}
