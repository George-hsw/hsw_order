package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.domain.QuoteLine

import android.content.Context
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
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.ActionRow
import au.com.hsw.orders.ui.components.BackLink
import au.com.hsw.orders.ui.components.ICON_CHART
import au.com.hsw.orders.ui.components.ICON_DOC
import au.com.hsw.orders.ui.components.ICON_PRINT
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ScreenLead
import au.com.hsw.orders.ui.components.ValueRow
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.data.StoreRow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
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
fun PriceCheckScreen(access: Access, onMessage: (String) -> Unit, onOrder: ((OrderJump) -> Unit)?, onQuote: (List<QuoteLine>) -> Unit, onSales: ((SalesStart) -> Unit)?, vm: PriceCheckViewModel = hiltViewModel()) {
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

    PriceCheckBody(
        stores, storeId, multi, s, onStore = { storeId = it; prefs.edit().putString("hsw-orders-store", it).apply() },
        onText = vm::onText, onFind = vm::find, onScan = ::scan, onPick = vm::pick, onQueue = { vm.queueLabel(store?.name ?: "", multi) },
        onOrder = onOrder?.let { go -> { p: Product, v: String -> go(OrderJump(storeId, v, p.item.code)) } },
        onQuote = { p -> Usage.track("price_check_quote", storeId = storeId); onQuote(listOf(QuoteLine(code = p.item.code, qty = "1"))) },
        onSales = onSales?.let { go -> { p: Product -> go(SalesStart(storeId, p.item.code)) } },
    )
}

