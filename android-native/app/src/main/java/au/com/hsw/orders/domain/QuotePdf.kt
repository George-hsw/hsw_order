package au.com.hsw.orders.domain

import java.util.Base64
import java.util.zip.GZIPInputStream
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// The customer's Quote, Customer order, Tax invoice or Measurement record as an A4 PDF: the web app's buildPdf (src/lib/pdf.ts), drawn
// the way jsPDF 4.2.1 and jspdf-autotable 5.0.9 draw it, so a document from the phone is the same, page for page and line for line, as
// one from the web. The unit tests compare every page with the web's own output.

private val GREY = Rgb(140, 140, 140)
private val INK = Rgb(0, 0, 0)
private val RULE = Rgb(60, 60, 60)
private fun aud(cents: Long) = "${money(cents)} AUD"

/** Head office accounts receivable: every invoice asks for the remittance advice to go here as well as to the store. */
const val REMITTANCE_EMAIL = "accountsreceivable@hsw.com.au"

/** The HSW logo (public/logo.png, 861 x 230) as jsPDF stores it: its RGB pixels with the transparency as a soft mask. */
val QUOTE_LOGO: PdfImage by lazy {
    fun read(name: String) = GZIPInputStream(PdfImage::class.java.getResourceAsStream("/$name")!!).use { it.readBytes() }
    PdfImage("logo", 861, 230, "DeviceRGB", read("quote_logo_rgb.gz"), jpeg = false, alpha = read("quote_logo_alpha.gz"))
}

/** A photo's JPEG from its data URL. The same photo twice is stored once, as jsPDF does. */
fun photoImage(dataUrl: String): PdfImage {
    val b64 = dataUrl.substringAfter("base64,", "")
    val bytes = try { Base64.getMimeDecoder().decode(b64) } catch (e: IllegalArgumentException) { ByteArray(0) }
    return PdfImage.jpeg(dataUrl, bytes) ?: throw IllegalArgumentException("A photo could not be read.")
}

