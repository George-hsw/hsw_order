package au.com.hsw.orders.data

import android.content.Context
import au.com.hsw.orders.domain.DocKind
import au.com.hsw.orders.domain.PdfItem
import au.com.hsw.orders.domain.decodeUtf8
import au.com.hsw.orders.domain.docKind
import au.com.hsw.orders.domain.docxText
import au.com.hsw.orders.domain.joinPdfItems
import au.com.hsw.orders.domain.tidy
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import com.tom_roush.pdfbox.text.TextPosition

/**
 * Reads a Word, PDF, text or Markdown file into plain text on the phone, so a procedure can be added without saving it as text first (the web's
 * readDoc.ts). The file never leaves the phone: only the text that comes out is sent, and only when the admin presses Add.
 */
object DocFile {
    fun read(context: Context, name: String, mime: String, bytes: ByteArray): String = when (docKind(name, mime)) {
        DocKind.Text -> decodeUtf8(bytes).first
        DocKind.Docx -> docxText(bytes)
        DocKind.Pdf -> pdfText(context, bytes)
        null -> throw IllegalArgumentException("Upload a Word (.docx), PDF, text or Markdown file.")
    }

    /** Each page's words with their heights, joined into lines as the web joins pdf.js's pieces. */
    private fun pdfText(context: Context, bytes: ByteArray): String {
        PDFBoxResourceLoader.init(context.applicationContext)
        PDDocument.load(bytes).use { doc ->
            val pages = (1..doc.numberOfPages).map { n ->
                val items = ArrayList<PdfItem>()
                val stripper = object : PDFTextStripper() {
                    override fun writeString(text: String?, textPositions: MutableList<TextPosition>?) {
                        val first = textPositions?.firstOrNull()
                        items += PdfItem(text.orEmpty(), first?.yDirAdj?.toDouble() ?: 0.0, first?.heightDir?.toDouble()?.takeIf { it > 0 } ?: 10.0, false)
                    }
                    override fun writeLineSeparator() { items.lastOrNull()?.let { items[items.size - 1] = it.copy(eol = true) } }
                    override fun writeWordSeparator() {}
                }
                stripper.startPage = n; stripper.endPage = n
                stripper.getText(doc)
                joinPdfItems(items)
            }
            return tidy(pages.joinToString("\n\n"))
        }
    }
}
