package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.QuoteLine

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import java.text.NumberFormat
import java.util.Locale

private val AUD: NumberFormat = NumberFormat.getCurrencyInstance(Locale.Builder().setLanguage("en").setRegion("AU").build())
fun money(n: Double): String = AUD.format(n)

private fun divisionLabel(d: String): String = d.replace('_', ' ').trim().lowercase().replaceFirstChar { it.uppercase() }

private fun qty(n: Double): String = if (n == n.toLong().toDouble()) n.toLong().toString() else n.toString()

/**
 * Scan a barcode or type an item number or name, and see the price, the stock at this store and how it has sold here.
 * An item can be added to the store's label print queue, which shows in Labels on every device straight away.
 */
@Composable
fun PriceCheckScreen(access: Access, onMessage: (String) -> Unit, onOrder: (OrderJump) -> Unit, onQuote: (List<QuoteLine>) -> Unit, onSales: (SalesStart) -> Unit, vm: PriceCheckViewModel = hiltViewModel()) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val stores = access.stores
    val multi = access.isAdmin || stores.size > 1
    var storeId by remember {
        val saved = prefs.getString("hsw-orders-store", null)
        mutableStateOf(stores.firstOrNull { it.id == saved }?.id ?: stores.firstOrNull()?.id ?: "")
    }
    val store = stores.firstOrNull { it.id == storeId }
    val s by vm.state.collectAsState()
    ShareScreen(storeId) // George answers about the store chosen here
    var scanMsg by remember { mutableStateOf("") }

    LaunchedEffect(storeId) { vm.setStore(storeId) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }

    fun scan() {
        scanMsg = ""
        val options = GmsBarcodeScannerOptions.Builder().enableAutoZoom().build()
        GmsBarcodeScanning.getClient(context, options).startScan()
            .addOnSuccessListener { b: Barcode -> b.rawValue?.let { v -> vm.scanned(v) { ok -> if (!ok) onMessage("$v is not an item we know") } } }
            .addOnFailureListener { onMessage("The scanner could not start. Type the item number instead.") }
    }

    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Text("Price check", style = MaterialTheme.typography.displaySmall)
        Muted("${store?.name ?: ""}. Scan a barcode, or type an item number or name.".trimStart('.', ' '))

        if (multi) StorePicker(stores.map { it.id to it.name }, storeId) { storeId = it; prefs.edit().putString("hsw-orders-store", it).apply() }

        Card {
            HswField("Item number, barcode or name", s.text, vm::onText, imeAction = ImeAction.Search, onDone = vm::find)
            Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Find", vm::find, Modifier.weight(1f), primary = false, enabled = s.lookup != Lookup.Looking)
                HswButton("Scan", ::scan, Modifier.weight(1f))
            }
            val t = s.text.trim()
            when {
                s.lookup == Lookup.Looking && s.results.isEmpty() -> Muted("Looking…")
                s.lookup == Lookup.Idle && s.picked == null && s.results.isEmpty() && t.isNotEmpty() && t.length < LIVE_MIN -> Muted("Keep typing: matches appear from $LIVE_MIN characters.")
                s.lookup == Lookup.None -> Text("No item matches “${s.asked}”. Check the number or try part of the name.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
                s.lookup == Lookup.Error -> Text("Could not look that up. Check your connection and try again.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            }
            if (s.picked == null && s.results.isNotEmpty()) {
                Muted(if (s.results.size == 30) "The first 30 matches. Type more to narrow it." else "${s.results.size} ${if (s.results.size == 1) "match" else "matches"}")
                s.results.forEach { r -> HitRow(r) { vm.pick(r) } }
            }
        }

        s.picked?.let { p -> ItemCard(p, canBack = s.results.size > 1, onBack = { vm.pick(null) }, queuing = s.queuing, onQueue = { vm.queueLabel(store?.name ?: "", multi) }, onOrder = { v -> onOrder(OrderJump(storeId, v, p.item.code)) }, onQuote = { Usage.track("price_check_quote", storeId = storeId); onQuote(listOf(QuoteLine(code = p.item.code, qty = "1"))) }, onSales = { onSales(SalesStart(storeId, p.item.code)) }) }
        Box(Modifier.heightIn(min = HswSize.spaceLg))
    }
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
    ) { content() }
}

