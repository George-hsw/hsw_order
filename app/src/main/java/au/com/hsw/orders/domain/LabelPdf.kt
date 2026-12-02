package au.com.hsw.orders.domain

import java.io.ByteArrayOutputStream
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// The label sheets of the web app's buildLabelsPdf (src/lib/labels.ts), drawn the way jsPDF draws them: the same A4 page, the same
// built-in Helvetica (no font is embedded), and the same PDF operators with the same numbers, so a sheet printed from the phone lines
// up with the labels exactly as one printed from the web. The unit tests compare the page contents with jsPDF's own output.

/** A colour of the printed templates, 0-255 (they are not screen colours, so they are not design tokens). */
class Rgb(val r: Int, val g: Int, val b: Int)

// Read from the two Excel files' fills: teal 176A72 on a shelf or hook label when Teal is chosen; on a clearance label the whole label is
// yellow FFD100, its band and block charcoal 1A1A1A, and its text 1A1A1A (yellow on the charcoal).
private val TEAL = Rgb(23, 106, 114)
private val CHARCOAL = Rgb(26, 26, 26)
private val YELLOW = Rgb(255, 209, 0)
private val INK = Rgb(0, 0, 0)
private val DARK = Rgb(26, 26, 26)
private val WHITE = Rgb(255, 255, 255)
private val GREY = Rgb(150, 150, 150)
private const val PAD = 1.8

private fun aud(n: Double) = "$" + jsFixed(n, 2).removeSuffix(".00")

/** startAt: 1-based position of the first label on the first sheet. barcode: print the barcode number as small text (shelf and hook). teal: a teal band instead of white (shelf and hook). */
data class PrintOptions(val startAt: Int, val barcode: Boolean, val teal: Boolean)

fun buildLabelsPdf(labels: List<QueueItem>, t: LabelTemplate, o: PrintOptions): MiniPdf {
    val doc = MiniPdf()
    val per = perSheet(t)
    val left = (210 - t.cols * t.w) / 2
    val top = (297 - t.rows * t.h) / 2
    val skip = min(max(o.startAt, 1), per) - 1
    val slots = skip + labels.size
    val pages = max(1, ceil(slots.toDouble() / per).toInt())
    for (p in 0 until pages) {
        if (p > 0) doc.addPage()
        for (n in 0 until per) {
            val idx = p * per + n - skip
            val x = left + (n % t.cols) * t.w
            val y = top + floor(n.toDouble() / t.cols) * t.h
            doc.cutLine(x, y, t.w, t.h) // a faint cut line
            if (idx >= 0 && idx < labels.size) drawLabel(doc, t, x, y, labels[idx], o)
        }
    }
    return doc
}

private fun words(doc: MiniPdf, s: String, w: Double, size: Double, bold: Boolean, maxLines: Int): List<String> {
    doc.setFont(bold); doc.setFontSize(size)
    val lines = doc.splitTextToSize(s.trim(), w)
    if (lines.size <= maxLines) return lines
    val cut = lines.take(maxLines).toMutableList()
    cut[maxLines - 1] = cut[maxLines - 1].dropLast(2) + "…" // replace(/.{0,2}$/, '…')
    return cut
}

