package au.com.hsw.orders.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import au.com.hsw.orders.ui.theme.ShellMotion
import au.com.hsw.orders.ui.theme.rememberReducedMotion
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.roundToLong

/**
 * A figure as the app writes it ("$1,234.50", "−$12.00", "$-3.10", "+5.2%", "12,900", "45%"), taken apart so the number can be counted from
 * one value to another and written back in exactly the same form. Anything else (a date, "n/a", "12 / 20", a barcode or item number) is not a figure and never moves.
 */
data class Figure(
    val value: Double, val decimals: Int, val currency: Boolean, val percent: Boolean, val grouped: Boolean,
    /** Where the sign goes: before the $ ("−$12.00") or after it ("$-12.00"). */
    val signFirst: Boolean,
    /** The minus the text used: the typographic − or the hyphen. */
    val minus: Char,
    /** Whether a rise is written with a + ("+5.2%"). */
    val plus: Boolean,
) {
    /** [v] written in this figure's form. A value that rounds to zero has no sign. */
    fun format(v: Double): String {
        val scale = 10.0.pow(decimals)
        val units = (abs(v) * scale).roundToLong()
        val whole = (units / scale.toLong()).toString().let { w -> if (grouped) w.reversed().chunked(3).joinToString(",").reversed() else w }
        val body = if (decimals > 0) whole + "." + (units % scale.toLong()).toString().padStart(decimals, '0') else whole
        val sign = when { units == 0L -> ""; v < 0 -> minus.toString(); plus -> "+"; else -> "" }
        val money = if (currency) (if (signFirst) "$sign$$body" else "$$sign$body") else "$sign$body"
        return money + if (percent) "%" else ""
    }

    /** Whether a count from this figure to [other] reads as one figure changing (the same kind of number, written the same way). */
    fun matches(other: Figure) = currency == other.currency && percent == other.percent && decimals == other.decimals
}

/** Plain digits this long are a code, not an amount. */
private const val CODE_DIGITS = 5

private val FIGURE = Regex("""^([+\-−]?)(\$?)([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%?)$""")

/** [text] as a [Figure], or null when it is not one. */
fun parseFigure(text: String): Figure? {
    val m = FIGURE.matchEntire(text.trim()) ?: return null
    val (s1, cur, s2, whole, frac, pct) = m.destructured
    if (s1.isNotEmpty() && s2.isNotEmpty()) return null
    if (s2.isNotEmpty() && cur.isEmpty()) return null
    // A long run of digits with no $, % or commas is a code (a barcode, an item number), and a code never counts.
    if (cur.isEmpty() && pct.isEmpty() && frac.isEmpty() && !whole.contains(',') && (whole.length >= CODE_DIGITS || (whole.length > 1 && whole.startsWith('0')))) return null
    val sign = s1.ifEmpty { s2 }
    val magnitude = (whole.replace(",", "") + if (frac.isNotEmpty()) ".$frac" else "").toDoubleOrNull() ?: return null
    return Figure(
        value = if (sign == "-" || sign == "−") -magnitude else magnitude, decimals = frac.length, currency = cur.isNotEmpty(), percent = pct.isNotEmpty(),
        grouped = whole.contains(','), signFirst = s1.isNotEmpty() || cur.isEmpty(), minus = if (sign == "-") '-' else '−', plus = sign == "+",
    )
}

/**
 * The text to show [fraction] of the way from [from] to [to], or null when the two are not the same kind of figure (then the new text simply
 * shows). The form follows [to], and grouping is kept when either side has it, so "$999.00" to "$1,200.00" passes "$1,050.00". The last step
 * is always [to] itself.
 */
fun figureBetween(from: String, to: String, fraction: Float): String? {
    val a = parseFigure(from) ?: return null
    val b = parseFigure(to) ?: return null
    if (!a.matches(b)) return null
    if (fraction >= 1f) return to
    val form = b.copy(grouped = a.grouped || b.grouped, plus = a.plus || b.plus, minus = if (b.value < 0) b.minus else a.minus, signFirst = if (b.value != 0.0) b.signFirst else a.signFirst)
    return form.format(a.value + (b.value - a.value) * fraction)
}

/**
 * A figure that counts to its new value when it changes, in tabular figures so the digits do not shuffle sideways (420 ms or less, ease-out,
 * the number only). [countUp] also counts up from zero the first time it is shown (a screen's few headline figures, never a list's rows).
 * Under Reduce Motion, or when the text is not a figure, the new text simply shows.
 */
@Composable
fun RollingFigure(
    text: String, style: TextStyle, modifier: Modifier = Modifier, color: Color = Color.Unspecified, countUp: Boolean = false,
    fontWeight: FontWeight? = null, maxLines: Int = 1, overflow: TextOverflow = TextOverflow.Clip,
) {
    val reduced = rememberReducedMotion()
    // Counted once: a row of a list scrolled away and back keeps this (lists save it), so it does not count up again.
    var counted by rememberSaveable { mutableStateOf(!countUp) }
    var from by remember { mutableStateOf(if (!counted && !reduced) parseFigure(text)?.format(0.0) ?: text else text) }
    val progress = remember { Animatable(1f) }
    var shown by remember { mutableStateOf(from) }
    LaunchedEffect(text) {
        counted = true
        val start = shown
        if (reduced || start == text || figureBetween(start, text, 0f) == null) { shown = text; from = text; return@LaunchedEffect }
        from = start
        progress.snapTo(0f)
        progress.animateTo(1f, tween(ROLL_MS, 0, ShellMotion.EaseOut)) { shown = figureBetween(from, text, value) ?: text }
        shown = text
    }
    Text(shown, modifier, color = color, style = style.tabular(), fontWeight = fontWeight, maxLines = maxLines, overflow = overflow)
}

/** How long a figure takes to count to its new value: under the app's 400 ms ceiling. */
private const val ROLL_MS = 400
