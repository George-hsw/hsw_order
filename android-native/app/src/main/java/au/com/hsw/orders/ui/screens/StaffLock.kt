package au.com.hsw.orders.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.snap
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.StaffSession
import au.com.hsw.orders.data.StoreRow
import au.com.hsw.orders.data.UnlockOutcome
import au.com.hsw.orders.domain.PASSCODE_LENGTH
import au.com.hsw.orders.domain.STAFF_CODE_LENGTH
import au.com.hsw.orders.domain.unlockMessage
import au.com.hsw.orders.ui.components.HswLogo
import au.com.hsw.orders.ui.components.ICON_BACK
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.focusRing
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswNative
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.pressFeedback
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.ZoneId
import javax.inject.Inject

// The keypad on a store device: a staff member unlocks the store's login with their 4-digit staff ID, then their 6-digit passcode. No system
// keyboard: a large numeric keypad, dots for the digits entered, a tap of haptics per key, and a small shake when the passcode is refused.

enum class KeypadStep { Id, Passcode }

/** What the keypad shows. [wrong] counts refusals, so each one shakes the dots once. */
data class KeypadState(
    val step: KeypadStep = KeypadStep.Id, val id: String = "", val passcode: String = "", val message: String? = null, val busy: Boolean = false,
    val wrong: Int = 0,
) {
    val entered get() = if (step == KeypadStep.Id) id else passcode
    val length get() = if (step == KeypadStep.Id) STAFF_CODE_LENGTH else PASSCODE_LENGTH
}

/** A digit pressed: the ID moves on to the passcode at 4 digits (any 4: whether an ID exists is never told); the 6th passcode digit is ready to send. */
fun KeypadState.press(d: Char): KeypadState {
    if (busy || !d.isDigit()) return this
    return when (step) {
        KeypadStep.Id -> (id + d).let { if (it.length >= STAFF_CODE_LENGTH) copy(id = it.take(STAFF_CODE_LENGTH), step = KeypadStep.Passcode, message = null) else copy(id = it, message = null) }
        KeypadStep.Passcode -> if (passcode.length >= PASSCODE_LENGTH) this else copy(passcode = passcode + d, message = null)
    }
}

/** Delete: the last digit; on an empty passcode, back to the ID. */
fun KeypadState.delete(): KeypadState = when {
    busy -> this
    step == KeypadStep.Passcode && passcode.isEmpty() -> copy(step = KeypadStep.Id, id = id.dropLast(1))
    step == KeypadStep.Passcode -> copy(passcode = passcode.dropLast(1))
    else -> copy(id = id.dropLast(1))
}

/** Back to the ID step, clearing both. */
fun KeypadState.restart(message: String? = null): KeypadState = KeypadState(message = message, wrong = wrong)

@HiltViewModel
class StaffLockViewModel @Inject constructor(private val staff: StaffSession) : ViewModel() {
    private val _state = MutableStateFlow(KeypadState())
    val state = _state.asStateFlow()
    private var shownFor: String? = null

    /** The message the lock arrived with (5 minutes without use, the session ended), shown once until a key is pressed. */
    fun arrived(message: String?) {
        if (message == shownFor) return
        shownFor = message
        _state.value = KeypadState(message = message)
    }

    fun press(d: Char, storeId: String, needsTwoStep: () -> Unit) {
        val next = _state.value.press(d)
        _state.value = next
        if (next.step == KeypadStep.Passcode && next.passcode.length == PASSCODE_LENGTH) submit(next, storeId, needsTwoStep)
    }

    fun delete() = _state.update { it.delete() }
    fun restart() = _state.update { it.restart() }

    private fun submit(s: KeypadState, storeId: String, needsTwoStep: () -> Unit) {
        _state.value = s.copy(busy = true)
        viewModelScope.launch {
            when (val out = staff.unlock(storeId, s.id, s.passcode)) {
                UnlockOutcome.Ok -> _state.value = KeypadState()
                is UnlockOutcome.Refused -> {
                    val m = unlockMessage(out.result, ZoneId.systemDefault())
                    // A wrong passcode keeps the ID, so only the passcode is typed again; anything else starts from the ID.
                    _state.value = if (out.result == au.com.hsw.orders.domain.UnlockResult.Invalid) s.copy(passcode = "", busy = false, message = m, wrong = s.wrong + 1)
                    else s.restart(m).copy(wrong = s.wrong + 1)
                }
                UnlockOutcome.NeedsTwoStep -> { _state.value = KeypadState(); needsTwoStep() }
                is UnlockOutcome.Failed -> _state.value = s.copy(passcode = "", busy = false, message = out.message)
            }
        }
    }
}

