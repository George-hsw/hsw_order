package au.com.hsw.orders.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import au.com.hsw.orders.data.PaymentResult
import au.com.hsw.orders.domain.DocType
import au.com.hsw.orders.domain.MAILTO_EMAIL
import au.com.hsw.orders.domain.PaymentRow
import au.com.hsw.orders.domain.amountCents
import au.com.hsw.orders.domain.money
import au.com.hsw.orders.domain.paidOf
import au.com.hsw.orders.domain.todayISO
import au.com.hsw.orders.domain.validAmount
import au.com.hsw.orders.ui.components.HswButton
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.shareFile
import au.com.hsw.orders.ui.theme.HswSize
import kotlinx.coroutines.launch
import java.util.Locale

/** The parts of a saved document the payment dialog needs (the web PayDoc), so the Builder can use it before the list is loaded. */
data class PayDoc(val id: String, val docType: String, val docNumber: String, val customerName: String, val totalCents: Long, val payments: List<PaymentRow>)

/** Records a deposit or payment on a quote or an invoice, and emails the store's managers (the web PaymentDialog). */
@Composable
fun PaymentDialog(
    doc: PayDoc, record: suspend (kind: String, cents: Long, paidOn: String, reference: String) -> PaymentResult,
    onMessage: (String) -> Unit, onClose: () -> Unit, onDone: () -> Unit,
) {
    val balance = doc.totalCents - paidOf(doc.payments)
    val quote = doc.docType != DocType.INVOICE // quotes and customer orders take deposits
    var kind by remember { mutableStateOf(if (paidOf(doc.payments) == 0L) "deposit" else "payment") }
    var amount by remember { mutableStateOf(String.format(Locale.ROOT, "%.2f", balance / 100.0)) }
    var paidOn by remember { mutableStateOf(todayISO()) }
    var reference by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<PaymentResult?>(null) }
    val scope = rememberCoroutineScope()
    val amt = amountCents(amount)
    val valid = validAmount(amt, balance)

    HswDialog("${if (quote) "Record deposit for" else "Record payment for"} ${doc.docNumber}", onClose) {
        val r = result
        if (r != null) {
            Note("Recorded. Balance due is now ${money(r.balanceCents)}.")
            r.emailedTo?.let { Text(androidx.compose.ui.text.buildAnnotatedString {
                append("Notification emailed to "); pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold)); append(it); pop(); append(".")
            }) }
            if (r.warning.isNotEmpty()) Note(r.warning, bad = true)
            HswButton("Done", onDone, Modifier.fillMaxWidth())
            return@HswDialog
        }
        Muted("${doc.customerName}. Total ${money(doc.totalCents)}, balance due ${money(balance)}.")
        Picker("Type", listOf("deposit" to "Deposit / advance received", "payment" to (if (quote) "Full payment received" else "Payment received")), kind, { kind = it }, Modifier.fillMaxWidth())
        QField("Amount received (AUD)", amount, { amount = it }, keyboard = KeyboardType.Decimal)
        DateField("Date received", paidOn, { paidOn = it })
        QField("Reference", reference, { reference = it }, hint = "optional, e.g. POS receipt no.")
        Muted("Confirm the money has been taken through the store POS. The store managers will be emailed the amount, the balance still due and the due date.")
        if (!valid && amount != "") Note("Enter an amount between $0.01 and ${money(balance)}.", bad = true)
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
            HswButton("Cancel", onClose, primary = false)
            HswButton(if (busy) "Recording…" else "Record & notify managers", {
                if (!valid || busy) return@HswButton
                busy = true
                scope.launch {
                    try { result = record(kind, amt!!, paidOn, reference) }
                    catch (e: Exception) { e.unlessCancelled(); onMessage(e.message ?: "Could not record the payment.") }
                    busy = false
                }
            }, enabled = valid && !busy)
        }
    }
}

/**
 * Email the document (the web EmailDialog): send it from the app through the send-document function with the PDF attached, to the
 * customer (a copy to the store) or to the store only; or hand it to the person's own email app with the PDF attached by the share sheet.
 * The document is saved and its PDF made as soon as this opens; when that cannot be done the dialog closes (having said why).
 */