private fun drawLabel(doc: MiniPdf, t: LabelTemplate, x: Double, y: Double, l: QueueItem, o: PrintOptions) {
    fun put(s: String, px: Double, py: Double, size: Double, bold: Boolean, color: Rgb, align: Align = Align.Left) {
        doc.setFont(bold); doc.setFontSize(size); doc.setTextColor(color)
        doc.text(s, px, py, align)
    }
    val was = l.price ?: 0.0
    val iw = t.w - 2 * PAD

    if (t.id == "shelf" || t.id == "hook") {
        val hook = t.id == "hook"
        val ink = if (o.teal) WHITE else INK
        if (o.teal) { doc.setFillColor(TEAL); doc.rect(x, y, t.w, t.h, fill = true) }
        doc.cutLine(x, y, t.w, t.h)
        val lines = words(doc, l.description, iw, 8.0, true, 2)
        lines.forEachIndexed { i, s -> put(s, x + PAD, y + PAD + 3 + i * 3.4, 8.0, true, ink) }
        put(aud(was), x + PAD, y + t.h - PAD - (if (o.barcode) 3.0 else 1.5), if (hook) 22.0 else 26.0, true, ink)
        put(l.code, x + t.w - PAD, y + t.h - PAD - (if (o.barcode) 3.0 else 1.5), 8.0, true, ink, Align.Right)
        if (o.barcode && !l.barcode.isNullOrEmpty()) put(l.barcode, x + t.w - PAD, y + t.h - PAD + 0.6, 6.0, false, ink, Align.Right)
        return
    }

    val disc = discountOf(l.discount) ?: 0.0
    val now = nowPrice(was, disc)
    val pct = "${if (disc == floor(disc)) jsNum(disc) else jsFixed(disc, 1)}%"
    doc.setFillColor(YELLOW); doc.rect(x, y, t.w, t.h, fill = true) // the yellow background of the whole label
    doc.cutLine(x, y, t.w, t.h)
    if (t.id == "clearance") {
        doc.setFillColor(CHARCOAL); doc.rect(x, y, t.w, 14.0, fill = true)
        put("CLEARANCE", x + t.w / 2, y + 9.5, 17.0, true, YELLOW, Align.Center)
        put("$pct OFF", x + t.w / 2, y + 28, 26.0, true, DARK, Align.Center)
        put("Was", x + PAD + 2, y + 38, 11.0, false, DARK)
        val wasText = aud(was)
        put(wasText, x + t.w - PAD - 2, y + 38, 12.0, false, DARK, Align.Right)
        val tw = doc.getTextWidth(wasText)
        doc.setDrawColor(DARK); doc.setLineWidth(0.35); doc.line(x + t.w - PAD - 2 - tw, y + 37, x + t.w - PAD - 2, y + 37) // struck through
        put("NOW", x + PAD + 2, y + 50, 13.0, true, DARK)
        put(aud(now), x + t.w - PAD - 2, y + 51, 28.0, true, DARK, Align.Right)
        words(doc, l.description, iw, 10.0, false, 2).forEachIndexed { i, s -> put(s, x + t.w / 2, y + 59 + i * 4.2, 10.0, false, DARK, Align.Center) }
        put("While stocks last · ${l.code}", x + t.w / 2, y + t.h - 3, 7.5, false, DARK, Align.Center)
        return
    }

    // clearance strip: a charcoal block on the left with the discount, the details on the right
    val bw = 20.0
    doc.setFillColor(CHARCOAL); doc.rect(x, y, bw, t.h, fill = true)
    put("CLEARANCE", x + bw / 2, y + 6, 6.5, true, YELLOW, Align.Center)
    put(pct, x + bw / 2, y + 17, 20.0, true, YELLOW, Align.Center)
    put("OFF", x + bw / 2, y + 23, 8.0, true, YELLOW, Align.Center)
    val rx = x + bw + PAD
    val rw = t.w - bw - 2 * PAD
    words(doc, l.description, rw, 8.5, true, 2).forEachIndexed { i, s -> put(s, rx, y + 5.5 + i * 3.6, 8.5, true, DARK) }
    val wasText = aud(was)
    put(wasText, rx, y + 15.5, 10.0, false, DARK)
    val tw = doc.getTextWidth(wasText)
    doc.setDrawColor(DARK); doc.setLineWidth(0.3); doc.line(rx, y + 14.6, rx + tw, y + 14.6)
    put(aud(now), x + t.w - PAD, y + 21.5, 20.0, true, DARK, Align.Right)
    put("${l.code} · While stocks last", rx, y + t.h - 2.2, 6.5, false, DARK)
}

