// What a typed answer was worked out from, shown to the person as short plain chips, and the same rows as a spreadsheet. Built only from the tool's own evidence and rows (code-made, not model text).
export interface EvidenceIn { filters?: { field: string; op: string; value: string }[]; weeks?: { asked: number; covered: number; missing: unknown[] }; matched?: number; shown?: number; totals?: Record<string, number> }

const nice = (field: string, op: string, value: string): string => {
  const v = value.length > 40 ? `${value.slice(0, 40)}…` : value
  if (field === 'item_code' && op === 'starts_with') return `Code starts with ${v}`
  if (field === 'description') return `Description has “${v}”`
  if (field === 'vendor_no') return `Supplier ${v}`
  if (field === 'inventory' && op === 'lt') return `Under ${v} on hand`
  if (field === 'inventory' && op === 'lte') return `${v} or fewer on hand`
  if (field === 'cover_weeks' && op === 'lt') return `Under ${v} weeks of cover`
  if (field === 'cover_weeks' && op === 'gt') return `Over ${v} weeks of cover`
  if (field === 'group_by') return `By ${v}`
  if (field === 'compare_weeks') return `${v} weeks against the ${v} before`
  if (field === 'on_order') return v === 'false' ? 'Not on order' : 'On order'
  return `${field.replace(/_/g, ' ')} ${op === 'eq' ? '' : `${op} `}${v}`.trim()
}

/** The chips for an answer: each filter that applied, the weeks covered, and how many rows matched against how many are shown. */
export function scopeChips(ev: EvidenceIn | null | undefined): string[] {
  if (!ev) return []
  const out = (ev.filters ?? []).map((f) => nice(f.field, f.op, String(f.value)))
  if (ev.weeks && ev.weeks.asked > 0) {
    const missing = ev.weeks.missing.length
    out.push(`${ev.weeks.covered} of ${ev.weeks.asked} weeks${missing ? `, ${missing} not loaded` : ''}`)
  }
  if (typeof ev.matched === 'number' && typeof ev.shown === 'number' && ev.matched > ev.shown) out.push(`Showing ${ev.shown} of ${ev.matched}`)
  return out
}

const title = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const cell = (v: unknown): string => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return ''
  const t = String(v)
  // A text cell that would run as a formula in a spreadsheet is made plain text; real numbers (including negatives) stay numbers.
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The rows as CSV: the columns the rows have (plain values only), header names in words, CRLF lines. */
export function resultCsv(rows: Record<string, unknown>[]): string {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => rows.some((r) => r[k] === null || r[k] === undefined || typeof r[k] !== 'object'))
  return [keys.map(title).map(cell), ...rows.map((r) => keys.map((k) => cell(r[k])))].map((l) => l.join(',')).join('\r\n')
}