@Composable
fun EmailDialog(
    docLabel: String, customerName: String, customerEmail: String, storeEmail: String?, subject: String, body: String,
    alreadyDownloaded: Boolean, prepare: suspend () -> PdfFile?, onDownloaded: () -> Unit, onClose: () -> Unit,
    onSend: suspend (to: String, toEmail: String, message: String) -> Boolean, onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf("app") }
    var prepared by remember { mutableStateOf<PdfFile?>(null) }
    var to by remember { mutableStateOf(customerEmail) }
    var subj by remember { mutableStateOf(subject) }
    var text by remember { mutableStateOf(body) }
    var appTo by remember { mutableStateOf("customer") }
    var appMessage by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var sendFailed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { val r = prepare(); if (r != null) prepared = r else onClose() }

    val toOk = MAILTO_EMAIL.matches(to.trim())
    val ready = prepared != null && toOk
    fun download() {
        val p = prepared ?: return
        if (!shareFile(context, p.fileName, "application/pdf", p.bytes)) onMessage("The PDF could not be opened. Try again.")
        onDownloaded()
    }

    HswDialog("Email $docLabel", { if (!busy) onClose() }) {
        Segmented(listOf("app" to "Send from the app", "mine" to "Use my email app"), mode, { mode = it })
        if (mode == "mine") {
            QField("To", to, { to = it }, hint = customerName, keyboard = KeyboardType.Email)
            QField("Subject", subj, { subj = it })
            QField("Message", text, { text = it }, lines = 6)
            Muted(if (prepared == null) "Saving the document and preparing the PDF…" else "Choose Outlook or your mail app next. The PDF goes with the email as an attachment.")
            if (!toOk && to.trim() != "") Note("That email address is not valid.", bad = true)
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                HswButton("Download PDF", ::download, primary = false, enabled = prepared != null)
                HswButton("Open in email", {
                    val p = prepared
                    if (!ready || p == null) return@HswButton
                    if (!shareFile(context, p.fileName, "application/pdf", p.bytes, subject = subj, text = text, to = to.trim(), withView = false)) onMessage("No email app could take the PDF.")
                }, enabled = ready)
            }
        } else {
            Segmented(listOf("customer" to "To the customer", "store" to "To the store only"), appTo, { appTo = it })
            if (appTo == "customer") QField("Customer email", to, { to = it }, hint = customerName, keyboard = KeyboardType.Email)
            else QField("Store", storeEmail ?: "The store’s managers", {}, readOnly = true)
            QField("Message", appMessage, { appMessage = it }, hint = "optional, added to the email", lines = 3)
            val p = prepared
            ToneChip(if (p != null) "PDF attached: ${p.fileName}, ${maxOf(1, Math.round(p.bytes.size / 1024.0))} KB" else "Preparing the PDF…", if (p != null) Tone.Ok else Tone.Plain)
            Muted(
                if (appTo == "customer") "The PDF is attached. A copy goes to ${storeEmail ?: "the store’s managers"} and replies come back to the store."
                else "The PDF is sent to the store only, and the store can forward it from its own mailbox.",
            )
            if (sendFailed) Note("It did not send. You can use your own email app instead.", bad = true)
            val appValid = if (appTo == "customer") MAILTO_EMAIL.matches(to.trim()) else true // the server sends to the store's email, or its managers
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(HswSize.spaceXs, Alignment.End), verticalArrangement = Arrangement.spacedBy(HswSize.spaceXs)) {
                if (sendFailed) HswButton("Use my email app", { mode = "mine" }, primary = false)
                HswButton(if (busy) "Sending…" else "Send with PDF attached", {
                    if (!appValid || busy) return@HswButton
                    busy = true
                    scope.launch {
                        val sent = onSend(appTo, to.trim(), appMessage.trim())
                        busy = false
                        if (sent) onClose() else sendFailed = true
                    }
                }, enabled = appValid && !busy && prepared != null)
            }
        }
    }
}