enum class Align { Left, Center, Right }

/**
 * The few jsPDF calls the label sheets use, on an A4 page in mm, writing what jsPDF 4.2.1 writes: numbers to 16 decimals without trailing
 * zeros, fill and line colours to 2 decimals and text colours to 3, the y axis turned the way jsPDF turns it, and Helvetica measured with
 * jsPDF's own widths and kerning.
 */
class MiniPdf {
    private val k = 72 / 25.4
    private val pageHeight = 841.89 // A4 in points, as jsPDF has it
    private val pageList = mutableListOf<MutableList<String>>()
    private var lineWidth = 0.200025
    private var strokeColor = "0 G"
    private var textColor = "0 g"
    private var bold = false
    private var fontSize = 16.0

    init { addPage() }

    /** Each page's content stream, as jsPDF writes it. */
    val pages: List<String> get() = pageList.map { it.joinToString("\n") }
    val pageCount get() = pageList.size

    private fun out(s: String) { pageList.last() += s }

    fun addPage() { pageList += mutableListOf<String>(); setLineWidth(lineWidth); out(strokeColor) }
    fun setLineWidth(w: Double) { lineWidth = w; out(hpf(w * k) + " w") }
    fun setDrawColor(c: Rgb) { strokeColor = color(c, 2, "G", "RG"); out(strokeColor) }
    fun setFillColor(c: Rgb) = out(color(c, 2, "g", "rg"))
    fun setTextColor(c: Rgb) { textColor = color(c, 3, "g", "rg") }
    fun setFont(bold: Boolean) { this.bold = bold }
    fun setFontSize(size: Double) { fontSize = size }

    private fun setDash(on: Boolean) = out(if (on) "[${hpf(0.8 * k)} ${hpf(0.8 * k)}] ${hpf(0.0 * k)} d" else "[] ${hpf(0.0 * k)} d")

    /** The faint grey dashed line round a label: setDrawColor(GREY).setLineWidth(0.1).setLineDashPattern([0.8, 0.8], 0).rect(…).setLineDashPattern([], 0). */
    fun cutLine(x: Double, y: Double, w: Double, h: Double) {
        setDrawColor(GREY); setLineWidth(0.1); setDash(true); rect(x, y, w, h); setDash(false)
    }

    fun rect(x: Double, y: Double, w: Double, h: Double, fill: Boolean = false) {
        out("${hpf(x * k)} ${hpf((pageHeight / k - y) * k)} ${hpf(w * k)} ${hpf(-h * k)} re")
        out(if (fill) "f" else "S")
    }

    fun line(x1: Double, y1: Double, x2: Double, y2: Double) {
        out("${hpf(x1 * k)} ${hpf((pageHeight / k - y1) * k)} m")
        out("${hpf(((x2 - x1) * 1 + x1) * k)} ${hpf((pageHeight / k - ((y2 - y1) * 1 + y1)) * k)} l")
        out("S")
    }

    fun text(s: String, x: Double, y: Double, align: Align = Align.Left) {
        if (s.isEmpty()) return
        val left = when (align) {
            Align.Left -> x
            Align.Right -> x - unitWidth(s, kerning = false) * fontSize / k
            Align.Center -> x - unitWidth(s, kerning = false) * fontSize / k / 2
        }
        val key = if (bold) "F2" else "F1"
        out("BT\n/$key ${jsNum(fontSize)} Tf\n${hpf(fontSize * 1.15)} TL\n$textColor\n${hpf(left * k)} ${hpf(pageHeight - y * k)} Td\n(${escape(s)}) Tj\nET")
    }

    fun getTextWidth(s: String): Double = unitWidth(s, kerning = true) * fontSize / k

    // ---------- Text measuring and wrapping (jsPDF's split_text_to_size plugin) ----------

