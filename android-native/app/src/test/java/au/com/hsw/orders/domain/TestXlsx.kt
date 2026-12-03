package au.com.hsw.orders.domain

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

// The web app's src/lib/testXlsx.ts: a tiny .xlsx in memory, for tests only, with several sheets and hidden ones. Real report files are never
// copied into the project: tests use made-up workbooks shaped like the reports.

data class TestSheet(val name: String, val rows: List<List<Any?>>, val hidden: Boolean = false)

private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
private fun colName(i0: Int): String { var s = ""; var i = i0 + 1; while (i > 0) { val m = (i - 1) % 26; s = ('A' + m) + s; i = (i - 1) / 26 }; return s }

/** Files into a zip, in order. */
fun zipOf(files: Map<String, String>): ByteArray {
    val out = ByteArrayOutputStream()
    ZipOutputStream(out).use { zip -> files.forEach { (n, t) -> zip.putNextEntry(ZipEntry(n)); zip.write(t.toByteArray()); zip.closeEntry() } }
    return out.toByteArray()
}

fun makeXlsx(sheets: List<TestSheet>): ByteArray {
    val files = linkedMapOf(
        "[Content_Types].xml" to "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>",
        "xl/workbook.xml" to "<?xml version=\"1.0\"?><workbook xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>" +
            sheets.mapIndexed { i, s -> "<sheet name=\"${esc(s.name)}\" sheetId=\"${i + 1}\"${if (s.hidden) " state=\"hidden\"" else ""} r:id=\"rId${i + 1}\"/>" }.joinToString("") + "</sheets></workbook>",
        "xl/_rels/workbook.xml.rels" to "<?xml version=\"1.0\"?><Relationships>" +
            sheets.indices.joinToString("") { i -> "<Relationship Id=\"rId${i + 1}\" Type=\"worksheet\" Target=\"worksheets/sheet${i + 1}.xml\"/>" } + "</Relationships>",
    )
    sheets.forEachIndexed { i, s ->
        val body = s.rows.mapIndexed { r, row ->
            val cells = row.mapIndexed { c, v ->
                if (v == null || v == "") "" else {
                    val ref = "${colName(c)}${r + 1}"
                    if (v is Number) "<c r=\"$ref\"><v>${jsNum(v.toDouble())}</v></c>" else "<c r=\"$ref\" t=\"inlineStr\"><is><t>${esc(v.toString())}</t></is></c>"
                }
            }.joinToString("")
            "<row r=\"${r + 1}\">$cells</row>"
        }.joinToString("")
        files["xl/worksheets/sheet${i + 1}.xml"] = "<?xml version=\"1.0\"?><worksheet><sheetData>$body</sheetData></worksheet>"
    }
    return zipOf(files)
}

/** A row of cells; null is an empty cell. */
fun row(vararg v: Any?): List<Any?> = v.toList()
