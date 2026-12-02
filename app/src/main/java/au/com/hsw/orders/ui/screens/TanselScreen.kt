package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.data.Usage
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.data.ItemsRepository
import au.com.hsw.orders.data.Product
import au.com.hsw.orders.data.QuoteLocal
import au.com.hsw.orders.domain.BLANK_CABINET
import au.com.hsw.orders.domain.CabinetInput
import au.com.hsw.orders.domain.EXAMPLE_CABINET
import au.com.hsw.orders.domain.Hinges
import au.com.hsw.orders.domain.MountPref
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.domain.RackModel
import au.com.hsw.orders.domain.TanselProduct
import au.com.hsw.orders.domain.fit
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import au.com.hsw.orders.ui.theme.MotionEnter
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

private const val MAX_CABINETS = 6

/** The cabinets being worked on, kept while the app is open (the web keeps them for the browser tab's session). */
private object TanselKeep { var cabs: List<CabinetInput> = listOf(BLANK_CABINET) }

/** The screen says Fits or Does not fit in words, so the tick and cross are dropped. */
private fun plain(s: String) = s.replace(Regex("^[✓✗]\\s*"), "")

/** Price and stock for each code, from the item list (NAV). Null for a code the item list does not have. Missing while looking. */
@HiltViewModel
class TanselViewModel @Inject constructor(private val items: ItemsRepository, private val local: QuoteLocal) : ViewModel() {
    private val _found = MutableStateFlow<Map<String, Product?>>(emptyMap())
    val found: StateFlow<Map<String, Product?>> = _found.asStateFlow()
    private var job: Job? = null
    private var key: Pair<String, List<String>>? = null

    fun lookUp(storeId: String, codes: List<String>) {
        if (storeId.isEmpty() || codes.isEmpty()) return
        if (key == storeId to codes) return
        key = storeId to codes
        job?.cancel()
        _found.value = emptyMap()
        job = viewModelScope.launch {
            val got = LinkedHashMap<String, Product?>()
            for (code in codes) {
                got[code] = try { items.find(storeId, code).firstOrNull { it.item.code.equals(code, ignoreCase = true) } } catch (e: Exception) { e.unlessCancelled(); Usage.trackError("tansel lookup", e); null }
            }
            _found.value = got
        }
    }

    /** There is an unfinished quote on this phone (a customer name or an item code). */
    fun draftBusy(email: String) = local.busy(email)
}

/**
 * Works out which Tansel basket, slides and battens fit a customer's cabinet (the web Tansel.tsx, from the store's Tansel Pull-Out Finder
 * spreadsheet). Each code on the list is looked up in the item list for its price and stock, and can start a quote.
 */
