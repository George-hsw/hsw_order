import { jsPDF } from 'jspdf'

/**
 * Price labels printed on A4 sheets, in the sizes of the two Excel templates
 * (HSWC_Master_label.xlsx and Howards_Clearance_Labels.xlsx). Prices are RRP including GST.
 */
export type BuiltinId = 'shelf' | 'hook' | 'clearance' | 'strip'
/** A standard design, or a custom label type ("c:" and its id): one of the standard designs at another size. */
export type TemplateId = BuiltinId | `c:${string}`

export interface Template {
  id: TemplateId
  name: string
  hint: string
  w: number // mm
  h: number
  cols: number
  rows: number
  clearance: boolean // shows a discount, so each label needs a Discount %
  base?: BuiltinId // a custom type: the standard design it is drawn with
  custom?: boolean
}

export const TEMPLATES: Template[] = [
  { id: 'shelf', name: 'Shelf strip', hint: '58 × 25 mm', w: 58, h: 25, cols: 3, rows: 11, clearance: false },
  { id: 'hook', name: 'Hook', hint: '45 × 30 mm', w: 45, h: 30, cols: 4, rows: 9, clearance: false },
  { id: 'clearance', name: 'Clearance', hint: '52 × 74 mm', w: 52, h: 74, cols: 3, rows: 3, clearance: true },
  { id: 'strip', name: 'Clearance strip', hint: '70 × 28 mm', w: 70, h: 28, cols: 2, rows: 9, clearance: true },
]
let customTypes: Template[] = []
/** The custom types the screen has loaded for the store, so a type's id can be turned into its size anywhere (printing, the history). */
export const setCustomTemplates = (list: Template[]) => { customTypes = list }
export const templateOf = (id: TemplateId): Template => TEMPLATES.find((t) => t.id === id) ?? customTypes.find((t) => t.id === id) ?? TEMPLATES[0]
export const perSheet = (t: Template) => t.cols * t.rows

/** One line in the print queue: an item and how many labels of it. */
export interface QueueItem {
  code: string
  description: string
  price: number | null // RRP including GST (the "was" price on a clearance label)
  barcode?: string
  qty: number
  discount: string // raw input, 0-100, clearance labels only
}

export const MAX_QTY = 99

/** A print kept in the history: what was printed and how, so it can be changed or printed again. */
export interface LabelJob {
  id: string
  store_id: string
  template: TemplateId
  start_at: number
  barcode: boolean
  teal: boolean
  lines: QueueItem[]
  label_count: number
  printed_by: string
  printed_at: string
}
export type LabelJobInput = Omit<LabelJob, 'id' | 'printed_by' | 'printed_at'> & { id?: string }

/** The discount as a number between 0 and 100, or null when it is blank or not a number. */
export function discountOf(raw: string): number | null {
  const t = raw.trim().replace('%', '')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null
}

/** The clearance price: was × (1 − discount), to the cent. */
export const nowPrice = (was: number, discountPct: number) => Math.round(was * (1 - discountPct / 100) * 100) / 100

/** How this device prints. The labels waiting are the store's, shared by every device; these choices stay with the device and its printer. */
export interface LabelSettings { template: TemplateId; startAt: number; barcode: boolean; teal: boolean; defaultDiscount: string }
const SETTINGS_KEY = 'hsw-label-settings'
const OLD_KEY = 'hsw-label-queue' // before the queue was shared, the labels waiting and the settings were kept together here
const read = (key: string): Record<string, unknown> | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null } }
export function loadSettings(): LabelSettings {
  const raw = (read(SETTINGS_KEY) ?? read(OLD_KEY) ?? {}) as Partial<LabelSettings>
  return { template: raw.template ?? 'shelf', startAt: raw.startAt ?? 1, barcode: !!raw.barcode, teal: !!raw.teal, defaultDiscount: raw.defaultDiscount ?? '' }
}
export function saveSettings(s: LabelSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)) } catch { /* ignore */ }
}
/** Labels still waiting on this device from before the queue was shared. They are moved to the store's queue once. */
export function deviceQueue(): QueueItem[] {
  const q = read(OLD_KEY)?.queue
  return Array.isArray(q) ? (q as QueueItem[]) : []
}
/** Keeps only what has still to be moved. */
export function keepDeviceQueue(queue: QueueItem[]) {
  try { localStorage.setItem(OLD_KEY, JSON.stringify({ ...read(OLD_KEY), queue })) } catch { /* ignore */ }
}

