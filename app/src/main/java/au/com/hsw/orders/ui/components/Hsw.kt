package au.com.hsw.orders.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import au.com.hsw.orders.R
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.pressFeedback

@Composable
fun HswLogo(width: Dp, modifier: Modifier = Modifier) {
    // The wordmark is 861 x 230.
    Image(painterResource(R.drawable.hsw_logo), contentDescription = "Howards Storage World", modifier = modifier.width(width).aspectRatio(861f / 230f))
}

/** Primary: the brand teal with ink on it. Secondary: paper with a hairline ink edge. Both are at least 44dp tall. */
@Composable
fun HswButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, primary: Boolean = true, enabled: Boolean = true, danger: Boolean = false) {
    val source = remember { MutableInteractionSource() }
    val shape = MaterialTheme.shapes.small
    val m = modifier.heightIn(min = HswSize.hit).pressFeedback(source)
    if (primary) {
        Button(
            onClick = onClick, enabled = enabled, modifier = m, shape = shape, interactionSource = source,
            colors = ButtonDefaults.buttonColors(
                containerColor = if (danger) HswColor.error else HswColor.accent,
                contentColor = if (danger) HswColor.paper2 else HswColor.accentInk,
                disabledContainerColor = HswColor.paper3, disabledContentColor = HswColor.muted,
            ),
            border = BorderStroke(1.dp, if (enabled) HswColor.ink else HswColor.rule),
        ) { Text(text, style = MaterialTheme.typography.labelLarge) }
    } else {
        OutlinedButton(
            onClick = onClick, enabled = enabled, modifier = m, shape = shape, interactionSource = source,
            colors = ButtonDefaults.outlinedButtonColors(containerColor = HswColor.paper2, contentColor = HswColor.ink, disabledContentColor = HswColor.muted),
            border = BorderStroke(1.dp, if (enabled) HswColor.ink else HswColor.rule),
        ) { Text(text, style = MaterialTheme.typography.labelLarge) }
    }
}

/** A labelled text field: the label above, a hairline box below. */
@Composable
fun HswField(
    label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text, password: Boolean = false, placeholder: String? = null,
    imeAction: ImeAction = ImeAction.Next, onDone: (() -> Unit)? = null,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = HswColor.ink)
        OutlinedTextField(
            value = value, onValueChange = onChange, singleLine = true,
            modifier = Modifier.fillMaxWidth().heightIn(min = HswSize.hit),
            shape = MaterialTheme.shapes.medium,
            placeholder = placeholder?.let { { Text(it, color = HswColor.muted) } },
            visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = imeAction),
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = HswColor.focus, unfocusedBorderColor = HswColor.field,
                focusedContainerColor = HswColor.paper2, unfocusedContainerColor = HswColor.paper2,
                cursorColor = HswColor.focus,
            ),
        )
    }
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
