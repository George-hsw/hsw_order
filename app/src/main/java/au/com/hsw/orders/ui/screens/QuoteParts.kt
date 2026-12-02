package au.com.hsw.orders.ui.screens

import android.app.DatePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.domain.AddressSuggestion
import au.com.hsw.orders.domain.dateAU
import au.com.hsw.orders.domain.parseDate
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.delay
import java.time.LocalDate

// Small pieces of the Customer order screens: a section with a heading (the web .block), a labelled box with its small hint (label
// with small), a date box, a box of several lines and the address box with suggestions. Only the design tokens are used.

/** A section of the form with its heading and a muted note beside it (the web section.block > h2 small). */
@Composable
fun Block(title: String, note: String? = null, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
        }
        content()
    }
}

/** The label above a box, with its small muted hint ("required", "automatic"). */
@Composable
private fun LabelLine(label: String, hint: String?) {
    Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalAlignment = Alignment.Bottom) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = HswColor.ink)
        hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
    }
}

private val fieldColors @Composable get() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = HswColor.focus, unfocusedBorderColor = HswColor.field,
    focusedContainerColor = HswColor.paper2, unfocusedContainerColor = HswColor.paper2,
    disabledContainerColor = HswColor.paper3, disabledBorderColor = HswColor.rule, disabledTextColor = HswColor.muted,
    cursorColor = HswColor.focus,
)

/** A labelled box, one line or several, that can be read-only or switched off (the web's fieldset disabled while locked). */
@Composable
fun QField(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, hint: String? = null,
    keyboard: KeyboardType = KeyboardType.Text, enabled: Boolean = true, readOnly: Boolean = false, lines: Int = 1, placeholder: String? = null,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        LabelLine(label, hint)
        OutlinedTextField(
            value = value, onValueChange = onChange, singleLine = lines == 1, minLines = lines, enabled = enabled, readOnly = readOnly,
            modifier = Modifier.fillMaxWidth().heightIn(min = HswSize.hit), shape = MaterialTheme.shapes.medium,
            placeholder = placeholder?.let { { Text(it, color = HswColor.muted) } },
            keyboardOptions = KeyboardOptions(keyboardType = keyboard), colors = fieldColors,
        )
    }
}

/** A date box: shows the date as the store reads it and opens the phone's calendar. Stores yyyy-mm-dd, as the web's date input. */
@Composable
fun DateField(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val context = LocalContext.current
    val d = parseDate(value)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        LabelLine(label, null)
        Row(
            Modifier.fillMaxWidth().heightIn(min = HswSize.hit).background(if (enabled) HswColor.paper2 else HswColor.paper3, MaterialTheme.shapes.medium)
                .border(1.dp, if (enabled) HswColor.field else HswColor.rule, MaterialTheme.shapes.medium)
                .clickable(enabled = enabled, role = Role.Button, onClickLabel = "Choose the date") {
                    val at = d ?: LocalDate.now()
                    DatePickerDialog(context, { _, y, m, day -> onChange(LocalDate.of(y, m + 1, day).toString()) }, at.year, at.monthValue - 1, at.dayOfMonth).show()
                }
                .semantics { contentDescription = "$label, ${d?.let(::dateAU) ?: "not set"}" }
                .padding(horizontal = HswSize.spaceSm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(d?.let(::dateAU) ?: "", Modifier.weight(1f), color = if (enabled) HswColor.ink else HswColor.muted)
            Text("▾", color = HswColor.muted)
        }
    }
}

/**
 * The address box (the web AddressInput): suggests Australian addresses as you type, from Photon, 300 ms after typing stops. Only what is
 * typed is searched, never a value filled in for you. Typing by hand always still works.
 */
@Composable
fun AddressField(
    label: String, hint: String?, value: String, onChange: (String) -> Unit, onPick: (AddressSuggestion) -> Unit,
    search: suspend (String) -> List<AddressSuggestion>, enabled: Boolean = true,
) {
    var typed by remember { mutableStateOf(false) }
    var items by remember { mutableStateOf<List<AddressSuggestion>>(emptyList()) }
    LaunchedEffect(value, typed) {
        if (!typed) return@LaunchedEffect
        delay(300)
        items = search(value)
    }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        QField(label, value, { typed = true; onChange(it) }, hint = hint, enabled = enabled)
        if (typed && items.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).background(HswColor.paper2, MaterialTheme.shapes.medium)) {
            items.forEachIndexed { n, s ->
                if (n > 0) Rule()
                Text(
                    s.label,
                    Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.Button) { typed = false; items = emptyList(); onPick(s) }
                        .padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceSm),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
}

/** A label and its value on one line, the value on the right (the web dl in the ledger). */
@Composable
fun LedgerRow(label: String, value: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space3xs), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = if (strong) HswColor.ink else HswColor.muted, style = if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium)
        Text(value, style = if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium)
    }
}