/** Price check for a state: the store, the finder with its matches, and the item picked. Separate so it can be drawn in a screenshot test. */
@Composable
internal fun PriceCheckBody(
    stores: List<StoreRow>, storeId: String, multi: Boolean, s: PriceCheckState, onStore: (String) -> Unit, onText: (String) -> Unit, onFind: () -> Unit, onScan: () -> Unit,
    onPick: (Product?) -> Unit, onQueue: () -> Unit, onOrder: ((Product, String) -> Unit)?, onQuote: (Product) -> Unit, onSales: ((Product) -> Unit)?,
) {
    val store = stores.firstOrNull { it.id == storeId }
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        // The bar says Price check: the first line here is the store, then how to use it.
        ScreenLead(store?.name ?: "", detail = "Scan a barcode, or type an item number or name.")

        if (multi) Picker("Store", stores.map { it.id to it.name }, storeId, onStore, Modifier.fillMaxWidth())

        HswCard {
            HswField("Item number, barcode or name", s.text, onText, imeAction = ImeAction.Search, onDone = onFind)
            Row(Modifier.padding(top = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Find", onFind, Modifier.weight(1f), primary = false, enabled = s.lookup != Lookup.Looking)
                // Scan is the main thing until an item is showing; then Order this item is.
                HswButton("Scan", onScan, Modifier.weight(1f), primary = s.picked == null, icon = ICON_SCAN)
            }
            val t = s.text.trim()
            when {
                s.lookup == Lookup.Looking && s.results.isEmpty() -> LoadingBlock(64.dp)
                s.lookup == Lookup.Idle && s.picked == null && s.results.isEmpty() && t.isNotEmpty() && t.length < LIVE_MIN -> Muted("Keep typing: matches appear from $LIVE_MIN characters.")
                s.lookup == Lookup.None -> Text("No item matches “${s.asked}”. Check the number or try part of the name.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
                s.lookup == Lookup.Error -> Text("Could not look that up. Check your connection and try again.", color = HswColor.error, style = MaterialTheme.typography.bodyMedium)
            }
            if (s.picked == null && s.results.isNotEmpty()) {
                Muted(if (s.results.size == 30) "The first 30 matches. Type more to narrow it." else "${s.results.size} ${if (s.results.size == 1) "match" else "matches"}")
                Column {
                    s.results.forEach { r -> Rule(); HitRow(r) { onPick(r) } }
                }
            }
        }

        s.picked?.let { p -> ItemCard(p, canBack = s.results.size > 1, onBack = { onPick(null) }, queuing = s.queuing, onQueue = onQueue, onOrder = onOrder?.let { o -> { v: String -> o(p, v) } }, onQuote = { onQuote(p) }, onSales = onSales?.let { o -> { o(p) } }) }
        Box(Modifier.heightIn(min = HswSize.spaceLg))
    }
}

@Composable
private fun HitRow(p: Product, onClick: () -> Unit) {
    val it: ItemRow = p.item
    // One row height for every match: the name over its code, the price at the end in one column.
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = onClick).padding(vertical = HswSize.spaceXs),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm),
    ) {
        Column(Modifier.weight(1f)) {
            Text(it.description.ifBlank { it.code }, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(it.code + if (!it.promotion.isNullOrBlank()) ", on promotion" else "", style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
        }
        it.price?.let { pr -> Text(money(pr), style = MaterialTheme.typography.bodyLarge.tabular()) }
    }
}

@Composable
private fun ItemCard(p: Product, canBack: Boolean, onBack: () -> Unit, queuing: Boolean, onQueue: () -> Unit, onOrder: ((vendor: String) -> Unit)?, onQuote: () -> Unit, onSales: (() -> Unit)?) {
    val it = p.item
    val st = p.stock
    val price = it.price
    val status = it.status.trim().uppercase()
    HswCard {
        // Back to the matches is a quiet link above the item, not another button.
        if (canBack) BackLink("Back to the list", onBack, Modifier.padding(bottom = HswSize.space2xs))
        Text(it.description.ifBlank { it.code }, style = MaterialTheme.typography.titleLarge)
        Text(it.code + (if (!it.barcode.isNullOrBlank()) ", barcode ${it.barcode}" else ""), style = MaterialTheme.typography.bodyMedium.tabular(), color = HswColor.muted)
        // The moment of this screen: the price, large.
        Text(if (price != null) money(price) else "No price", Modifier.padding(top = HswSize.spaceXs), style = MaterialTheme.typography.displaySmall.tabular())
        Muted(if (price != null) "Price including GST, from NAV" else "This item has no price in NAV")
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            if (status.isNotEmpty() && status != "ACTIVE") ToneChip(if (status == "NEW") "New item" else status, Tone.Plain)
            if (it.blocked) ToneChip("Blocked in NAV", Tone.Warn)
            if (!it.promotion.isNullOrBlank()) ToneChip("On promotion", Tone.Ok)
        }
        Rule()
        Fact("In stock here", st?.let { qty(it.inventory) } ?: "No stock record")
        Fact("On order", st?.let { qty(it.qtyOnPo) } ?: "–")
        if (st != null && st.transferIn != 0.0) Fact("On its way (transfer)", qty(st.transferIn))
        Fact("Order in multiples of", qty(st?.moq ?: 1.0))
        Fact("Vendor", (st?.vendorNo ?: it.vendorNo ?: "–") + (if (!it.vendorItemNo.isNullOrBlank()) " (${it.vendorItemNo})" else ""))
        Fact("Category", (it.division?.takeIf { d -> d.isNotBlank() }?.let(::divisionLabel) ?: "–") + (if (!it.category.isNullOrBlank()) ", ${it.category}" else ""))
        // One primary (Order this item), then the other next steps as one quiet list of rows.
        if (onOrder != null) (st?.vendorNo ?: it.vendorNo)?.takeIf { v -> v.isNotEmpty() }?.let { v -> HswButton("Order this item", { onOrder(v) }, Modifier.fillMaxWidth().padding(top = HswSize.spaceXs)) }
        Column(Modifier.padding(top = HswSize.space2xs)) {
            Rule()
            if (onSales != null) { ActionRow("How it has sold here", onSales, icon = ICON_CHART); Rule() }
            ActionRow("Start a quote", onQuote, icon = ICON_DOC)
            if (price != null) { Rule(); ActionRow(if (queuing) "Adding…" else "Add to print queue", onQueue, icon = ICON_PRINT, enabled = !queuing) }
        }
    }
}

@Composable
private fun Fact(label: String, value: String) = ValueRow(label, value)
