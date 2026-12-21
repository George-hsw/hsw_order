package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.ui.components.LoadingBlock
import au.com.hsw.orders.ui.components.ActionRow
import au.com.hsw.orders.ui.components.ICON_CHART
import au.com.hsw.orders.ui.components.tabular
import au.com.hsw.orders.data.Usage
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.SalesRepository
import au.com.hsw.orders.domain.FLAGS
import au.com.hsw.orders.domain.ItemFlag
import au.com.hsw.orders.domain.ItemKey
import au.com.hsw.orders.domain.ItemSale
import au.com.hsw.orders.domain.TopFilter
import au.com.hsw.orders.domain.WeekRef
import au.com.hsw.orders.domain.chainAvg
import au.com.hsw.orders.domain.distinctOf
import au.com.hsw.orders.domain.divisionLabel
import au.com.hsw.orders.domain.flagCounts
import au.com.hsw.orders.domain.itemFlag
import au.com.hsw.orders.domain.jsFixed
import au.com.hsw.orders.domain.jsNum
import au.com.hsw.orders.domain.localeNum
import au.com.hsw.orders.domain.money2
import au.com.hsw.orders.domain.ordinal
import au.com.hsw.orders.domain.topBy
import au.com.hsw.orders.domain.topSellers
import au.com.hsw.orders.domain.weekKey
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswField
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

// One store's items for a week, with the chain's figures beside them and plain flags for where to act: the web app's src/SalesItems.tsx.

private enum class SortKey(val label: String) { NetSales("Sales $"), Qty("Units sold"), PotentialLoss("Lost sales"), StoreRank("Rank in store"), Inventory("Stock") }
private const val ITEMS_PAGE = 50
internal fun flagShort(f: ItemFlag) = when (f) { ItemFlag.Out -> "Out of stock"; ItemFlag.NotSelling -> "Not selling"; ItemFlag.Below -> "Below average"; ItemFlag.Above -> "Above average"; ItemFlag.Ok -> "No flag" }
internal fun flagTone(f: ItemFlag) = when (f) { ItemFlag.Out -> Tone.Bad; ItemFlag.NotSelling, ItemFlag.Below -> Tone.Warn; ItemFlag.Above -> Tone.Ok; ItemFlag.Ok -> Tone.Plain }

@HiltViewModel
class SalesItemsViewModel @Inject constructor(private val repo: SalesRepository) : ViewModel() {
    private val _items = MutableStateFlow(Async<List<ItemSale>>())
    val items = _items.asStateFlow()
    private var key = ""
    private var job: Job? = null

    fun load(storeId: String, week: WeekRef, force: Boolean = false) {
        val k = "$storeId|${weekKey(week)}"
        if (k == key && !force) return
        key = k
        job?.cancel()
        _items.value = Async()
        job = viewModelScope.launch {
            _items.value = try { Async(repo.items(storeId, week), false) } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("load", e); Async(null, false, true) }
        }
    }
}

