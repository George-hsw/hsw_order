package au.com.hsw.orders.ui.screens

import au.com.hsw.orders.domain.ItemOffer
import au.com.hsw.orders.domain.dayOf
import au.com.hsw.orders.domain.offerOn
import au.com.hsw.orders.domain.priceOn
import au.com.hsw.orders.domain.untilText
import au.com.hsw.orders.ui.rememberBarcodeScanner
import au.com.hsw.orders.ui.rememberWithCamera
import au.com.hsw.orders.ui.components.RollingFigure
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import au.com.hsw.orders.data.Access
import au.com.hsw.orders.domain.DocRow
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.LineState
import au.com.hsw.orders.domain.MAX_PHOTOS
import au.com.hsw.orders.domain.Photo
import au.com.hsw.orders.domain.PriceIndex
import au.com.hsw.orders.domain.QuoteLine
import au.com.hsw.orders.domain.findByScan
import au.com.hsw.orders.domain.hasMeasurement
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.searchItems
import au.com.hsw.orders.ui.components.BottomBar
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.HswCard
import au.com.hsw.orders.ui.components.ICON_CLOSE
import au.com.hsw.orders.ui.components.ICON_SCAN
import au.com.hsw.orders.ui.components.LineIcon
import au.com.hsw.orders.ui.components.tabular
import androidx.compose.material3.IconButton
import androidx.compose.ui.semantics.heading
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.openFile
import au.com.hsw.orders.ui.shareFile
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize

/**
 * The New tab of Customer order (the web Builder): a quote, customer order, tax invoice or measurement record, its customer, items,
 * delivery and installation, measurements, photos and notes, with the totals, the PDF, email and payments. `doc` opens a saved one;
 * `seed` starts a new one with these lines (from Tansel or Price check).
 */
@Composable
fun BuilderScreen(
    access: Access, doc: DocRow?, seed: List<QuoteLine>?, onSaved: () -> Unit, onNew: () -> Unit, onMessage: (String) -> Unit, vm: BuilderViewModel,
) {
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.start(access, doc, seed, onSaved) }
    LaunchedEffect(Unit) { vm.messages.collect(onMessage) }
    LaunchedEffect(Unit) {
        vm.pdfs.collect { out ->
            val ok = when (out) {
                is PdfOut.Download -> shareFile(context, out.pdf.fileName, "application/pdf", out.pdf.bytes)
                is PdfOut.Preview -> openFile(context, out.pdf.fileName, "application/pdf", out.pdf.bytes)
            }
            if (!ok) onMessage("The PDF could not be opened. Try again.")
        }
    }
    // A phone that was asleep catches up with the shared draft as soon as it is looked at again.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) vm.onVisible() }
        lifecycle.addObserver(o)
        onDispose { lifecycle.removeObserver(o) }
    }

    val s by vm.state.collectAsState()
    if (!s.started) return
    var asking by remember { mutableStateOf(false) }

    // A scan session: the scanner reads one code at a time, so it opens again after each item until it is closed or a scan misses.
    val scanner = rememberBarcodeScanner(onMessage)
    fun scan() {
        scanner.read({}) { v -> if (vm.handleScan(v)) scan() }
    }
    val withCamera = rememberWithCamera { onMessage("Allow the camera to take a photo, or add a photo instead.") }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { vm.addPhotos(it) }
    var cameraUri by remember { mutableStateOf<android.net.Uri?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> cameraUri?.let { if (ok) vm.addPhotos(listOf(it)) } }

    BuilderBody(
        access, doc, s, vm, scan = ::scan, askClear = { asking = true },
        pickPhotos = { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        takePhoto = { withCamera { runCatching { vm.cameraUri().also { cameraUri = it; camera.launch(it) } }.onFailure { onMessage("The camera could not start. Add a photo instead.") } } },
    )

    val quote = s.quote
    val c = vm.computed(s)
    val selRow = s.stores.firstOrNull { it.name == quote.storeName }
    if (asking) ConfirmDialog("Start a new one?", "This clears everything on the form.", "Clear and start new", { vm.clearAll(); onNew() }, { asking = false })
    if (s.paying) vm.payDocId?.let { id ->
        PaymentDialog(
            PayDoc(id, quote.docType, c.docNumber, quote.customer.name.trim(), c.totalCents, s.payments),
            vm::recordPayment, onMessage, vm::closePay, vm::afterPayment,
        )
    }
    if (s.emailOpen) EmailDialog(
        "${quote.docType} ${c.docNumber}", quote.customer.name.trim(), quote.customer.email.trim(), selRow?.email, vm.subject(), vm.body(),
        vm.alreadyDownloaded(), vm::prepareEmail, vm::markDownloaded, vm::closeEmail, vm::sendEmail, onMessage,
    )
}