@Composable
fun TanselScreen(access: Access, onQuote: (List<QuoteLine>) -> Unit, onMessage: (String) -> Unit, vm: TanselViewModel) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("hsw", Context.MODE_PRIVATE) }
    val stores = access.stores
    var cabs by remember { mutableStateOf(TanselKeep.cabs) }
    var at by remember { mutableStateOf(0) }
    var storeId by remember { mutableStateOf(prefs.getString(STORE_KEY, null)?.takeIf { s -> stores.any { it.id == s } } ?: stores.firstOrNull()?.id ?: "") }
    ShareScreen(storeId) // George answers about the store chosen here
    var asking by remember { mutableStateOf(false) }
    val found by vm.found.collectAsState()

    val c = cabs.getOrElse(at) { cabs[0] }
    fun set(f: (CabinetInput) -> CabinetInput) { cabs = cabs.mapIndexed { i, x -> if (i == at) f(x) else x }; TanselKeep.cabs = cabs }
    val r = remember(c) { fit(c) }
    LaunchedEffect(r.codes.map { it.code }, storeId) { vm.lookUp(storeId, r.codes.map { it.code }) }

    LaunchedEffect(r.fits, c.product, storeId) { if (r.fits) Usage.track("tansel_fit", mapOf("product" to c.product.key), storeId) }

    fun startQuote() { Usage.track("tansel_quote", mapOf("lines" to r.codes.size), storeId); onQuote(r.codes.map { QuoteLine(code = it.code, qty = it.qty.toString()) }) }
    val fam = c.product
    val priced = { p: Product? -> p?.item?.price != null }
    val lineTotal = r.codes.sumOf { x -> found[x.code]?.item?.price?.let { it * x.qty } ?: 0.0 }
    val allPriced = r.codes.isNotEmpty() && r.codes.all { priced(found[it.code]) }

    Column(
        Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd),
        verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            Text("Tansel pull-outs", style = MaterialTheme.typography.displaySmall)
            Muted("Work out which Tansel basket, slides and battens fit a cabinet. Measure the inside of the cabinet at its narrowest point, in millimetres.")
            if (access.multi) Picker("Store", stores.map { it.id to it.name }, storeId, { id -> storeId = id; prefs.edit().putString(STORE_KEY, id).apply() }, Modifier.fillMaxWidth())
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Fill in the example", { set { EXAMPLE_CABINET } }, primary = false)
                HswButton("Clear", { set { BLANK_CABINET } }, primary = false)
            }
            Segmented(cabs.indices.map { it to "Cabinet ${it + 1}" }, at, { at = it })
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                if (cabs.size < MAX_CABINETS) HswButton("Add a cabinet", { val n = cabs.size; cabs = cabs + BLANK_CABINET; TanselKeep.cabs = cabs; at = n }, primary = false)
                if (cabs.size > 1) HswButton("Remove this cabinet", { cabs = cabs.filterIndexed { i, _ -> i != at }; TanselKeep.cabs = cabs; at = maxOf(0, at - 1) }, primary = false)
            }
        }

        Block("1. What are we fitting?") {
            Hinted("Most customers want pull-out baskets.") {
                Picker("Product", TanselProduct.entries.map { it.key to it.label }, fam.key, { k -> set { it.copy(product = TanselProduct.entries.first { p -> p.key == k }) } }, Modifier.fillMaxWidth())
            }
            if (fam != TanselProduct.Frame) Hinted("Leave on Recommended unless the customer asks for one.") {
                Picker("Mount", listOf(MountPref.Auto.name to "Recommended", MountPref.Bottom.name to "Bottom mount", MountPref.Side.name to "Side mount"), c.mount.name,
                    { m -> set { it.copy(mount = MountPref.valueOf(m)) } }, Modifier.fillMaxWidth())
            }
            if (fam == TanselProduct.Baskets) {
                Hinted("Only for 2 or 3 smaller baskets instead of one wide one. Side mounts must go wall to wall, so they cannot be split.") {
                    Picker("Bottom mount: baskets side by side", listOf("1" to "1 basket across the space", "2" to "2 baskets side by side", "3" to "3 baskets side by side"),
                        c.across.toString(), { a -> set { it.copy(across = a.toInt()) } }, Modifier.fillMaxWidth())
                }
                Hinted("Leave on Auto. Choose 485 if the customer only wants stock items.") {
                    Picker("Basket depth", listOf("0" to "Auto", "485" to "485 (standard, in stock)", "400" to "400 (special order)", "600" to "600 (special order)"),
                        c.depthChoice.toString(), { d -> set { it.copy(depthChoice = d.toInt()) } }, Modifier.fillMaxWidth())
                }
            }
        }

        Block("2. Cabinet measurements (mm)") {
            Num("Internal cabinet width", c.width.toInt(), { n -> set { it.copy(width = n.toDouble()) } }, "Inside, wall to wall, at the narrowest spot. For example 568, not 56.8.")
            Num("Internal cabinet depth", c.depth.toInt(), { n -> set { it.copy(depth = n.toDouble()) } }, "Front edge of the cabinet to the back wall, not the shelf.")
            Hinted("Can the shelves be lifted out? Choose Adjustable. Screwed or glued in? Choose Fixed.") {
                Picker("Shelves", listOf("adjustable" to "Adjustable / removable", "fixed" to "Fixed"), if (c.fixedShelves) "fixed" else "adjustable",
                    { v -> set { it.copy(fixedShelves = v == "fixed") } }, Modifier.fillMaxWidth())
            }
            if (c.fixedShelves) Num("Height between fixed shelves", c.heightFixed.toInt(), { n -> set { it.copy(heightFixed = n.toDouble()) } }, "From the shelf up to the shelf above it.")
            else Num("Height with all shelves removed", c.heightFree.toInt(), { n -> set { it.copy(heightFree = n.toDouble()) } }, "Cabinet floor to the top, shelves taken out.")
        }

        Block("3. Hinges") {
            Hinted("Stand in front with the door open. Two doors means both sides. No door means no hinges.") {
                Picker("Hinges", Hinges.entries.map { it.name to it.label }, c.hinges.name, { h -> set { it.copy(hinges = Hinges.valueOf(h)) } }, Modifier.fillMaxWidth())
            }
            if (c.hinges != Hinges.None) Num("Hinge block width", c.hingeWidth.toInt(), { n -> set { it.copy(hingeWidth = n.toDouble()) } }, "Wall to the inside edge of the hinge, door open. Usually 20 to 25. Not sure? Leave it blank.")
        }

        Block("4. What does the customer want?") {
            if (fam == TanselProduct.Baskets) {
                Num("How many baskets?", c.count, { n -> set { it.copy(count = n) } }, "Leave blank and it works out one basket for every 25 cm of height.")
                Num("Of those, how many 150 mm high?", c.tall, { n -> set { it.copy(tall = n) } }, "The tall ones suit bottles. The rest are 100 mm high.")
            }
            if (fam == TanselProduct.Laundry) Picker("Add a calico bag?", listOf("no" to "No", "yes" to "Yes"), if (c.calico) "yes" else "no", { v -> set { it.copy(calico = v == "yes") } }, Modifier.fillMaxWidth())
            if (fam == TanselProduct.UnderSink) Hinted("Leave on Auto unless the pipes get in the way of the one it picks.") {
                Picker("Under-sink rack model", RackModel.entries.map { it.name to it.label }, c.rack.name, { m -> set { it.copy(rack = RackModel.valueOf(m)) } }, Modifier.fillMaxWidth())
            }
            if (fam == TanselProduct.Laundry || fam == TanselProduct.UnderSink) Num("How many units?", c.units, { n -> set { it.copy(units = if (n == 0) 1 else n) } }, "Usually 1.")
            if (fam == TanselProduct.Frame) {
                Num("How many 100W baskets?", c.mf100, { n -> set { it.copy(mf100 = n) } })
                Num("How many 200W baskets?", c.mf200, { n -> set { it.copy(mf200 = n) } })
                Num("How many 300W baskets?", c.mf300, { n -> set { it.copy(mf300 = n) } })
            }
        }

        Block("Result") {
            val head = plain(r.headline)
            Note(if (Regex("^IT FITS", RegexOption.IGNORE_CASE).containsMatchIn(head)) "It fits. See the set-up below." else head, bad = !r.fits)
            if (r.fits) {
                Fact2("What to pick", r.pick)
                Fact2("Slides and mounting", r.slides)
                Fact2("Packers, left side (each drawer)", r.packersLeft)
                Fact2("Packers, right side (each drawer)", r.packersRight)
                if (r.weight.isNotEmpty()) Fact2("Weight limit", r.weight)
            }
            if (r.height.isNotEmpty()) Fact2("Height and number of baskets", plain(r.height))
            if (r.depthCheck.isNotEmpty()) Fact2("Depth check", plain(r.depthCheck))
            if (r.notes.isNotEmpty()) Text(buildAnnotatedString {
                pushStyle(SpanStyle(fontWeight = FontWeight.Bold)); append("Notes for staff."); pop(); append(" "); append(r.notes)
            }, style = MaterialTheme.typography.bodyMedium, color = HswColor.muted)
        }

        if (r.compare.isNotEmpty()) Block("All mounting options compared") {
            r.compare.forEach { m ->
                Column(
                    Modifier.fillMaxWidth().border(1.dp, if (m.star) HswColor.focus else HswColor.rule, MaterialTheme.shapes.medium).padding(HswSize.spaceSm),
                    verticalArrangement = Arrangement.spacedBy(HswSize.space2xs),
                ) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs), itemVerticalAlignment = Alignment.CenterVertically) {
                        Text(m.label, style = MaterialTheme.typography.titleMedium)
                        if (m.star) ToneChip("Recommended", Tone.Promo)
                    }
                    Fact2("Biggest single basket", m.biggest)
                    if (m.left.isNotEmpty()) Fact2("Packers left", m.left)
                    if (m.right.isNotEmpty()) Fact2("Packers right", m.right)
                    if (m.spacer.isNotEmpty()) Fact2("Spacer or gap", m.spacer)
                    if (m.weight.isNotEmpty()) Fact2("Weight limit", m.weight)
                }
            }
        }

        if (r.codes.isNotEmpty()) Block("Codes to enter into the POS", "One line per item. Packers above are per drawer; the quantities here already multiply them. Battens are cut to size and spacer discs come in packs of 12.") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Copy the codes", {
                    onMessage(if (copyText(context, "Tansel codes", r.codes.joinToString("\n") { "${it.code}\t${it.qty}" })) "The code list is copied." else "Could not copy. Select the codes and copy them by hand.")
                }, primary = false)
                HswButton("Start a quote with these items", { if (vm.draftBusy(access.email)) asking = true else startQuote() })
            }
            r.codes.forEachIndexed { idx, x ->
                if (idx > 0) Rule()
                val known = found.containsKey(x.code)
                val p = found[x.code]
                Row(Modifier.fillMaxWidth().padding(vertical = HswSize.space2xs), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                    Text("${x.qty} ×", Modifier.width(44.dp), style = MaterialTheme.typography.titleMedium)
                    Column(Modifier.weight(1f)) {
                        Text(x.code, style = MaterialTheme.typography.titleMedium)
                        Text(x.description, style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        when {
                            !known -> Text("Looking…", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                            p == null -> Text("Not in the item list", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                            else -> {
                                val price = p.item.price
                                if (price != null) Text(money(price), style = MaterialTheme.typography.titleMedium) else Text("No price", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                                Text(p.stock?.let { "${n(it.inventory)} in stock here" } ?: "No stock record", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                            }
                        }
                    }
                }
            }
            if (allPriced) LedgerRow("Total at the item list prices", money(lineTotal), strong = true)
            Muted("Prices come from the item list, the same as Price check. The POS price decides, in case of a promotion.")
        }

        GoodToKnow()
    }

    if (asking) ConfirmDialog("Replace your unfinished quote?", "There is a quote in progress on this device. Starting this one clears it.", "Start a new quote", ::startQuote, { asking = false })
}

/** A box with its small muted hint under it (the web label > small.muted). */
@Composable
private fun Hinted(hint: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) { content(); Text(hint, style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
}

/** One number box: blank means "not entered", and only digits are kept. */
@Composable
private fun Num(label: String, value: Int, onChange: (Int) -> Unit, hint: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        QField(label, if (value > 0) value.toString() else "", { t -> onChange(t.filter(Char::isDigit).take(9).toIntOrNull() ?: 0) }, keyboard = KeyboardType.Number)
        hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = HswColor.muted) }
    }
}