@Composable
fun SalesItemsScreen(storeId: String, week: WeekRef, toTop: (Float) -> Unit, onOrder: ((String, String) -> Unit)?, onTrend: (String) -> Unit, vm: SalesItemsViewModel) {
    LaunchedEffect(storeId, weekKey(week)) { vm.load(storeId, week) }
    val items by vm.items.collectAsState()
    var flag by rememberSaveable { mutableStateOf<ItemFlag?>(null) }
    var find by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableStateOf(SortKey.NetSales) }
    var limit by rememberSaveable { mutableIntStateOf(ITEMS_PAGE) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var topN by rememberSaveable { mutableIntStateOf(20) }
    var topBy by rememberSaveable { mutableStateOf(ItemKey.NetSales) }
    var topVendor by rememberSaveable { mutableStateOf("") }
    var topDivision by rememberSaveable { mutableStateOf("") }
    var listY by remember { mutableStateOf(0f) }

    val all = items.data.orEmpty()
    val counts = remember(all) { flagCounts(all) }
    val sorted = remember(all, flag, find, sort) {
        val q = find.trim().lowercase()
        all.filter { i -> (flag == null || itemFlag(i) == flag) && (q.isEmpty() || q in i.itemCode.lowercase() || q in i.description.lowercase() || q in (i.vendorNo ?: "").lowercase()) }
            .sortedWith { a, b ->
                when (sort) {
                    SortKey.StoreRank -> compareValues(if (a.storeRank != 0) a.storeRank else 1_000_000_000, if (b.storeRank != 0) b.storeRank else 1_000_000_000).takeIf { it != 0 } ?: a.itemCode.compareTo(b.itemCode)
                    SortKey.Inventory -> a.inventory.compareTo(b.inventory).takeIf { it != 0 } ?: a.itemCode.compareTo(b.itemCode)
                    else -> {
                        val f: (ItemSale) -> Double = when (sort) { SortKey.Qty -> { i -> i.qty }; SortKey.PotentialLoss -> { i -> i.potentialLoss }; else -> { i -> i.netSales } }
                        f(b).compareTo(f(a)).takeIf { it != 0 } ?: a.itemCode.compareTo(b.itemCode)
                    }
                }
            }
    }
    // Show the list for one flag and bring it into view, since it sits further down the page.
    fun show(f: ItemFlag) {
        val on = if (flag == f) null else f
        flag = on; limit = ITEMS_PAGE
        if (on != null) toTop(listY)
    }
    val picked = all.firstOrNull { it.itemCode == open }

    if (items.loading) { LoadingBlock(); return }
    if (items.failed) { StateBlock("Could not load items", error = true, onRetry = { vm.load(storeId, week, force = true) }); return }
    if (all.isEmpty()) { StateBlock("No item results for this store in this week", "The detailed report may not have been loaded yet."); return }

    val filter = TopFilter(topN, topBy, topVendor, topDivision)
    val top = topSellers(all, filter)
    val vendors = distinctOf(all) { it.vendorNo }
    val divisions = distinctOf(all) { it.division }
    fun byText(i: ItemSale) = if (topBy == ItemKey.Qty) "${jsNum(i.qty)} units" else money2(i.netSales)
    val lost = topBy(all, ItemKey.PotentialLoss, 8)
    val toggle: (String) -> Unit = { k -> open = k }

    Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
        VizCard {
            SectionHead("Where to act", "Plain rules over this week’s numbers. They point at items to look at; the numbers sit beside them. Press View items to see the list.")
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm), maxItemsInEachRow = 2) {
                FLAGS.forEach { f ->
                    val n = counts[f] ?: 0
                    val on = flag == f
                    Column(
                        Modifier.weight(1f).heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.medium).background(HswColor.paper2)
                            .border(if (on) 2.dp else 1.dp, if (on) HswColor.ink else HswColor.rule, MaterialTheme.shapes.medium)
                            .clickable(enabled = n > 0, role = Role.Button) { show(f) }.semantics { if (on) stateDescription = "chosen" }
                            .alpha(if (n == 0) 0.55f else 1f).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
                        verticalArrangement = Arrangement.spacedBy(HswSize.space3xs),
                    ) {
                        Text(localeNum(n), style = MaterialTheme.typography.headlineSmall.tabular(), fontWeight = FontWeight.SemiBold)
                        Text(flagShort(f), color = HswColor.ink2, style = MaterialTheme.typography.bodyMedium)
                        Text(if (on) "Showing below" else if (n > 0) "View items" else "None", Modifier.padding(top = HswSize.space2xs),
                            color = if (on) HswColor.ink else if (n > 0) HswColor.link else HswColor.muted, fontWeight = if (n > 0) FontWeight.SemiBold else FontWeight.Normal, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
            flag?.let { f -> VizPick { Text("${f.label}. ${f.help}", style = MaterialTheme.typography.bodySmall) } }
            Muted("Item sales are before GST and leave out Elfa (non-APL items), so they add up to less than the store’s sales on My store.")
            Muted("This looks at one week. Treat “not selling” with care: an item can sit for a week and still be a good line.")
        }

        ChartCard(
            "Top sellers",
            "Top $topN by ${if (topBy == ItemKey.Qty) "units sold" else "sales"} this week${if (topVendor.isNotEmpty()) ", vendor $topVendor" else ""}${if (topDivision.isNotEmpty()) ", ${divisionLabel(topDivision).lowercase()}" else ""}",
            TableData(listOf("Rank", "Item", "Code", "Units", "Sales"), top.mapIndexed { k, i -> listOf((k + 1).toString(), i.description, i.itemCode, jsNum(i.qty), money2(i.netSales)) }),
            legend = { Legend(listOf(VizTone.Ty to if (topBy == ItemKey.Qty) "Units sold" else "Sales")) },
            actions = {
                Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                        Picker("How many", listOf(10, 20, 50).map { it.toString() to "Top $it" }, topN.toString(), { topN = it.toInt() }, Modifier.weight(1f))
                        Picker("Rank by", listOf(ItemKey.NetSales.name to "By sales $", ItemKey.Qty.name to "By units sold"), topBy.name, { topBy = ItemKey.valueOf(it) }, Modifier.weight(1f))
                    }
                    Picker("Vendor", listOf("" to "Every vendor") + vendors.map { it to it }, topVendor, { topVendor = it })
                    Picker("Category", listOf("" to "Every category") + divisions.map { it to divisionLabel(it) }, topDivision, { topDivision = it })
                }
            },
        ) {
            BarList(top.map { i -> BarRow(i.itemCode, i.description, topBy.of(i), byText(i), sub = i.itemCode) }, open, toggle, empty = "Nothing sold this week for this choice.")
        }

        ChartCard(
            "Sales lost to no stock", "The report’s estimate, biggest first",
            TableData(listOf("Item", "Stock", "Lost sales"), lost.map { i -> listOf(i.description, jsNum(i.inventory), money2(i.potentialLoss)) }),
        ) {
            BarList(lost.map { i -> BarRow(i.itemCode, i.description, i.potentialLoss, money2(i.potentialLoss), sub = i.itemCode) }, open, toggle, tone = VizTone.Ly, empty = "No lost sales reported this week.")
        }

        Column(Modifier.onGloballyPositioned { listY = it.positionInRoot().y }) {
            VizCard {
                SectionHead(flag?.let(::flagShort) ?: "All items", "${localeNum(sorted.size)} of ${localeNum(all.size)} items that sold, ranked or lost sales")
                if (flag != null) HswButton("Show all items", { flag = null }, primary = false)
                HswField("Find an item, code or vendor", find, { find = it; limit = ITEMS_PAGE })
                Picker("Sort by", SortKey.entries.map { it.name to "Sort: ${it.label}" }, sort.name, { sort = SortKey.valueOf(it) })
                Column {
                    sorted.take(limit).forEachIndexed { k, i ->
                        if (k > 0) Rule()
                        val on = open == i.itemCode
                        Column(
                            Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clip(MaterialTheme.shapes.small).background(if (on) HswColor.paper3 else HswColor.paper2)
                                .clickable(role = Role.Button) { open = if (on) null else i.itemCode }.padding(vertical = HswSize.spaceXs, horizontal = HswSize.space2xs),
                            verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
                        ) {
                            Text(i.description.ifEmpty { i.itemCode }, style = MaterialTheme.typography.bodyLarge)
                            Text(i.itemCode + (if (i.storeRank != 0) ", ${ordinal(i.storeRank)} in store" else "") + (if (i.businessRank != 0) ", ${ordinal(i.businessRank)} in business" else ""),
                                style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceMd)) {
                                Text("Sold ${jsNum(i.qty)}", style = MaterialTheme.typography.bodyMedium.tabular())
                                Text("Stock ${jsNum(i.inventory)}", style = MaterialTheme.typography.bodyMedium.tabular())
                                val f = itemFlag(i)
                                if (f != ItemFlag.Ok) ToneChip(flagShort(f), flagTone(f)) else Muted("None")
                            }
                        }
                    }
                }
                if (sorted.isEmpty()) Muted("No items match.", Modifier.padding(vertical = HswSize.spaceLg))
                if (sorted.size > limit) HswButton("Show ${minOf(ITEMS_PAGE, sorted.size - limit)} more", { limit += ITEMS_PAGE }, primary = false)
            }
        }
    }

    picked?.let { ItemPanel(it, onClose = { open = null }, onOrder = onOrder, onTrend = onTrend) }
}