/** The form, the totals and the bar at the bottom for a state. Separate from the loads and launchers so it can be drawn in a screenshot test. */
@Composable
internal fun BuilderBody(
    access: Access, doc: DocRow?, s: BuilderState, vm: BuilderViewModel, scan: () -> Unit, askClear: () -> Unit, pickPhotos: () -> Unit, takePhoto: () -> Unit,
) {
    val quote = s.quote
    val quoteDay = quote.date.ifEmpty { dayOf() } // offers are priced on the quote's date
    val c = vm.computed(s)
    val paidCents = vm.paidCents(s)
    val locked = vm.locked(s)
    val hasPayments = vm.hasPayments(s)
    val isInvoice = quote.docType == DocType.INVOICE
    val isOrder = quote.docType == DocType.ORDER
    val isMeasure = quote.docType == DocType.MEASURE
    val isAdmin = access.multi
    val selRow = s.stores.firstOrNull { it.name == quote.storeName }
    val settings = vm.settings(selRow)
    val validDefault = vm.addIso(settings.validDays)
    val dueDefault = vm.addIso(settings.dueDays)
    val canPay = selRow != null && (access.isAdmin || access.stores.any { it.id == selRow.id })
    val index = remember(s.items) { PriceIndex(s.items ?: emptyList()) }
    val enabled = !locked

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(HswSize.spaceMd),
            verticalArrangement = Arrangement.spacedBy(HswSize.spaceMd),
        ) {
            // The bar says Customer order and the tab says New: the heading here is the document itself.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                Text(doc?.docNumber ?: "New quote or invoice", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                HswButton("Clear form", askClear, primary = false)
            }

            if (hasPayments) Column(
                Modifier.fillMaxWidth().background(HswColor.accentSoft, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceMd, vertical = HswSize.spaceSm),
                verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs),
            ) {
                Text(
                    if (s.savedType == DocType.ORDER) "${if (c.balanceCents > 0) "A deposit of ${money(paidCents)} is recorded" else "This customer order is paid in full"}. It stays open: you can still change it and tick it Ordered and Arrived in Documents. The total cannot go below what has been paid."
                    else if (s.savedType != DocType.INVOICE) "A deposit of ${money(paidCents)} is recorded on this quote, so it can no longer be edited. You can still download the PDF."
                    else "This invoice has payments recorded, so it can no longer be edited. You can still download the PDF.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                if (s.savedType != DocType.INVOICE) HswButton("Make this a tax invoice", { vm.changeType(DocType.INVOICE) }, primary = false)
            }

            Block("Document") {
                Picker("Document type", listOf(DocType.QUOTE, DocType.ORDER, DocType.INVOICE, DocType.MEASURE).map { it to it }, quote.docType, vm::changeType, Modifier.fillMaxWidth(), enabled = enabled)
                Picker(
                    "Store", s.stores.map { it.name to it.name }, quote.storeName, { n -> vm.edit { it.copy(storeName = n) } }, Modifier.fillMaxWidth(),
                    enabled = enabled && isAdmin, placeholder = if (isAdmin) "Select…" else "",
                )
                QField("Document no.", c.docNumber.ifEmpty { if (selRow != null) "Getting the number…" else "Pick a store for the number" }, {}, hint = "automatic", readOnly = true, enabled = enabled)
                DateField("Date", quote.date, { d -> vm.edit { it.copy(date = d) } }, enabled = enabled)
                if (!isInvoice && !isMeasure) DateField(if (isOrder) "Expected by" else "Valid until", quote.validUntil.ifEmpty { validDefault }, { d -> vm.edit { it.copy(validUntil = d) } }, enabled = enabled)
                QField("Served by", quote.servedBy, { v -> vm.edit { it.copy(servedBy = v) } }, hint = if (isOrder) "first name, required" else "first name", enabled = enabled)
                if (isInvoice) QField("Customer reference", quote.customerRef, { v -> vm.edit { it.copy(customerRef = v.take(80)) } }, hint = "optional, prints on the invoice", enabled = enabled)
            }

            Block("Customer") {
                fun cust(f: (au.com.hsw.orders.domain.Customer) -> au.com.hsw.orders.domain.Customer) = vm.edit { it.copy(customer = f(it.customer)) }
                QField("Customer name", quote.customer.name, { v -> cust { it.copy(name = v) } }, hint = "required", enabled = enabled)
                QField("Company", quote.customer.company, { v -> cust { it.copy(company = v) } }, enabled = enabled)
                QField("Customer ABN", quote.customer.abn, { v -> cust { it.copy(abn = v) } }, keyboard = KeyboardType.Number, enabled = enabled)
                QField("Phone", quote.customer.phone, { v -> cust { it.copy(phone = v) } }, hint = if (!isMeasure) "required" else null, keyboard = KeyboardType.Phone, enabled = enabled)
                QField("Email", quote.customer.email, { v -> cust { it.copy(email = v) } }, hint = if (!isMeasure) "required" else null, keyboard = KeyboardType.Email, enabled = enabled)
                AddressField(
                    "Address", if (isMeasure) "required" else "start typing to search", quote.customer.address, { v -> cust { it.copy(address = v) } },
                    { a -> cust { it.copy(address = a.street, suburb = a.suburb) } }, vm::searchAddress, enabled = enabled,
                )
                QField("Suburb / State / Postcode", quote.customer.suburb, { v -> cust { it.copy(suburb = v) } }, enabled = enabled)
                AddressField(
                    "Deliver / install to", "if different", quote.customer.deliverTo, { v -> cust { it.copy(deliverTo = v) } },
                    { a -> cust { it.copy(deliverTo = a.label) } }, vm::searchAddress, enabled = enabled,
                )
            }

            if (!isMeasure) {
                Block("Items") {
                    var find by remember { mutableStateOf("") }
                    val matches = remember(s.items, find) { searchItems(s.items ?: emptyList(), find) }
                    fun pick(it: au.com.hsw.orders.domain.PriceItem) { vm.addFromSearch(it); find = "" }
                    // USB / Bluetooth scanners type the code then press Enter.
                    fun onEnter() { val it = findByScan(find, index); if (it != null) pick(it) else if (matches.size == 1) pick(matches[0]) }
                    OutlinedTextField(
                        find, { find = it }, Modifier.fillMaxWidth().heightIn(min = HswSize.hit).semantics { contentDescription = "Find an item" },
                        singleLine = true, enabled = enabled, shape = MaterialTheme.shapes.medium,
                        placeholder = { Text("Scan, or type a code, barcode or name…", color = HswColor.muted) },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { onEnter() }),
                        colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = HswColor.focus, unfocusedBorderColor = HswColor.field, focusedContainerColor = HswColor.paper2, unfocusedContainerColor = HswColor.paper2, cursorColor = HswColor.focus),
                    )
                    HswButton("Scan barcode", scan, Modifier.fillMaxWidth(), primary = false, enabled = enabled, icon = ICON_SCAN)
                    if (matches.isNotEmpty()) Column(Modifier.fillMaxWidth().border(1.dp, HswColor.rule, MaterialTheme.shapes.medium)) {
                        matches.forEachIndexed { n, m ->
                            if (n > 0) Rule()
                            Column(
                                Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(enabled = enabled, role = Role.Button) { pick(m) }
                                    .padding(horizontal = HswSize.spaceSm, vertical = HswSize.spaceXs),
                            ) {
                                Text(androidx.compose.ui.text.buildAnnotatedString {
                                    pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold)); append(m.code); pop(); append(" "); append(m.description)
                                }, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    (priceOn(m.price, m.offers, quoteDay)?.takeIf { it != 0.0 }?.let { money(Math.round(it * 100)) } ?: "no price") + (if (offerOn(m.offers, quoteDay) != null) ", on offer" else "") + (if (m.status.isNotEmpty() && m.status != "ACTIVE") ", ${m.status}" else ""),
                                    style = MaterialTheme.typography.bodySmall.tabular(), color = HswColor.muted,
                                )
                            }
                        }
                    }
                    val visible = vm.visible(quote)
                    quote.lines.forEachIndexed { i, l ->
                        if (!visible[i]) return@forEachIndexed
                        Rule() // each line is a section of the Items card, between hairlines, never a card of its own
                        val r = c.lines.firstOrNull { it.index == i }
                        val item = index.byCode[l.code.trim()]
                        LineCard(i, l, item?.description ?: "", item?.let { priceOn(it.price, it.offers, quoteDay) }, item?.let { offerOn(it.offers, quoteDay) }, r?.message, r?.state, r?.totalCents, enabled, vm)
                    }
                }

                Block("Delivery & installation", "incl GST, leave blank if not needed") {
                    QField("Delivery fee", quote.deliveryFee, { v -> vm.edit { it.copy(deliveryFee = v) } }, keyboard = KeyboardType.Decimal, enabled = enabled)
                    QField("Delivery note", quote.deliveryNote, { v -> vm.edit { it.copy(deliveryNote = v) } }, enabled = enabled)
                    QField("Installation fee", quote.installFee, { v -> vm.edit { it.copy(installFee = v) } }, keyboard = KeyboardType.Decimal, enabled = enabled)
                    QField("Installation note", quote.installNote, { v -> vm.edit { it.copy(installNote = v) } }, enabled = enabled)
                }
            }

            if (isInvoice) Block("Payment terms") {
                DateField("Due date", quote.dueDate.ifEmpty { dueDefault }, { d -> vm.edit { it.copy(dueDate = d) } }, enabled = enabled)
                Muted("Deposits and payments are recorded from the Documents list once the invoice is saved. The franchise owner is emailed each time.")
            }

            Block("Measurements", if (isMeasure) "taken for the customer" else "taken for the customer, saved with this ${if (isInvoice) "invoice" else if (isOrder) "order" else "quote"}") {
                val unit = quote.measureUnit
                quote.measurements.forEachIndexed { i, m ->
                    Rule()
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
                        QField("Where or what", m.where, { v -> vm.setMeasure(i) { it.copy(where = v) } }, enabled = enabled)
                        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                            QField("Width ($unit)", m.width, { v -> vm.setMeasure(i) { it.copy(width = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
                            QField("Height ($unit)", m.height, { v -> vm.setMeasure(i) { it.copy(height = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
                            QField("Depth ($unit)", m.depth, { v -> vm.setMeasure(i) { it.copy(depth = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
                        }
                        QField("Note", m.note, { v -> vm.setMeasure(i) { it.copy(note = v) } }, enabled = enabled)
                        HswButton("Remove", { vm.removeMeasure(i) }, primary = false, enabled = enabled)
                    }
                }
                HswButton("Add a measurement", vm::addMeasure, primary = false, enabled = enabled)
                Picker("Unit", listOf("mm" to "mm", "cm" to "cm", "m" to "m"), unit, { u -> vm.edit { it.copy(measureUnit = u) } }, Modifier.width(120.dp), enabled = enabled)
                if (quote.measurements.isNotEmpty() && !isMeasure) Row(
                    Modifier.fillMaxWidth().heightIn(min = HswSize.hit).clickable(enabled = enabled, role = Role.Checkbox) { vm.edit { it.copy(measurePrint = !it.measurePrint) } },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(quote.measurePrint, null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = HswColor.focus, uncheckedColor = HswColor.field))
                    Text("Print on the customer’s copy", style = MaterialTheme.typography.bodyMedium)
                }
            }

            if (isMeasure) Block("Photos", "of the products or the space, up to $MAX_PHOTOS") {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    quote.photos.forEachIndexed { i, ph -> PhotoTile(ph, i, enabled) { vm.removePhoto(i) } }
                }
                val room = quote.photos.size < MAX_PHOTOS && enabled
                FlowRow(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton("Add photos", pickPhotos, primary = false, enabled = room)
                    HswButton("Take a photo", takePhoto, primary = false, enabled = room)
                }
            }

            Block("Notes for the customer", "printed: measurements, colours, lead times") {
                QField("Notes for the customer", quote.notes, { v -> vm.edit { it.copy(notes = v) } }, lines = 4, enabled = enabled)
            }

            // The ledger: ready or not, the totals, the dates, the PDF name and the actions.
            HswCard(Modifier.semantics { contentDescription = "Totals and actions" }) {
                Text(if (c.ready) "Ready to issue" else "Not ready", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, color = if (c.ready) HswColor.ink else HswColor.error)
                if (c.ready) Text(c.docNumber, style = MaterialTheme.typography.bodyLarge.tabular()) else c.problems.forEach { Text("• $it", style = MaterialTheme.typography.bodyMedium) }
                Rule()
                if (isMeasure) {
                    LedgerRow("Measurements", quote.measurements.count(::hasMeasurement).toString())
                    LedgerRow("Photos", quote.photos.size.toString())
                } else {
                    LedgerRow("Items", money(c.itemsCents))
                    LedgerRow("Delivery", money(c.deliveryCents))
                    LedgerRow("Installation", money(c.installCents))
                    LedgerRow("Total (incl GST)", money(c.totalCents), strong = true)
                    LedgerRow("GST included", money(c.gstCents))
                    if (paidCents > 0) {
                        LedgerRow(if (isInvoice) "Paid" else "Deposit received", money(c.paidCents))
                        LedgerRow("Balance due", money(c.balanceCents), strong = true)
                    }
                }
                Rule()
                if (!isMeasure) DateField(
                    if (isInvoice) "Due date" else if (isOrder) "Expected by" else "Valid until",
                    if (isInvoice) quote.dueDate.ifEmpty { dueDefault } else quote.validUntil.ifEmpty { validDefault },
                    { d -> vm.edit { if (isInvoice) it.copy(dueDate = d) else it.copy(validUntil = d) } }, enabled = !locked,
                )
                Text("PDF name", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = HswSize.space2xs))
                Text(if (c.fileName.isNotEmpty()) "${c.fileName}.pdf" else "Available once the store, number and customer name are set", style = MaterialTheme.typography.bodyMedium, color = if (c.fileName.isNotEmpty()) HswColor.ink else HswColor.muted)
                // The bar at the bottom carries the main button; here every action is a plain one, so there is one teal button on the screen.
                Column(Modifier.padding(top = HswSize.spaceXs), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                    HswButton(if (locked) "Download PDF" else "Save & download PDF", vm::download, Modifier.fillMaxWidth(), primary = false, enabled = !s.busy)
                    HswButton("Preview PDF", vm::preview, Modifier.fillMaxWidth(), primary = false)
                    HswButton("Email PDF", vm::openEmail, Modifier.fillMaxWidth(), primary = false, enabled = !s.busy)
                    if (!locked) HswButton("Save", { vm.doSave() }, Modifier.fillMaxWidth(), primary = false, enabled = !s.busy)
                    if (canPay && s.savedType == quote.docType && c.totalCents - paidCents > 0)
                        HswButton(if (isInvoice) "Record payment" else "Record deposit", { vm.openPay() }, Modifier.fillMaxWidth(), primary = false, enabled = !s.busy)
                }
            }
        }

        RaiseGeorge() // George's star sits above the bar
        // The bar at the bottom: the total (or the record's number) and the main button, always in reach.
        BottomBar {
            Column(Modifier.weight(1f)) {
                Text(if (isMeasure) "Measurements" else "Total (incl GST)", style = MaterialTheme.typography.bodySmall, color = HswColor.muted)
                RollingFigure(if (isMeasure) c.docNumber.ifEmpty { "–" } else money(c.totalCents), style = MaterialTheme.typography.titleLarge)
            }
            HswButton(if (locked) "Download PDF" else "Save & download PDF", vm::download, enabled = !s.busy)
        }
    }
}

/** One item line (a row of the web items table, as it shows on a phone: a card with each box labelled). */
@Composable
private fun LineCard(
    i: Int, l: QuoteLine, lsDescription: String, lsPrice: Double?, offer: ItemOffer?, message: String?, state: LineState?, totalCents: Long?, enabled: Boolean, vm: BuilderViewModel,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(HswSize.spaceSm)) {
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs), verticalAlignment = Alignment.Bottom) {
            QField("Item code", l.code, { v -> vm.setLine(i) { it.copy(code = v) } }, Modifier.weight(2f), enabled = enabled)
            QField("Qty", l.qty, { v -> vm.setLine(i) { it.copy(qty = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
            IconButton({ vm.clearLine(i) }, Modifier.padding(bottom = HswSize.space2xs), enabled = enabled) { LineIcon(ICON_CLOSE, if (enabled) HswColor.ink2 else HswColor.muted, description = "Remove line") }
        }
        if (lsDescription.isNotEmpty() || message != null) Column(verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
            Text("Description", style = MaterialTheme.typography.labelMedium, color = HswColor.muted)
            if (lsDescription.isNotEmpty()) Text(lsDescription, style = MaterialTheme.typography.bodyMedium)
            if (message != null) {
                // the chip's colours, but the whole message, over two lines when it needs them
                val tone = when (state) { LineState.Error -> Tone.Bad; LineState.Warn -> Tone.Warn; else -> Tone.Ok }
                Text(message, Modifier.background(tone.bg, MaterialTheme.shapes.small).padding(horizontal = HswSize.spaceXs, vertical = HswSize.space3xs), color = tone.fg, style = MaterialTheme.typography.labelMedium)
            }
        }
        if (lsPrice != null) LedgerRow("Unit price", money(Math.round(lsPrice * 100)))
        offer?.let { o -> Muted(o.name + untilText(o).let { u -> if (u.isNotEmpty()) ", $u" else "" }) } // the offer that sets it, as on the web
        QField("Own description", l.ownDescription, { v -> vm.setLine(i) { it.copy(ownDescription = v) } }, enabled = enabled)
        Row(horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            QField("Own price", l.ownPrice, { v -> vm.setLine(i) { it.copy(ownPrice = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
            QField("Disc %", l.discPct, { v -> vm.setLine(i) { it.copy(discPct = v) } }, Modifier.weight(1f), keyboard = KeyboardType.Decimal, enabled = enabled)
        }
        if (totalCents != null) LedgerRow("Line total", money(totalCents), strong = true)
    }
}

/** A photo on a measurement record, with its Remove button. */
@Composable
private fun PhotoTile(ph: Photo, i: Int, enabled: Boolean, onRemove: () -> Unit) {
    val bmp = remember(ph.data) {
        runCatching { Base64.decode(ph.data.substringAfter(","), Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap() }.getOrNull()
    }
    Column(Modifier.width(140.dp), verticalArrangement = Arrangement.spacedBy(HswSize.space2xs)) {
        Box(Modifier.size(140.dp).background(HswColor.paper3, MaterialTheme.shapes.small)) {
            bmp?.let { Image(it, ph.name.ifEmpty { "Photo ${i + 1}" }, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        }
        HswButton("Remove", onRemove, Modifier.fillMaxWidth().semantics { contentDescription = "Remove photo ${i + 1}" }, primary = false, enabled = enabled)
    }
}