    private fun charWidths(s: String, kerning: Boolean = true): DoubleArray {
        val m = if (bold) BOLD else NORMAL
        var prior = 0
        return DoubleArray(s.length) { i ->
            val c = s[i].code
            val kern = if (kerning) m.kerning[c]?.get(prior)?.let { it / -100.0 } ?: 0.0 else 0.0
            prior = c
            (m.widths[c]?.takeIf { it != 0 } ?: m.default) / 100.0 + kern
        }
    }

    private fun sum(a: DoubleArray, from: Int = 0): Double { var t = 0.0; for (i in from until a.size) t += a[i]; return t }
    private fun unitWidth(s: String, kerning: Boolean) = sum(charWidths(s, kerning))

    /** The text in lines that fit the width (in mm) at the current font and size. */
    fun splitTextToSize(text: String, maxlen: Double): List<String> {
        val max = 1.0 * k * maxlen / fontSize
        return text.split(Regex("\\r?\\n")).flatMap { paragraph(it, max) }
    }

    private fun paragraph(text: String, maxlen: Double): List<String> {
        var line = mutableListOf<String?>()
        val lines = mutableListOf(line)
        var lineLength = 0.0
        var separator = 0.0
        val space = charWidths(" ")[0]
        for (word in text.split(" ")) {
            val widths = charWidths(word)
            var current = sum(widths)
            if (lineLength + separator + current > maxlen) {
                if (current > maxlen) {
                    // a word longer than the line (a long code, for example) is chopped to size, without a hyphen
                    val tmp = splitLongWord(word, widths, maxlen - (lineLength + separator), maxlen)
                    line += tmp.removeFirstOrNull()
                    line = mutableListOf(tmp.removeLastOrNull())
                    while (tmp.isNotEmpty()) lines += mutableListOf<String?>(tmp.removeAt(0))
                    current = sum(widths, word.length - (line[0]?.takeIf { it.isNotEmpty() }?.length ?: 0))
                } else line = mutableListOf(word)
                lines += line
                lineLength = current + 0
                separator = space
            } else {
                line += word
                lineLength += separator + current
                separator = space
            }
        }
        return lines.map { l -> l.joinToString(" ") { it ?: "" } }
    }

    private fun splitLongWord(word: String, widths: DoubleArray, firstLineMax: Double, max: Double): MutableList<String> {
        val answer = mutableListOf<String>()
        var i = 0
        var working = 0.0
        while (i != word.length && working + widths[i] < firstLineMax) { working += widths[i]; i++ }
        answer += word.substring(0, i)
        var start = i
        working = 0.0
        while (i != word.length) {
            if (working + widths[i] > max) { answer += word.substring(start, i); working = 0.0; start = i }
            working += widths[i]
            i++
        }
        if (start != i) answer += word.substring(start, i)
        return answer
    }

    // ---------- The file ----------