@Composable
private fun StorePicker(options: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Text("Store", style = MaterialTheme.typography.labelMedium)
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = HswSize.hit).background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.field, MaterialTheme.shapes.medium)
                    .clickable { open = true }.padding(horizontal = HswSize.spaceSm),
                verticalAlignment = Alignment.CenterVertically,
            ) { Text(options.firstOrNull { it.first == selected }?.second ?: "", Modifier.weight(1f)); Text("▾", color = HswColor.muted) }
            DropdownMenu(open, { open = false }, containerColor = HswColor.paper2) {
                options.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { open = false; onPick(id) }) }
            }
        }
    }
}

@Composable
private fun HitRow(p: Product, onClick: () -> Unit) {
    val it: ItemRow = p.item
    Column(Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(onClick = onClick).padding(vertical = HswSize.spaceXs)) {
        Text(it.description.ifBlank { it.code }, style = MaterialTheme.typography.titleMedium)
        Text(
            buildString { append(it.code); it.price?.let { pr -> append(", ${money(pr)}") }; if (!it.promotion.isNullOrBlank()) append(", on promotion") },
            style = MaterialTheme.typography.bodySmall, color = HswColor.muted,
        )
    }
    Box(Modifier.fillMaxWidth().heightIn(max = 1.dp).background(HswColor.rule))
}

@Composable
private fun Chip(text: String, bg: androidx.compose.ui.graphics.Color, fg: androidx.compose.ui.graphics.Color) {
    Text(text, Modifier.background(bg, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceXs, vertical = HswSize.space3xs), color = fg, style = MaterialTheme.typography.labelMedium)
}

@Composable
private fun ItemCard(p: Product, canBack: Boolean, onBack: () -> Unit, queuing: Boolean, onQueue: () -> Unit, onOrder: (vendor: String) -> Unit, onQuote: () -> Unit, onSales: () -> Unit) {
    val it = p.item
    val st = p.stock
    val price = it.price
    val status = it.status.trim().uppercase()
    Card {
        Text(it.description.ifBlank { it.code }, style = MaterialTheme.typography.titleLarge)
        Muted(it.code + (if (!it.barcode.isNullOrBlank()) ", barcode ${it.barcode}" else ""))
        Text(if (price != null) money(price) else "No price", style = MaterialTheme.typography.displaySmall)
        Muted(if (price != null) "Price including GST, from NAV" else "This item has no price in NAV")
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            if (status.isNotEmpty() && status != "ACTIVE") Chip(if (status == "NEW") "New item" else status, HswColor.paper3, HswColor.ink2)
            if (it.blocked) Chip("Blocked in NAV", HswColor.warnSoft, HswColor.warn)
            if (!it.promotion.isNullOrBlank()) Chip("On promotion", HswColor.successSoft, HswColor.success)
        }
        Fact("In stock here", st?.let { qty(it.inventory) } ?: "No stock record")
        Fact("On order", st?.let { qty(it.qtyOnPo) } ?: "–")
        if (st != null && st.transferIn != 0.0) Fact("On its way (transfer)", qty(st.transferIn))
        Fact("Order in multiples of", qty(st?.moq ?: 1.0))
        Fact("Vendor", (st?.vendorNo ?: it.vendorNo ?: "–") + (if (!it.vendorItemNo.isNullOrBlank()) " (${it.vendorItemNo})" else ""))
        Fact("Category", (it.division?.takeIf { d -> d.isNotBlank() }?.let(::divisionLabel) ?: "–") + (if (!it.category.isNullOrBlank()) ", ${it.category}" else ""))
        HswButton("How it has sold here", onSales, Modifier.fillMaxWidth(), primary = false)
        HswButton("Start a quote", onQuote, Modifier.fillMaxWidth(), primary = false)
        if (price != null) HswButton(if (queuing) "Adding…" else "Add to print queue", onQueue, Modifier.fillMaxWidth(), primary = false, enabled = !queuing)
        (st?.vendorNo ?: it.vendorNo)?.takeIf { v -> v.isNotEmpty() }?.let { v -> HswButton("Order this item", { onOrder(v) }, Modifier.fillMaxWidth()) }
        if (canBack) HswButton("Back to the list", onBack, Modifier.fillMaxWidth(), primary = false)
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space2xs), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = HswColor.muted, style = MaterialTheme.typography.bodyMedium)
        Text(value, style = MaterialTheme.typography.titleMedium)
    }
}
