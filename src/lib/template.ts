// Blank Excel templates for the screens that take an uploaded sheet. Each is one sheet with the headings that screen reads, the first
// column set to Text so Excel keeps item numbers as typed (00123 stays 00123), and the given example rows.
import { strToU8, zipSync } from 'fflate'
import { saveOrShare } from './native'

export interface Template { file: string; head: string[]; rows?: (string | number)[][] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const col = (i: number) => String.fromCharCode(65 + i) // templates have at most a few columns

/** The .xlsx bytes of a one-sheet workbook. */
export function templateXlsx(t: Template): Uint8Array {
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const rows = [t.head, ...(t.rows ?? [])].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = `${col(c)}${r + 1}`, style = r === 0 ? ' s="2"' : c === 0 ? ' s="1"' : ''
    return typeof v === 'number' ? `<c r="${ref}"${style}><v>${v}</v></c>` : `<c r="${ref}"${style} t="inlineStr"><is><t>${esc(v)}</t></is></c>`
  }).join('')}</row>`).join('')
  const cols = t.head.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(14, h.length + 4)}" customWidth="1"${i === 0 ? ' style="1"' : ''}/>`).join('')
  return zipSync({
    '[Content_Types].xml': strToU8(`${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${xml}<workbook ${ns} xmlns:r="${rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    // Styles: 0 normal, 1 text (number format 49 is "@"), 2 bold text for the headings.
    'xl/styles.xml': strToU8(`${xml}<styleSheet ${ns}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`),
    'xl/worksheets/sheet1.xml': strToU8(`${xml}<worksheet ${ns}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`),
  })
}

/** Gives the user the template: a download in a browser, the share sheet in the Android app. */
export function downloadTemplate(t: Template) {
  return saveOrShare(new Blob([templateXlsx(t) as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), t.file)
}

/** Send items to stores, and store closings: item number and quantity, description optional. */
export const STOCK_TEMPLATE: Template = { file: 'stock-sheet-template.xlsx', head: ['Item No', 'Description', 'Quantity'] }
/** Price update labels: item numbers only. */
export const LABELS_TEMPLATE: Template = { file: 'price-labels-template.xlsx', head: ['Item No'] }
/** Product sizes, in millimetres. Stackable is Y or N. */
export const SIZES_TEMPLATE: Template = { file: 'product-sizes-template.xlsx', head: ['Item No', 'Width (mm)', 'Depth (mm)', 'Height (mm)', 'Stackable'] }
