package au.com.hsw.orders.domain

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Price update labels: the list operations sends to stores. Each store finds its items in Labels under Price updates.
// The web app's src/lib/labelPush.ts, line for line. Keep them in step.

/** One item on the list. Operations only names the items: each store decides how many labels to print. */
data class PushLine(val code: String)

/** What is sent for an item: the price that prints. */
data class PushItem(val code: String, val description: String, val price: Double, val barcode: String? = null)

/** A list sent before. */
@Serializable
data class LabelPush(
    val id: String,
    val name: String = "",
    @SerialName("sent_by") val sentBy: String = "",
    @SerialName("sent_at") val sentAt: String = "",
    @SerialName("item_count") val itemCount: Int = 0,
    @SerialName("asked_count") val askedCount: Int = 0,
    @SerialName("store_count") val storeCount: Int = 0,
    @SerialName("label_count") val labelCount: Int = 0,
)

/** A store that got labels, and how many items. A store with none of the items in stock gets nothing and is not here. */
data class PushResult(val storeId: String, val items: Int)

const val MAX_PUSH_ITEMS = 2000

/** The list with an item added; an item already on it stays once. */
fun addPushLine(lines: List<PushLine>, add: PushLine): List<PushLine> = if (lines.any { it.code == add.code }) lines else lines + PushLine(add.code)

private val PUSH_TOTALS = Regex("^(grand\\s+|sub\\s*)?totals?\\b", RegexOption.IGNORE_CASE)

/**
 * The items in a sheet's rows: needs a column of item numbers (headed Item No, Code, SKU…). Any other column is ignored. A repeated item
 * is kept once. Null when no item number column is found.
 */
fun pushLinesFromRows(rows: List<SheetRow?>): List<PushLine>? {
    var head = -1
    var cCode = -1
    var i = 0
    while (i < minOf(rows.size, 30) && cCode < 0) {
        val r = rows[i]
        if (r != null) { cCode = colOfAny(r, CODE_ALIASES); if (cCode >= 0) head = i }
        i++
    }
    if (cCode < 0) return null
    val out = LinkedHashMap<String, PushLine>()
    for (r in rows.drop(head + 1)) {
        val code = if (r != null) cellText(r.getOrNull(cCode)) else ""
        if (code.isEmpty() || PUSH_TOTALS.containsMatchIn(code) || out.containsKey(code)) continue
        out[code] = PushLine(code)
    }
    return out.values.toList()
}