/** The queue with more labels of an item: added to its line if it is already waiting, otherwise a new line at the end. The database's queue_label does the same. */
export function addToQueue(queue: QueueItem[], item: Omit<QueueItem, 'qty' | 'discount'>, qty: number): QueueItem[] {
  return queue.some((i) => i.code === item.code)
    ? queue.map((i) => (i.code === item.code ? { ...i, qty: Math.min(MAX_QTY, i.qty + qty) } : i))
    : [...queue, { ...item, qty: Math.min(MAX_QTY, qty), discount: '' }]
}

/** The queue once these quantities have been printed or cleared. Anything added since (from another device) stays. */
export function takeFromQueue(queue: QueueItem[], taken: { code: string; qty: number }[]): QueueItem[] {
  const by = new Map<string, number>()
  for (const t of taken) by.set(t.code, (by.get(t.code) ?? 0) + t.qty)
  return queue.flatMap((i) => {
    const n = by.get(i.code)
    if (n === undefined) return [i]
    return i.qty > n ? [{ ...i, qty: i.qty - n }] : []
  })
}

/** What stops an item from being printed on this template (empty when it is fine). */
export function problemOf(i: QueueItem, t: Template): string {
  if (i.price === null || i.price <= 0) return 'No price'
  if (t.clearance && discountOf(i.discount) === null) return 'Add a discount %'
  return ''
}

export const labelCount = (queue: QueueItem[]) => queue.reduce((n, i) => n + i.qty, 0)

export interface SheetState {
  total: number // labels in the queue
  perSheet: number
  sheets: number // sheets needed, counting a part-filled one
  onLast: number // labels on the last sheet (perSheet when it is full)
  spaceLeft: number // empty spaces on the last sheet
  fullSheets: number
}

/** How the queue fills the sheets. startAt (1-based) leaves the first spaces on the first sheet empty, for a sheet already part used. */
export function sheetState(total: number, per: number, startAt = 1): SheetState {
  const skip = Math.min(Math.max(startAt, 1), per) - 1
  const used = total + skip
  const sheets = used === 0 ? 0 : Math.ceil(used / per)
  const onLast = used === 0 ? 0 : used - (sheets - 1) * per
  return { total, perSheet: per, sheets, onLast, spaceLeft: sheets === 0 ? 0 : per - onLast, fullSheets: Math.floor(used / per) }
}

/** The queue as one label per copy, in order. */
export const expand = (queue: QueueItem[]): QueueItem[] => queue.flatMap((i) => Array.from({ length: i.qty }, () => i))

/** The labels that fill whole sheets only, leaving the rest in the queue. */
export function splitFull(queue: QueueItem[], per: number, startAt = 1): { print: QueueItem[]; keep: QueueItem[] } {
  const all = expand(queue)
  const room = Math.floor((all.length + Math.min(Math.max(startAt, 1), per) - 1) / per) * per - (Math.min(Math.max(startAt, 1), per) - 1)
  return { print: all.slice(0, Math.max(0, room)), keep: all.slice(Math.max(0, room)) }
}

/** Turns one-per-copy labels back into queue lines. */
export function regroup(labels: QueueItem[]): QueueItem[] {
  const out: QueueItem[] = []
  for (const l of labels) {
    const last = out[out.length - 1]
    if (last && last.code === l.code && last.discount === l.discount) last.qty++
    else out.push({ ...l, qty: 1 })
  }
  return out
}

// The label colours are those of the printed templates (they are not screen colours), read from the two Excel files' fills:
// teal 176A72 on a shelf or hook label when Teal is chosen; on a clearance label the whole label is yellow FFD100, its band
// and block charcoal 1A1A1A, and its text 1A1A1A (yellow on the charcoal).
type RGB = [number, number, number]
const TEAL: RGB = [23, 106, 114]
const CHARCOAL: RGB = [26, 26, 26]
const YELLOW: RGB = [255, 209, 0]
const INK: RGB = [0, 0, 0]
const DARK: RGB = [26, 26, 26]
const WHITE: RGB = [255, 255, 255]
const GREY: RGB = [150, 150, 150]
const aud = (n: number) => `$${n.toFixed(2).replace(/\.00$/, '')}`
const PAD = 1.8

export interface PrintOptions {
  startAt: number // 1-based position of the first label on the first sheet
  barcode: boolean // print the barcode number as small text (shelf and hook)
  teal: boolean // a teal band instead of white (shelf and hook)
}

