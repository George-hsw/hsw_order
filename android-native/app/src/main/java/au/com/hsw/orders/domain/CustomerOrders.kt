package au.com.hsw.orders.domain

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// Customer orders: what a customer is waiting for, so the store remembers to order it (the web app's src/lib/customerOrders.ts).

enum class Fulfilment(val key: String, val label: String) { ToOrder("to_order", "To order"), Ordered("ordered", "Ordered"), Arrived("arrived", "Arrived"), Collected("collected", "Collected") }

/** The step after each one, and the button that takes it. */
val NEXT_STEP: Map<Fulfilment, Pair<Fulfilment, String>> = mapOf(
    Fulfilment.ToOrder to (Fulfilment.Ordered to "Mark ordered"),
    Fulfilment.Ordered to (Fulfilment.Arrived to "Mark arrived"),
    Fulfilment.Arrived to (Fulfilment.Collected to "Mark collected"),
)

/** An invoice has no fulfilment until it is marked ordered; undoing that clears it. A customer order goes back to to_order. */
fun undoOrdered(docType: String): Fulfilment? = if (docType == DocType.ORDER) Fulfilment.ToOrder else null

data class NeedLine(val code: String, val qty: Int, val description: String, val vendor: String?)

/** One customer order still to be ordered from the vendor. */
data class CustomerOrderNeed(val id: String, val storeId: String, val docNumber: String, val customerName: String, val createdAt: String, val lines: List<NeedLine>)

/** The item lines of a saved customer order: item code and quantity. A blank quantity counts as 1; lines without an item code are left out. */
fun codeLines(payload: JsonElement?): List<Pair<String, Int>> {
    val lines = (payload as? JsonObject)?.get("lines") as? JsonArray ?: return emptyList()
    val out = LinkedHashMap<String, Int>()
    for (l in lines) {
        val o = l as? JsonObject ?: continue
        val c = o["code"] as? JsonPrimitive
        val code = if (c != null && c.isString) c.content.trim() else ""
        if (code.isEmpty()) continue
        val q = o["qty"]
        val text = if (q == null || q is JsonNull) "" else (q as? JsonPrimitive)?.content?.trim() ?: ""
        val n = if (text.isEmpty()) 0.0 else text.toDoubleOrNull() ?: Double.NaN
        val qty = if (n.isFinite() && n > 0) Math.round(n).toInt() else 1
        out[code] = (out[code] ?: 0) + qty
    }
    return out.map { (k, v) -> k to v }
}

data class Waiting(val id: String, val docNumber: String, val customerName: String, val qty: Int)

/** For one store: every item a customer is waiting on, with who and how many. */
fun needsByItem(needs: List<CustomerOrderNeed>, storeId: String): Map<String, List<Waiting>> {
    val m = LinkedHashMap<String, MutableList<Waiting>>()
    for (n in needs) {
        if (n.storeId != storeId) continue
        for (l in n.lines) m.getOrPut(l.code) { mutableListOf() }.add(Waiting(n.id, n.docNumber, n.customerName, l.qty))
    }
    return m
}

/** The suppliers a customer order's items come from, each once, in order. `vendorOf` gives an item's vendor at the order's store. */
fun suppliersOf(codes: List<String>, vendorOf: (String) -> String?): List<String> = codes.mapNotNull(vendorOf).filter { it.isNotEmpty() }.distinct().sorted()

/** The same, from a saved form. */
fun suppliersOf(payload: JsonElement?, vendorOf: (String) -> String?): List<String> = suppliersOf(codeLines(payload).map { it.first }, vendorOf)

/** Whether a customer order has an item from the supplier searched for (part of the supplier number, any case). Blank finds every order. */
fun fromSupplier(suppliers: List<String>?, search: String): Boolean {
    val t = search.trim().uppercase()
    return t.isEmpty() || (suppliers ?: emptyList()).any { it.uppercase().contains(t) }
}