/** One item of the week in a popup: its figures beside the chain's, with the way to its weeks and to ordering it. */
@Composable
private fun ItemPanel(item: ItemSale, onClose: () -> Unit, onOrder: ((String, String) -> Unit)?, onTrend: (String) -> Unit) {
    val f = itemFlag(item)
    val avg = chainAvg(item)
    HswDialog(item.description.ifEmpty { item.itemCode }, onClose) {
        Muted(item.itemCode + (item.vendorNo?.let { ", vendor $it" } ?: "") + (item.division?.let { ", ${it.replace('_', ' ').lowercase()}" } ?: ""))
        if (f != ItemFlag.Ok) Note("${f.label}. ${f.help}", bad = f == ItemFlag.Out)
        FactRow("Sold this week", "${jsNum(item.qty)} units, ${money2(item.netSales)}")
        FactRow("Stock now", jsNum(item.inventory))
        FactRow("Rank in your store", if (item.storeRank != 0) ordinal(item.storeRank) else "not ranked")
        FactRow("Rank in the business", if (item.businessRank != 0) ordinal(item.businessRank) else "not ranked")
        FactRow("Average store that stocks it", if (item.storesStocking != 0) "${jsFixed(avg, 1)} units (${item.storesStocking} stores)" else "no other store")
        FactRow("Could sell at the average", money2(item.potentialSales))
        FactRow("Sales lost to no stock", money2(item.potentialLoss))
        FactRow("Order in multiples of", jsNum(item.moq))
        // The next step as a quiet row, then the dialog's actions at the end with the one primary last.
        Column { Rule(); ActionRow("See week by week", { onTrend(item.itemCode) }, icon = ICON_CHART); Rule() }
        val v = item.vendorNo
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End)) {
            HswButton("Close", onClose, primary = false)
            if (!v.isNullOrEmpty() && onOrder != null) HswButton("Order this item", { onOrder(v, item.itemCode) })
        }
    }
}