/** Builds the customer-facing Quote / Tax Invoice as an A4 PDF. */
fun buildQuotePdf(q: QuoteInput, c: Computed, s: QuoteSettings, logo: PdfImage?): MiniPdf {
    val doc = MiniPdf()
    val W = doc.pageWidth
    val H = doc.pageHeightMm
    val M = 15.0
    val R = W - M
    val isInvoice = q.docType == DocType.INVOICE
    val isOrder = q.docType == DocType.ORDER
    val isMeasure = q.docType == DocType.MEASURE
    val store = c.store
    fun text(t: String, x: Double, y: Double, bold: Boolean = false, size: Double = 9.0, color: Rgb = INK, align: Align = Align.Left, maxWidth: Double? = null) {
        doc.setFont(bold); doc.setFontSize(size); doc.setTextColor(color)
        if (maxWidth != null) doc.text(t, x, y, maxWidth) else doc.text(t, x, y, align)
    }

    // Logo, large, top left
    var y = 12.0
    if (logo != null) {
        val lw = 105.0
        val lh = lw * (logo.height.toDouble() / logo.width)
        doc.addImage(logo, M, y, lw, lh)
        y += lh + 6
    } else {
        text("Howards Storage World", M, y + 10, bold = true, size = 26.0)
        y += 22
    }

    // Grey title
    text("Howards Storage World ${if (isInvoice) "tax invoice" else if (isOrder) "customer order" else if (isMeasure) "measurement record" else "quote"} #${c.docNumber}", M, y, bold = true, size = 11.0, color = GREY)
    y += 8

    // Company block
    val legal = if (isPlaceholder(s.legalName)) "Howards Storage World" else s.legalName
    val from = listOf(
        "Howards Storage World${if (store != null) " ${store.name}" else ""}",
        store?.address ?: "",
        store?.suburb ?: "",
        "Australia",
        listOf(store?.phone, store?.email).filter { !it.isNullOrEmpty() }.joinToString("   "),
    ).filter { it.isNotEmpty() }
    from.forEachIndexed { i, t -> text(t, M, y + i * 4.2, bold = i < 4, size = 8.5) }
    y += from.size * 4.2 + 3
    text(legal, M, y, bold = true, size = 8.5)
    if (!isPlaceholder(s.abn)) text("ABN: ${s.abn}", M, y + 4.2, bold = true, size = 8.5)
    y += (if (isPlaceholder(s.abn)) 4.2 else 8.4) + 5

    // Billing and shipping details
    val colB = M
    val colS = M + 92
    text("Billing Details", colB, y, bold = true, size = 10.0)
    text("Shipping Details", colS, y, bold = true, size = 10.0)
    val cu = q.customer
    val billing = listOf(
        cu.name.trim(), cu.company.trim(), if (cu.abn.trim().isNotEmpty()) "ABN: ${cu.abn.trim()}" else "",
        cu.address.trim(), cu.suburb.trim(), cu.phone.trim(), cu.email.trim(),
    ).filter { it.isNotEmpty() }
    val shipping = if (cu.deliverTo.trim().isNotEmpty()) doc.splitTextToSize(cu.deliverTo.trim(), 80.0)
    else listOf(cu.name.trim(), cu.address.trim(), cu.suburb.trim()).filter { it.isNotEmpty() }
    val rows = max(billing.size, shipping.size)
    billing.forEachIndexed { i, t -> text(t, colB, y + 5.5 + i * 4.2, size = 8.5, maxWidth = 85.0) }
    shipping.forEachIndexed { i, t -> text(t, colS, y + 5.5 + i * 4.2, size = 8.5) }
    y += 5.5 + rows * 4.2 + 5

    // Facts grid
    val facts = listOf(
        listOf(if (isInvoice) "Invoice:" else if (isOrder) "Order:" else if (isMeasure) "Record:" else "Quote:", "#${c.docNumber}", "Date:", dateAU(c.date)),
        if (isMeasure) listOf("Served by:", q.servedBy.trim().ifEmpty { "-" }, "", "")
        else listOf("Served by:", q.servedBy.trim().ifEmpty { "-" }, if (isInvoice) "Due date:" else if (isOrder) "Expected by:" else "Valid until:", dateAU(c.secondDate)),
    )
    facts.forEachIndexed { i, (l1, v1, l2, v2) ->
        val fy = y + i * 5.2
        text(l1, colB, fy, bold = true, size = 8.5); text(v1, colB + 30, fy, size = 8.5)
        text(l2, colS, fy, bold = true, size = 8.5); text(v2, colS + 30, fy, size = 8.5)
    }
    y += facts.size * 5.2
    // The customer's own reference, on an invoice, only when one was typed.
    val ref = if (isInvoice) q.customerRef.trim() else ""
    if (ref.isNotEmpty()) {
        text("Customer reference:", colB, y, bold = true, size = 8.5)
        doc.setFont(false); doc.setFontSize(8.5)
        val refLines = doc.splitTextToSize(ref, R - colB - 36)
        refLines.forEachIndexed { i, t -> text(t, colB + 36, y + i * 4.2, size = 8.5) }
        y += 5.2 + (refLines.size - 1) * 4.2
    }
    y += 1
    doc.setDrawColor(RULE); doc.setLineWidth(0.3); doc.line(M, y, R, y)
    y += 6

    if (!isMeasure) {
        // Items
        text("Items", M, y, bold = true, size = 12.0)
        val hasDisc = c.lines.any { it.discount > 0 }
        val rightCols = if (hasDisc) listOf(0, 3, 4, 5) else listOf(0, 3, 4)
        val widths: Map<Int, Double> = if (hasDisc) mapOf(0 to 10.0, 1 to 22.0, 3 to 28.0, 4 to 14.0, 5 to 28.0) else mapOf(0 to 10.0, 1 to 24.0, 3 to 32.0, 4 to 32.0)
        val head = listOf("Qty", "Code/SKU", "Product Name", "Price") + (if (hasDisc) listOf("Disc") else emptyList()) + "Total"
        val body = c.lines.map { l ->
            listOf(jsNum(l.qty), l.code.ifEmpty { "-" }, l.description, aud(l.unitCents)) +
                (if (hasDisc) listOf(if (l.discount > 0) "${jsNum(floor(l.discount * 1000 + 0.5) / 10)}%" else "") else emptyList()) +
                aud(l.totalCents)
        }
        val table = AutoTable(doc, startY = y + 3, margin = M, head = head, body = body, widths = widths, rightCols = rightCols)
        y = table.draw()
        doc.setDrawColor(RULE); doc.setLineWidth(0.3); doc.line(M, y + 1, R, y + 1)
        y += 7

        // Keep the totals, notes and terms together
        if (y + 70 > H - 20) { doc.addPage(); y = 20.0 }

        // Totals, right aligned
        val lx = R - 52
        fun total(label: String, value: String, bold: Boolean = false) {
            text("$label:", lx, y, bold = bold, size = 8.5, align = Align.Right)
            text(value, R, y, bold = bold, size = 8.5, align = Align.Right)
            y += 5.4
        }
        total("Subtotal", aud(c.itemsCents))
        total("Delivery" + (if (q.deliveryNote.trim().isNotEmpty() && c.deliveryCents > 0) " (${q.deliveryNote.trim()})" else ""), if (c.deliveryCents > 0) aud(c.deliveryCents) else "Not included")
        total("Installation" + (if (q.installNote.trim().isNotEmpty() && c.installCents > 0) " (${q.installNote.trim()})" else ""), if (c.installCents > 0) aud(c.installCents) else "Not included")
        total("Grand total", aud(c.totalCents), true)
        total("GST Included in total", aud(c.gstCents))
        if (isInvoice || c.paidCents > 0) {
            total(if (isInvoice) "Paid" else "Deposit received", aud(c.paidCents))
            total("Balance due", aud(c.balanceCents), true)
        }
        y += 4
    }

    // Notes, how to accept or pay
    fun block(title: String, body: List<String>) {
        text(title, M, y, bold = true, size = 10.0)
        y += 5
        body.forEach { line ->
            val parts = doc.splitTextToSize(line, W - 2 * M) // measured in the font of the text drawn just before, as jsPDF does
            parts.forEach { p -> text(p, M, y, size = 8.5); y += 4.1 }
        }
        y += 3
    }
    val measured = if (q.measurePrint || isMeasure) q.measurements.filter(::hasMeasurement) else emptyList()
    if (measured.isNotEmpty()) block("Measurements", measured.map { measurementText(it, q.measureUnit) })
    if (q.notes.trim().isNotEmpty()) block("Notes", listOf(q.notes.trim()))
    if (isMeasure && q.photos.isNotEmpty()) {
        // Photos, two to a row, each as large as fits its half of the page and keeping its shape.
        val gap = 6.0
        val cell = (R - M - gap) / 2
        val maxH = 75.0
        text("Photos", M, y, bold = true, size = 10.0)
        y += 5
        var rowH = 0.0
        q.photos.forEachIndexed { n, ph ->
            val scale = min(cell / ph.w, maxH / ph.h)
            val w = ph.w * scale
            val h = ph.h * scale
            if (n % 2 == 0) {
                if (n > 0) y += rowH + gap
                val next = q.photos.getOrNull(n + 1)
                rowH = max(h, if (next != null) next.h * min(cell / next.w, maxH / next.h) else 0.0)
                if (y + rowH > H - 25) { doc.addPage(); y = 20.0 }
            }
            doc.addImage(photoImage(ph.data), M + (n % 2) * (cell + gap), y, w, h)
        }
        y += rowH + gap
    }
    if (isMeasure) { /* no quote or payment text on a measurements record */ }
    else if (isOrder) block("Your order", listOf(
        "We will contact you when your order arrives. Please bring this order number when you collect it.",
        "Order number: ${c.docNumber}",
    ))
    else block(if (isInvoice) "How to pay" else "How to accept this quote", listOf(
        if (isInvoice) s.howToPay else s.howToAccept,
        if (isInvoice) "Account name: ${s.bankName}    BSB: ${s.bsb}    Account: ${s.account}    Reference: ${c.docNumber}" else "Quote number: ${c.docNumber}",
    ) + (if (isInvoice) listOf("Please send your remittance to ${listOf(store?.email?.trim(), REMITTANCE_EMAIL).filter { !it.isNullOrEmpty() }.joinToString(" and ")}.") else emptyList()))

    // Terms and footer at the foot of the last page
    val terms = doc.splitTextToSize(s.terms, W - 2 * M)
    val ty = max(y + 2, H - 20 - terms.size * 3.2)
    terms.forEachIndexed { i, t -> text(t, M, ty + i * 3.2, size = 7.0, color = GREY) }
    text("${s.footer}  -  ${s.website}", M, H - 9, bold = true, size = 8.5, color = GREY)

    val pages = doc.pageCount
    if (pages > 1) {
        for (p in 1..pages) {
            doc.setPage(p)
            text("${c.docNumber}   Page $p of $pages", R, H - 5, size = 7.5, color = GREY, align = Align.Right)
        }
    }
    return doc
}