    /** The whole PDF file. */
    fun bytes(): ByteArray {
        val buf = ByteArrayOutputStream()
        val offsets = sortedMapOf<Int, Int>()
        fun w(s: String) = buf.write(s.toByteArray(Charsets.ISO_8859_1))
        fun obj(n: Int, body: String) { offsets[n] = buf.size(); w("$n 0 obj\n$body\nendobj\n") }
        w("%PDF-1.3\n%ºß¬à\n")
        // 1 pages, 2 resources, 3 and 4 the fonts, then each page and its contents
        val kids = pageList.indices.map { 5 + 2 * it }
        pages.forEachIndexed { i, content ->
            val n = 5 + 2 * i
            obj(n, "<</Type /Page\n/Parent 1 0 R\n/Resources 2 0 R\n/MediaBox [0 0 595.2799999999999727 841.8899999999999864]\n/Contents ${n + 1} 0 R\n>>")
            val bytes = content.toByteArray(Charsets.ISO_8859_1)
            obj(n + 1, "<<\n/Length ${bytes.size}\n>>\nstream\n$content\nendstream")
        }
        obj(1, "<</Type /Pages\n/Kids [${kids.joinToString("") { "$it 0 R " }}]\n/Count ${pageList.size}\n>>")
        obj(3, "<<\n/Type /Font\n/BaseFont /Helvetica\n/Subtype /Type1\n/Encoding /WinAnsiEncoding\n/FirstChar 32\n/LastChar 255\n>>")
        obj(4, "<<\n/Type /Font\n/BaseFont /Helvetica-Bold\n/Subtype /Type1\n/Encoding /WinAnsiEncoding\n/FirstChar 32\n/LastChar 255\n>>")
        obj(2, "<<\n/ProcSet [/PDF /Text /ImageB /ImageC /ImageI]\n/Font <<\n/F1 3 0 R\n/F2 4 0 R\n>>\n/XObject <<\n>>\n>>")
        val catalog = 5 + 2 * pageList.size
        obj(catalog, "<<\n/Type /Catalog\n/Pages 1 0 R\n/OpenAction [5 0 R /FitH null]\n/PageLayout /OneColumn\n>>")
        val info = catalog + 1
        obj(info, "<<\n/Producer (HSW Orders)\n>>")
        val xref = buf.size()
        w("xref\n0 ${info + 1}\n0000000000 65535 f \n")
        for (n in 1..info) w(offsets.getValue(n).toString().padStart(10, '0') + " 00000 n \n")
        w("trailer\n<<\n/Size ${info + 1}\n/Root $catalog 0 R\n/Info $info 0 R\n>>\nstartxref\n$xref\n%%EOF")
        return buf.toByteArray()
    }

    private class Metrics(widths: String, kerning: String) {
        val widths: Map<Int, Int> = widths.split(',').associate { p -> p.split(':').let { it[0].toInt() to it[1].toInt() } }
        val default = this.widths[0] ?: 100
        val kerning: Map<Int, Map<Int, Int>> = kerning.split(';').associate { e ->
            val (c, pairs) = e.split('=')
            c.toInt() to pairs.split(',').associate { p -> p.split(':').let { it[0].toInt() to it[1].toInt() } }
        }
    }

    private companion object {
        val NORMAL = Metrics(HelveticaMetrics.NORMAL_WIDTHS, HelveticaMetrics.NORMAL_KERNING)
        val BOLD = Metrics(HelveticaMetrics.BOLD_WIDTHS, HelveticaMetrics.BOLD_KERNING)
        val WIN_ANSI: Map<Int, Int> = HelveticaMetrics.WIN_ANSI.split(',').associate { p -> p.split(':').let { it[0].toInt() to it[1].toInt() } }

        /** jsPDF's number format: toFixed(16) without trailing zeros. */
        fun hpf(n: Double) = jsFixed(n, 16).trimEnd('0')
        fun fixed(n: Double, digits: Int) = jsFixed(n, digits).trimEnd('0')

        fun color(c: Rgb, precision: Int, gray: String, rgb: String) =
            if (c.r == c.g && c.g == c.b) "${fixed(c.r / 255.0, precision)} $gray"
            else "${fixed(c.r / 255.0, precision)} ${fixed(c.g / 255.0, precision)} ${fixed(c.b / 255.0, precision)} $rgb"

        /** To WinAnsiEncoding, as jsPDF's to8bitStream: a text with a character it cannot encode goes out as two bytes a character. Then ( ) \ are escaped. */
        fun escape(s: String): String {
            val tabbed = s.replace("\t", " ".repeat(8))
            val mapped = tabbed.map { ch -> WIN_ANSI[ch.code]?.toChar() ?: ch }.joinToString("")
            val eight = if (mapped.any { it.code > 255 }) mapped.flatMap { listOf((it.code shr 8).toChar(), (it.code and 0xFF).toChar()) }.joinToString("") else mapped
            return eight.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        }
    }
}
