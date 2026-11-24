// Reads a spreadsheet of product sizes (item code, width, depth, height) into rows for ai_item_sizes. Pure: it only reads and checks. The screen
// shows what it found, lets the person fix the unit, and saves only after a confirm. Nothing is guessed silently: a missing unit is a warning,
// a size that looks wrong for its unit is an error that keeps the row out.
import { num, text, type Row } from '../xlsx'

export type Unit = 'mm' | 'cm' | 'm'
export interface SizeLine { code: string; width_mm: number; depth_mm: number; height_mm: number; stackable: boolean; row: number }
export interface SizeProblem { row: number; code: string; why: string; severity: 'error' | 'warn' }
export interface SizeParse {
  headerRow: number // zero-based index of the header row, or -1 when none was found
  unit: Unit
  unitStated: boolean // the file said which unit it uses (a header like "Width (cm)" or a Unit column)
  lines: SizeLine[]
  problems: SizeProblem[]
  dataRows: number
}

const norm = (s: string) => s.toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()
const CODE = ['item no', 'item no.', 'no.', 'item code', 'code', 'sku', 'item number', 'product code', 'item']
const W = ['width', 'w', 'item width', 'product width']
const D = ['depth', 'd', 'length', 'l', 'item depth', 'item length', 'product depth', 'deep']
const H = ['height', 'h', 'item height', 'product height', 'high']
const DIMS = ['dimensions', 'dimension', 'size', 'dims', 'l x w x h', 'w x d x h', 'lwh', 'wdh']
const STACK = ['stackable', 'can stack', 'stack', 'stackable?']
const UNIT = ['unit', 'units', 'uom', 'dimension unit']

/** Index of the first header cell that equals an alias, ignoring a trailing unit such as "(mm)" or " cm". */
function find(header: Row, aliases: string[]): number {
  const want = new Set(aliases)
  for (let i = 0; i < header.length; i++) {
    const h = norm(text(header[i])).replace(/\b(mm|cm|m|millimetres|centimetres|metres|inches|in)\b/g, '').replace(/\s+/g, ' ').trim()
    if (want.has(h)) return i
  }
  return -1
}
const unitOfHeader = (cell: string): Unit | null => {
  const t = norm(cell)
  if (/\b(mm|millimet)/.test(t)) return 'mm'
  if (/\b(cm|centimet)/.test(t)) return 'cm'
  if (/(^|\s)(m|metres|meters)($|\s)/.test(t)) return 'm'
  return null
}
const unitWord = (v: string): Unit | null => ({ mm: 'mm', millimetres: 'mm', millimeters: 'mm', cm: 'cm', centimetres: 'cm', centimeters: 'cm', m: 'm', metres: 'm', meters: 'm' } as Record<string, Unit>)[v.toLowerCase().trim()] ?? null
const FACTOR: Record<Unit, number> = { mm: 1, cm: 10, m: 1000 }

const yes = (v: string) => /^(y|yes|true|1|x|stackable)$/i.test(v.trim())
const parseDims = (v: string): number[] => (v.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')))

export interface SizeOptions { unit?: Unit | 'auto' }

export function parseSizes(rows: Row[], opts: SizeOptions = {}): SizeParse {
  const none: SizeParse = { headerRow: -1, unit: 'mm', unitStated: false, lines: [], problems: [], dataRows: 0 }
  // The header is the first of the top 30 rows that has an item code column and either width+depth+height or a combined size column.
  let hr = -1, c = { code: -1, w: -1, d: -1, h: -1, dims: -1, stack: -1, unit: -1 }
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const row = rows[r] ?? []
    const t = { code: find(row, CODE), w: find(row, W), d: find(row, D), h: find(row, H), dims: find(row, DIMS), stack: find(row, STACK), unit: find(row, UNIT) }
    if (t.code >= 0 && ((t.w >= 0 && t.d >= 0 && t.h >= 0) || t.dims >= 0)) { hr = r; c = t; break }
  }
  if (hr < 0) return none
  const header = rows[hr] ?? []

  // Unit: the person's choice, else what the header or a Unit column says, else millimetres with a warning.
  let unit: Unit = 'mm', unitStated = false
  if (opts.unit && opts.unit !== 'auto') { unit = opts.unit; unitStated = true }
  else {
    const fromHeader = [c.w, c.d, c.h, c.dims].filter((i) => i >= 0).map((i) => unitOfHeader(text(header[i]))).find((u) => u)
    const fromColumn = c.unit >= 0 ? unitWord(text((rows.slice(hr + 1).find((r) => text(r?.[c.unit])) ?? [])[c.unit])) : null
    const found = fromHeader ?? fromColumn
    if (found) { unit = found; unitStated = true }
  }
  const k = FACTOR[unit]

  const lines: SizeLine[] = [], problems: SizeProblem[] = []
  const seen = new Map<string, SizeLine>()
  let dataRows = 0
  for (let r = hr + 1; r < rows.length; r++) {
    const row = rows[r]
    if (!row) continue
    const code = text(row[c.code]).toUpperCase()
    const sheetRow = r + 1
    if (!code) continue
    if (/^(grand\s+|sub\s*)?totals?\b/i.test(code)) continue
    dataRows++
    let dims: number[]
    if (c.w >= 0 && c.d >= 0 && c.h >= 0) dims = [num(row[c.w], NaN), num(row[c.d], NaN), num(row[c.h], NaN)]
    else dims = parseDims(text(row[c.dims]))
    if (dims.length !== 3 || dims.some((n) => !Number.isFinite(n))) { problems.push({ row: sheetRow, code, why: 'needs a width, depth and height as numbers', severity: 'error' }); continue }
    if (dims.some((n) => n <= 0)) { problems.push({ row: sheetRow, code, why: 'a size is zero or negative', severity: 'error' }); continue }
    const mm = dims.map((n) => Math.round(n * k))
    if (mm.some((n) => n > 6000)) { problems.push({ row: sheetRow, code, why: `${mm.find((n) => n > 6000)} mm is too big for one product: is the unit really ${unit}?`, severity: 'error' }); continue }
    if (mm.some((n) => n < 5)) { problems.push({ row: sheetRow, code, why: `${mm.find((n) => n < 5)} mm is too small: is the unit really ${unit}?`, severity: 'error' }); continue }
    const line: SizeLine = { code, width_mm: mm[0], depth_mm: mm[1], height_mm: mm[2], stackable: c.stack >= 0 && yes(text(row[c.stack])), row: sheetRow }
    const before = seen.get(code)
    if (before) {
      const same = before.width_mm === line.width_mm && before.depth_mm === line.depth_mm && before.height_mm === line.height_mm
      problems.push({ row: sheetRow, code, why: same ? `repeated (same as row ${before.row}), kept once` : `repeated with a different size (row ${before.row} says ${before.width_mm} x ${before.depth_mm} x ${before.height_mm}); the first is kept`, severity: same ? 'warn' : 'error' })
      continue
    }
    seen.set(code, line); lines.push(line)
  }
  if (!unitStated) problems.unshift({ row: hr + 1, code: '', why: 'The file does not say which unit the sizes use, so millimetres were assumed. Pick the unit below if that is wrong.', severity: 'warn' })
  return { headerRow: hr, unit, unitStated, lines, problems, dataRows }
}

/** Warnings for item codes the catalogue does not have (a typo, or a discontinued line). They are still saved: the size may be right. */
export function unknownCodes(lines: SizeLine[], known: Set<string>): SizeProblem[] {
  return lines.filter((l) => !known.has(l.code)).map((l) => ({ row: l.row, code: l.code, why: 'not in the item catalogue', severity: 'warn' as const }))
}