/**
 * The item table: jspdf-autotable 5.0.9 with the options buildPdf gives it (plain theme, Helvetica 8.5, black text, padding 1.6 top and
 * bottom and 1.5 at the sides, long text wrapped, fixed widths for every column but the product name, a thin rule under the heading), and
 * its own page breaking: a row that does not fit is split across the page or moved to the next one, and the heading is repeated.
 */
private class AutoTable(
    private val doc: MiniPdf, private val startY: Double, private val margin: Double,
    head: List<String>, body: List<List<String>>, private val widths: Map<Int, Double>, private val rightCols: List<Int>,
) {
    private val k = 72 / 25.4
    private val fontSize = 8.5
    private val padTop = 1.6
    private val padLeft = 1.5
    private val padRight = 1.5
    private val vPad = 1.6 + 1.6
    private val hPad = 1.5 + 1.5
    private val marginTop = 40 / k // autotable's default top and bottom margins
    private val marginBottom = 40 / k
    private val lineHeight = fontSize / k * 1.15
    private val lineColor = Rgb(200, 200, 200)

    class Cell(var text: List<String>, val bold: Boolean, val right: Boolean, val cellWidth: Double?) {
        var contentWidth = 0.0; var minReadableWidth = 0.0; var minWidth = 0.0; var wrappedWidth = 0.0
        var width = 0.0; var height = 0.0; var x = 0.0; var y = 0.0; var contentHeight = 0.0
        fun copy() = Cell(text, bold, right, cellWidth).also { it.width = width; it.x = x; it.y = y }
    }
    class Row(val cells: List<Cell>, val isHead: Boolean) { var height = 0.0; fun maxCellHeight() = cells.maxOf { it.height } }
    class Column { var wrappedWidth = 0.0; var minReadableWidth = 0.0; var minWidth = 0.0; var width = 0.0 }

    private val columns = head.indices.map { Column() }
    private val headRows = listOf(Row(head.mapIndexed { i, t -> Cell(t.split(Regex("\r\n|\r|\n")), true, i in rightCols, null) }, true))
    private val bodyRows = body.map { r -> Row(r.mapIndexed { i, t -> Cell(t.split(Regex("\r\n|\r|\n")), false, i in rightCols, widths[i]) }, false) }
    private val allRows get() = headRows + bodyRows
    // the state autotable puts back between sections: the line width and colour in use when the table started
    private val userLineWidth = doc.lineWidthMm
    private val userDrawColor = doc.drawColor

    init { calculateWidths() }

    private fun userStyles() { doc.setDrawColor(userDrawColor); doc.setLineWidth(userLineWidth) }
    private fun font(c: Cell) { doc.setFont(c.bold); doc.setFontSize(fontSize) }
    private fun stringWidth(lines: List<String>, c: Cell): Double { font(c); return lines.maxOfOrNull { doc.getTextWidth(it) }?.let { max(it, 0.0) } ?: 0.0 }

    private fun calculateWidths() {
        for (row in allRows) for (cell in row.cells) {
            cell.contentWidth = stringWidth(cell.text, cell) + hPad
            cell.minReadableWidth = stringWidth(cell.text.joinToString(" ").split(Regex("[^\\S\\u00A0]+")), cell) + hPad
            if (cell.cellWidth != null) { cell.minWidth = cell.cellWidth; cell.wrappedWidth = cell.cellWidth }
            else { cell.minWidth = 10 / k; cell.wrappedWidth = max(cell.contentWidth, cell.minWidth) }
        }
        for (row in allRows) row.cells.forEachIndexed { i, cell ->
            val col = columns[i]
            col.wrappedWidth = max(col.wrappedWidth, cell.wrappedWidth)
            col.minWidth = max(col.minWidth, cell.minWidth)
            col.minReadableWidth = max(col.minReadableWidth, cell.minReadableWidth)
        }
        val resizable = mutableListOf<Column>()
        var initial = 0.0
        columns.forEachIndexed { i, col ->
            val custom = allRows.maxOf { it.cells[i].cellWidth ?: 0.0 }
            if (custom != 0.0) col.width = custom else { col.width = col.wrappedWidth; resizable += col }
            initial += col.width
        }
        var resize = (doc.pageWidth - margin - margin) - initial
        if (resize != 0.0) resize = resizeColumns(resizable, resize) { max(it.minReadableWidth, it.minWidth) }
        if (resize != 0.0) resizeColumns(resizable, resize) { it.minWidth }
        for (row in allRows) row.cells.forEachIndexed { i, cell -> cell.width = columns[i].width }
        // fit the content: wrap each cell's text to its width and size the rows
        for (row in allRows) {
            for (cell in row.cells) {
                font(cell)
                cell.text = doc.splitTextToSize(cell.text.joinToString("\n"), cell.width - hPad + 1 / k)
                cell.contentHeight = contentHeight(cell)
                if (cell.contentHeight > row.height) row.height = cell.contentHeight
            }
        }
        for (row in allRows) for (cell in row.cells) cell.height = row.height
        userStyles()
    }

    private fun contentHeight(c: Cell) = max(c.text.size * lineHeight + vPad, 0.0)

    private fun resizeColumns(cols: List<Column>, resizeWidth: Double, minOf: (Column) -> Double): Double {
        var left = resizeWidth
        val sumWrapped = cols.sumOf { it.wrappedWidth }
        for (col in cols) {
            val suggested = col.width + resizeWidth * (col.wrappedWidth / sumWrapped)
            val minW = minOf(col)
            val newWidth = if (suggested < minW) minW else suggested
            left -= newWidth - col.width
            col.width = newWidth
        }
        left = floor(left * 1e10 + 0.5) / 1e10
        if (left != 0.0) {
            val again = cols.filter { if (left < 0) it.width > minOf(it) else true }
            if (again.isNotEmpty()) left = resizeColumns(again, left, minOf)
        }
        return left
    }

    private fun headHeight() = headRows.sumOf { it.maxCellHeight() }

    /** Draws the table and returns the y just under it (autotable's finalY). */
    fun draw(): Double {
        var cursorY = startY
        if (startY + marginBottom + headHeight() > doc.pageHeightMm) { doc.addPage(); cursorY = marginTop }
        userStyles()
        for (row in headRows) cursorY = printRow(row, cursorY)
        userStyles()
        for (row in bodyRows) cursorY = printFullRow(row, cursorY)
        userStyles()
        borderStyles()
        userStyles() // end-of-page hook
        userStyles()
        return cursorY
    }

    private fun borderStyles() { doc.setDrawColor(lineColor); doc.setLineWidth(0.0) } // addTableBorder, with no border to draw

    private fun printFullRow(row: Row, at: Double): Double {
        val remaining = doc.pageHeightMm - at - marginBottom
        if (row.maxCellHeight() <= remaining) return printRow(row, at)
        if (shouldPrintOnCurrentPage(row, remaining)) {
            val rest = modifyRowToFit(row, remaining)
            printRow(row, at)
            return printFullRow(rest, addPage())
        }
        return printFullRow(row, addPage())
    }

    private fun shouldPrintOnCurrentPage(row: Row, remaining: Double): Boolean {
        val maxRowHeight = doc.pageHeightMm - (marginTop + marginBottom) - headHeight()
        val minRowHeight = vPad + lineHeight
        if (minRowHeight > maxRowHeight) return true
        if (!(minRowHeight < remaining)) return false
        return true // no row spans, and rows may break across pages
    }

    private fun modifyRowToFit(row: Row, remaining: Double): Row {
        row.height = 0.0
        var restHeight = 0.0
        val rest = row.cells.map { cell ->
            val restCell = cell.copy()
            restCell.text = emptyList()
            val lines = max(0, floor((remaining - vPad) / lineHeight).toInt())
            if (cell.text.size > lines) { restCell.text = cell.text.drop(lines); cell.text = cell.text.take(lines) }
            cell.contentHeight = contentHeight(cell)
            if (cell.contentHeight >= remaining) cell.contentHeight = remaining
            if (cell.contentHeight > row.height) row.height = cell.contentHeight
            restCell.contentHeight = contentHeight(restCell)
            if (restCell.contentHeight > restHeight) restHeight = restCell.contentHeight
            restCell
        }
        val restRow = Row(rest, row.isHead).also { it.height = restHeight }
        rest.forEach { it.height = restHeight }
        row.cells.forEach { it.height = row.height }
        return restRow
    }

    /** autotable's addPage: put the state back, start a new page and repeat the heading. Returns the new cursor y. */
    private fun addPage(): Double {
        userStyles()
        userStyles() // end-of-page hook
        borderStyles()
        doc.addPage()
        var y = marginTop
        for (row in headRows) y = printRow(row, y)
        userStyles()
        return y
    }

    private fun printRow(row: Row, at: Double): Double {
        var x = margin
        row.cells.forEachIndexed { i, cell ->
            font(cell); doc.setTextColor(INK); doc.setDrawColor(lineColor); doc.setLineWidth(0.0)
            cell.x = x; cell.y = at
            doc.setFillColor(doc.fillColor) // drawCellRect: no fill and no border in the plain theme
            val fs = fontSize / k
            var ty = at + padTop + fs * (2 - 1.15)
            if (cell.right) {
                val tx = cell.x + cell.width - padRight
                for (line in cell.text) { doc.text(line, tx - doc.getStringUnitWidth(line) * fs, ty); ty += fs * 1.15 }
            } else doc.textLines(cell.text, cell.x + padLeft, ty)
            if (row.isHead) { doc.setDrawColor(RULE); doc.setLineWidth(0.2); doc.line(cell.x, cell.y + cell.height, cell.x + cell.width, cell.y + cell.height) }
            x += columns[i].width
        }
        return at + row.height
    }
}