export function buildLabelsPdf(labels: QueueItem[], t: Template, o: PrintOptions): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const per = perSheet(t)
  const left = (210 - t.cols * t.w) / 2
  const top = (297 - t.rows * t.h) / 2
  const skip = Math.min(Math.max(o.startAt, 1), per) - 1
  const slots = skip + labels.length
  const pages = Math.max(1, Math.ceil(slots / per))
  for (let p = 0; p < pages; p++) {
    if (p > 0) doc.addPage()
    for (let n = 0; n < per; n++) {
      const idx = p * per + n - skip
      const x = left + (n % t.cols) * t.w
      const y = top + Math.floor(n / t.cols) * t.h
      doc.setDrawColor(...GREY).setLineWidth(0.1).setLineDashPattern([0.8, 0.8], 0).rect(x, y, t.w, t.h).setLineDashPattern([], 0) // a faint cut line
      if (idx >= 0 && idx < labels.length) {
        if (t.custom && t.base) {
          drawScaled(doc, t.base, { x, y, w: t.w, h: t.h }, labels[idx], o)
          doc.setDrawColor(...GREY).setLineWidth(0.1).setLineDashPattern([0.8, 0.8], 0).rect(x, y, t.w, t.h).setLineDashPattern([], 0) // the cut line again, over any fill
        } else drawLabel(doc, t, x, y, labels[idx], o)
      }
    }
  }
  return doc
}

function words(doc: jsPDF, s: string, w: number, size: number, bold: boolean, maxLines: number): string[] {
  doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size)
  const lines: string[] = doc.splitTextToSize(s.trim(), w)
  if (lines.length <= maxLines) return lines
  const cut = lines.slice(0, maxLines)
  cut[maxLines - 1] = cut[maxLines - 1].replace(/.{0,2}$/, '…')
  return cut
}

export function drawLabel(doc: jsPDF, t: Template, x: number, y: number, l: QueueItem, o: PrintOptions) {
  const put = (s: string, px: number, py: number, size: number, bold: boolean, color: RGB, align: 'left' | 'right' | 'center' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color)
    doc.text(s, px, py, { align })
  }
  const was = l.price ?? 0
  const iw = t.w - 2 * PAD

  if (t.id === 'shelf' || t.id === 'hook') {
    const hook = t.id === 'hook'
    const ink = o.teal ? WHITE : INK
    if (o.teal) doc.setFillColor(...TEAL).rect(x, y, t.w, t.h, 'F')
    doc.setDrawColor(...GREY).setLineWidth(0.1).setLineDashPattern([0.8, 0.8], 0).rect(x, y, t.w, t.h).setLineDashPattern([], 0)
    const lines = words(doc, l.description, iw, hook ? 8 : 8, true, 2)
    lines.forEach((s, i) => put(s, x + PAD, y + PAD + 3 + i * 3.4, hook ? 8 : 8, true, ink))
    put(aud(was), x + PAD, y + t.h - PAD - (o.barcode ? 3 : 1.5), hook ? 22 : 26, true, ink)
    put(l.code, x + t.w - PAD, y + t.h - PAD - (o.barcode ? 3 : 1.5), 8, true, ink, 'right')
    if (o.barcode && l.barcode) put(l.barcode, x + t.w - PAD, y + t.h - PAD + 0.6, 6, false, ink, 'right')
    return
  }

  const disc = discountOf(l.discount) ?? 0
  const now = nowPrice(was, disc)
  const pct = `${Number.isInteger(disc) ? disc : disc.toFixed(1)}%`
  const cut = () => doc.setDrawColor(...GREY).setLineWidth(0.1).setLineDashPattern([0.8, 0.8], 0).rect(x, y, t.w, t.h).setLineDashPattern([], 0)
  doc.setFillColor(...YELLOW).rect(x, y, t.w, t.h, 'F') // the yellow background of the whole label
  cut()
  if (t.id === 'clearance') {
    doc.setFillColor(...CHARCOAL).rect(x, y, t.w, 14, 'F')
    put('CLEARANCE', x + t.w / 2, y + 9.5, 17, true, YELLOW, 'center')
    put(`${pct} OFF`, x + t.w / 2, y + 28, 26, true, DARK, 'center')
    put('Was', x + PAD + 2, y + 38, 11, false, DARK)
    const wasText = aud(was)
    put(wasText, x + t.w - PAD - 2, y + 38, 12, false, DARK, 'right')
    const tw = doc.getTextWidth(wasText)
    doc.setDrawColor(...DARK).setLineWidth(0.35).line(x + t.w - PAD - 2 - tw, y + 37, x + t.w - PAD - 2, y + 37) // struck through
    put('NOW', x + PAD + 2, y + 50, 13, true, DARK)
    put(aud(now), x + t.w - PAD - 2, y + 51, 28, true, DARK, 'right')
    words(doc, l.description, iw, 10, false, 2).forEach((s, i) => put(s, x + t.w / 2, y + 59 + i * 4.2, 10, false, DARK, 'center'))
    put(`While stocks last · ${l.code}`, x + t.w / 2, y + t.h - 3, 7.5, false, DARK, 'center')
    return
  }

  // clearance strip: a charcoal block on the left with the discount, the details on the right
  const bw = 20
  doc.setFillColor(...CHARCOAL).rect(x, y, bw, t.h, 'F')
  put('CLEARANCE', x + bw / 2, y + 6, 6.5, true, YELLOW, 'center')
  put(pct, x + bw / 2, y + 17, 20, true, YELLOW, 'center')
  put('OFF', x + bw / 2, y + 23, 8, true, YELLOW, 'center')
  const rx = x + bw + PAD
  const rw = t.w - bw - 2 * PAD
  words(doc, l.description, rw, 8.5, true, 2).forEach((s, i) => put(s, rx, y + 5.5 + i * 3.6, 8.5, true, DARK))
  const wasText = aud(was)
  put(wasText, rx, y + 15.5, 10, false, DARK)
  const tw = doc.getTextWidth(wasText)
  doc.setDrawColor(...DARK).setLineWidth(0.3).line(rx, y + 14.6, rx + tw, y + 14.6)
  put(aud(now), x + t.w - PAD, y + 21.5, 20, true, DARK, 'right')
  put(`${l.code} · While stocks last`, rx, y + t.h - 2.2, 6.5, false, DARK)
}