/** The keypad over the whole screen, for the store login's store (or a choice of its stores). */
@Composable
fun StaffLockScreen(access: Access, arrivedWith: String?, needsTwoStep: () -> Unit, onSignOut: () -> Unit, vm: StaffLockViewModel = hiltViewModel()) {
    val s by vm.state.collectAsState()
    var storeId by remember { mutableStateOf(access.stores.firstOrNull()?.id.orEmpty()) }
    var asking by remember { mutableStateOf(false) }
    LaunchedEffect(arrivedWith) { vm.arrived(arrivedWith) }
    StaffLockBody(
        access.stores, storeId, { storeId = it; vm.restart() }, s,
        onDigit = { d -> vm.press(d, storeId, needsTwoStep) }, onDelete = vm::delete, onBackToId = vm::restart, onSignOut = { asking = true },
    )
    if (asking) ConfirmDialog(
        "Sign this device out?", "The store login will need its email, password and two-step code to sign in again.", "Sign out",
        onConfirm = onSignOut, onDismiss = { asking = false },
    )
}

/** The keypad for a state. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun StaffLockBody(
    stores: List<StoreRow>, storeId: String, onStore: (String) -> Unit, s: KeypadState, onDigit: (Char) -> Unit, onDelete: () -> Unit,
    onBackToId: () -> Unit, onSignOut: () -> Unit,
) {
    val haptics = LocalHapticFeedback.current
    val reduced = rememberReducedMotion()
    // The shake: a few px left and right on the dots, transform only, 320 ms; under Reduce Motion the message alone says it.
    val shake = remember { Animatable(0f) }
    LaunchedEffect(s.wrong) {
        if (s.wrong == 0) return@LaunchedEffect
        haptics.performHapticFeedback(HapticFeedbackType.Reject)
        if (reduced) return@LaunchedEffect
        shake.animateTo(0f, keyframes { durationMillis = 320; -12f at 40; 12f at 100; -8f at 160; 8f at 220; -3f at 280 })
    }
    val store = stores.firstOrNull { it.id == storeId }
    // The store and the dots at the top, the keys at the bottom within thumb reach; on a short screen it all scrolls.
    BoxWithConstraints(Modifier.fillMaxSize().background(HswColor.paper).safeDrawingPadding()) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(horizontal = HswSize.spaceLg),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.widthIn(max = 400.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Spacer(Modifier.height(HswSize.spaceLg))
                HswLogo(width = 120.dp)
                Spacer(Modifier.height(HswSize.spaceLg))
                Text(store?.name.orEmpty(), Modifier.semantics { heading() }, style = MaterialTheme.typography.displaySmall, textAlign = TextAlign.Center)
                if (stores.size > 1) Picker("Store", stores.map { it.id to it.name }, storeId, onStore, Modifier.fillMaxWidth().padding(top = HswSize.spaceXs))
                Spacer(Modifier.height(HswSize.spaceXs))
                Box(Modifier.heightIn(min = HswNative.touch), contentAlignment = Alignment.Center) {
                    if (s.step == KeypadStep.Id) Text("Enter your staff ID", style = MaterialTheme.typography.bodyLarge, color = HswColor.ink2)
                    else Row(verticalAlignment = Alignment.CenterVertically) {
                        // Back to the ID is a quiet link: "Staff ID 1001", tap to change it.
                        Row(
                            Modifier.heightIn(min = HswNative.touch).clip(MaterialTheme.shapes.small).clickable(enabled = !s.busy, role = Role.Button, onClickLabel = "Change the staff ID", onClick = onBackToId)
                                .padding(horizontal = HswSize.spaceXs),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs),
                        ) {
                            LineIcon(ICON_BACK, HswColor.link, size = 18.dp)
                            Text("Staff ID ${s.id}", style = MaterialTheme.typography.labelLarge.tabular(), color = HswColor.link)
                        }
                        Text("  Enter your passcode", style = MaterialTheme.typography.bodyLarge, color = HswColor.ink2)
                    }
                }
                Spacer(Modifier.height(HswSize.spaceSm))
                Dots(s.entered.length, s.length, Modifier.graphicsLayer { translationX = shake.value.dp.toPx() })
                // One line kept for the message, so the keypad never jumps when one appears.
                Box(Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(vertical = HswSize.spaceSm), contentAlignment = Alignment.TopCenter) {
                    val text = if (s.busy) "Checking…" else s.message
                    text?.let {
                        Text(
                            it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center,
                            color = if (s.busy) HswColor.muted else HswColor.error,
                        )
                    }
                }
            }
            Column(Modifier.widthIn(max = 400.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Keypad(
                    enabled = !s.busy && storeId.isNotEmpty(),
                    onDigit = { d -> haptics.performHapticFeedback(HapticFeedbackType.KeyboardTap); onDigit(d) },
                    onDelete = { haptics.performHapticFeedback(HapticFeedbackType.KeyboardTap); onDelete() },
                    canDelete = s.entered.isNotEmpty() || s.step == KeypadStep.Passcode,
                )
                Spacer(Modifier.height(HswSize.spaceMd))
                Text(
                    "Sign out of this device",
                    Modifier.heightIn(min = HswNative.touch).clip(MaterialTheme.shapes.small).clickable(role = Role.Button, onClick = onSignOut)
                        .padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceSm),
                    style = MaterialTheme.typography.labelLarge, color = HswColor.link,
                )
                Spacer(Modifier.height(HswSize.spaceSm))
            }
        }
    }
}

/** One dot per digit: filled ink once entered, a hairline ring until then. The fill grows in (a transform), or snaps under Reduce Motion. */
@Composable
private fun Dots(filled: Int, of: Int, modifier: Modifier = Modifier) {
    val reduced = rememberReducedMotion()
    Row(
        modifier.clearAndSetSemantics { contentDescription = "$filled of $of digits entered" },
        horizontalArrangement = Arrangement.spacedBy(HswSize.spaceMd), verticalAlignment = Alignment.CenterVertically,
    ) {
        repeat(of) { i ->
            val on = i < filled
            val scale by animateFloatAsState(if (on) 1f else 0f, if (reduced) snap() else au.com.hsw.orders.ui.theme.Motion.pop(), label = "dot")
            Box(Modifier.size(16.dp).border(1.5.dp, if (on) HswColor.ink else HswColor.field, CircleShape), contentAlignment = Alignment.Center) {
                Box(Modifier.size(16.dp).graphicsLayer { scaleX = scale; scaleY = scale }.background(HswColor.ink, CircleShape))
            }
        }
    }
}