/** A heading and its answer, one above the other (the web dl.tlist). */
@Composable
private fun Fact2(label: String, value: String) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.space3xs)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = HswColor.muted)
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

private val GOOD_TO_KNOW = listOf(
    "Measure the inside of the cabinet at its narrowest point. The result is only as good as the measurements, so if in doubt, measure again.",
    "Leave Mount on Recommended and Depth on Auto unless the customer asks for something different.",
    "400 and 600 deep baskets are special order. Confirm with Tansel before promising the customer. For stock items only, choose 485.",
    "600 deep baskets only go up to 550 wide. In a deep, wide cabinet it picks 485 deep. If the customer wants 600 deep, choose 2 baskets side by side.",
    "Battens lower the weight limit: drawers are rated 40 kg, but 30 kg when battens are used. Tell the customer.",
    "Hinges: the spacer slides clear hinges up to about 25 mm. Bigger hinges are packed out with battens. Leave the hinge box blank and it assumes 25 mm.",
    "Under-sink racks: the finder cannot see the pipes. Check the plumbing and the sink bowl before ordering.",
    "The number of baskets is a guide, one for every 25 cm of height. For tall bottles or small spice jars, type the number the customer wants.",
    "Odd cabinets (corner cabinets, angled walls, very narrow or very deep spaces, or anything that does not fit): call Tansel on 02 9440 9800 or email sales2@tansel.com.au with the measurements and photos. They can do custom sizes.",
)

/** Good to know: closed until tapped (the web details element). */
@Composable
private fun GoodToKnow() {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().background(HswColor.paper2, MaterialTheme.shapes.medium).border(1.dp, HswColor.rule, MaterialTheme.shapes.medium)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(role = Role.Button, onClickLabel = if (open) "Hide" else "Show") { open = !open }.padding(HswSize.spaceMd),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Good to know", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Text(if (open) "▴" else "▾", color = HswColor.muted)
        }
        MotionEnter(open) {
            Column(Modifier.padding(start = HswSize.spaceMd, end = HswSize.spaceMd, bottom = HswSize.spaceMd), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                GOOD_TO_KNOW.forEach { Text("• $it", style = MaterialTheme.typography.bodyMedium) }
            }
        }
    }
}