// ---------- Custom label types: one of the four standard designs at another size ----------
export interface LabelTypeRow { id: string; store_id: string | null; name: string; base: BuiltinId; w: number; h: number; cols: number; rows: number }
export interface LabelTypeInput { store_id: string | null; name: string; base: BuiltinId; w: number; h: number; cols: number; rows: number }

/** A saved custom type as a template. Its id is "c:" and the row's id, which is what a kept print stores. The design (and so the discount rule) is its base design's. */
export const customTemplate = (r: LabelTypeRow): Template => ({
  id: `c:${r.id}`, name: r.name, hint: `${r.w} × ${r.h} mm`, w: Number(r.w), h: Number(r.h), cols: Number(r.cols), rows: Number(r.rows),
  clearance: templateOf(r.base).clearance, base: r.base, custom: true,
})

/**
 * Draws a standard design at another size. The design is drawn exactly as it is at its standard size, then scaled evenly to fit the cell and centred in it,
 * so a custom label is the same label (same layout, colours and price rule), only smaller or larger. Nothing about the design is changed.
 */
export function drawScaled(doc: jsPDF, base: BuiltinId, cell: { x: number; y: number; w: number; h: number }, l: QueueItem, o: PrintOptions) {
  const ref = templateOf(base)
  const s = Math.min(cell.w / ref.w, cell.h / ref.h)
  const ox = cell.x + (cell.w - ref.w * s) / 2, oy = cell.y + (cell.h - ref.h * s) / 2
  const X = (v: number) => ox + v * s, Y = (v: number) => oy + v * s
  const whole = (x: number, y: number, w: number, h: number) => x === 0 && y === 0 && w === ref.w && h === ref.h
  type Args<K extends keyof jsPDF> = Parameters<jsPDF[K] extends (...a: infer A) => unknown ? (...a: A) => void : never>
  // A stand-in for the page that the unchanged drawing code draws on: it moves and scales every position, size, font and line.
  const pen = {
    setFont: (...a: Args<'setFont'>) => { doc.setFont(...a); return pen },
    setFontSize: (v: number) => { doc.setFontSize(v * s); return pen },
    setTextColor: (...a: [number, number, number]) => { doc.setTextColor(...a); return pen },
    setFillColor: (...a: [number, number, number]) => { doc.setFillColor(...a); return pen },
    setDrawColor: (...a: [number, number, number]) => { doc.setDrawColor(...a); return pen },
    setLineWidth: (v: number) => { doc.setLineWidth(v * s); return pen },
    setLineDashPattern: (a: number[], p: number) => { doc.setLineDashPattern(a.map((v) => v * s), p * s); return pen },
    text: (str: string, x: number, y: number, opts?: { align?: 'left' | 'right' | 'center' }) => { doc.text(str, X(x), Y(y), opts); return pen },
    // The whole-label fill covers the real cell (the design may not be the cell's shape); the whole-label outline is the cut line, drawn by the caller.
    rect: (x: number, y: number, w: number, h: number, style?: string) => { if (whole(x, y, w, h)) { if (style === 'F') doc.rect(cell.x, cell.y, cell.w, cell.h, 'F'); return pen } doc.rect(X(x), Y(y), w * s, h * s, style); return pen },
    line: (x1: number, y1: number, x2: number, y2: number) => { doc.line(X(x1), Y(y1), X(x2), Y(y2)); return pen },
    getTextWidth: (str: string) => doc.getTextWidth(str) / s,
    splitTextToSize: (str: string, w: number) => doc.splitTextToSize(str, w * s),
  }
  drawLabel(pen as unknown as jsPDF, ref, 0, 0, l, o)
}