private const val ICON_DELETE = "M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z M12 9l6 6 M18 9l-6 6"

/** 1 to 9, then 0 in the middle and delete on the right: big keys on the paper, the card radius and a hairline edge, pressed down a touch. */
@Composable
private fun Keypad(enabled: Boolean, onDigit: (Char) -> Unit, onDelete: () -> Unit, canDelete: Boolean) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        listOf("123", "456", "789", " 0<").forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                row.forEach { k ->
                    when (k) {
                        ' ' -> Spacer(Modifier.weight(1f))
                        '<' -> Key(Modifier.weight(1f), enabled && canDelete, onDelete, quiet = true) { LineIcon(ICON_DELETE, if (enabled && canDelete) HswColor.ink2 else HswColor.rule, description = "Delete") }
                        else -> Key(Modifier.weight(1f), enabled, { onDigit(k) }) {
                            Text(k.toString(), style = MaterialTheme.typography.headlineMedium.tabular(), color = if (enabled) HswColor.ink else HswColor.muted)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Key(modifier: Modifier, enabled: Boolean, onClick: () -> Unit, quiet: Boolean = false, face: @Composable () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.medium
    Box(
        modifier.height(64.dp).focusRing(source, shape).pressFeedback(source, pressedScale = 0.94f).clip(shape)
            .background(if (quiet) HswColor.paper else HswColor.paper2)
            .then(if (quiet) Modifier else Modifier.border(1.dp, HswColor.rule, shape))
            .clickable(enabled = enabled, interactionSource = source, indication = ripple(color = HswColor.ink), role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { face() }
}
