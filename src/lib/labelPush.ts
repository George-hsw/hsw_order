// Price update labels: the list operations sends to stores. Each store finds its items in Labels under Price updates.
import { CODE_ALIASES, colOfAny } from './closures/parse'
import { text, type Row } from './xlsx'

/** One item on the list. Operations only names the items: each store decides how many labels to print. */
export interface PushLine { code: string }
/** What is sent for an item: the price that prints. */
export interface PushItem extends PushLine { description: string; price: number; barcode?: string }
/** A list sent before. */
export interface LabelPush { id: string; name: string; sent_by: string; sent_at: string; item_count: number; asked_count: number; store_count: number; label_count: number }
/** A store that got labels, and how many items. A store with none of the items in stock gets nothing and is not here. */
export interface PushResult { store_id: string; items: number }

export const MAX_PUSH_ITEMS = 2000

/** The list with an item added; an item already on it stays once. */
export const addPushLine = (lines: PushLine[], add: PushLine): PushLine[] => (lines.some((l) => l.code === add.code) ? lines : [...lines, { code: add.code }])

/**
 * The items in a sheet's rows: needs a column of item numbers (headed Item No, Code, SKU…). Any other column is ignored. A repeated item
 * is kept once. Null when no item number column is found.
 */
export function pushLinesFromRows(rows: Row[]): PushLine[] | null {
  let head = -1, cCode = -1
  for (let i = 0; i < Math.min(rows.length, 30) && cCode < 0; i++) {
    const r = rows[i]
    if (r && (cCode = colOfAny(r, CODE_ALIASES)) >= 0) head = i
  }
  if (cCode < 0) return null
  const out = new Map<string, PushLine>()
  for (const r of rows.slice(head + 1)) {
    const code = r ? text(r[cCode]) : ''
    if (!code || /^(grand\s+|sub\s*)?totals?\b/i.test(code) || out.has(code)) continue
    out.set(code, { code })
  }
  return [...out.values()]
}
