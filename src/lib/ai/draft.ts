// Turning an George draft into a real order, only when a person taps Add. It uses the Order screen's own functions (open_order and save_line), so every
// existing check applies: store access, the revision check that stops two people overwriting each other, and the audit trail. George itself never writes an order.
import type { ItemRow, OrderLine } from './../supabase'
import { noOrderReason } from '../vendorRules'

export interface DraftLine { item_code: string; description: string; vendor_no: string; division: string; qty: number; unit_cost?: number; why: string; rules: string[] }
export interface DraftMeta { id: string; kind: 'order'; store_id: string; vendor_no: string; skipped: number; tags: string[]; /** the recorded proposal behind this draft (migration 128); absent on an older server */ action?: { id: string; hash: string; version: number; expires_at: string } }
/** What the person chose on the card: a line is added only if it is ticked and has a whole quantity above 0. */
export interface Choice { line: DraftLine; keep: boolean; qty: number }

export interface Deps {
  openOrder(storeId: string, vendor: string): Promise<{ order: { id: string }; lines: Pick<OrderLine, 'item_code' | 'qty' | 'revision'>[] }>
  saveLine(orderId: string, input: { item: ItemRow; qty: number; unitCost: number }, baseRevision: number): Promise<unknown>
  items(codes: string[]): Promise<ItemRow[]>
  /** The store's own cost per item, read the way the Order screen reads it. A Store-role person is never sent costs by George, so the line's cost is looked up here, never taken from the draft. */
  costs(storeId: string, codes: string[]): Promise<Map<string, number>>
  isConflict(e: unknown): boolean
}
export interface Result { added: string[]; changed: string[]; skipped: { code: string; why: string }[] }

export const MAX_QTY = 99999
export const wholeQty = (v: unknown): number => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 && n <= MAX_QTY ? n : 0 }

/** The lines that will be added, so the screen can say how many before the person confirms. */
export const chosen = (cs: Choice[]) => cs.filter((c) => c.keep && wholeQty(c.qty) > 0)

/**
 * Adds the chosen quantities to the store's order for this vendor. The draft already counted what was in the order, so the quantity is ADDED to a line
 * that exists. A line someone else changed meanwhile is left alone and reported, never overwritten.
 */
export async function applyDraft(storeId: string, vendor: string, cs: Choice[], d: Deps): Promise<Result> {
  const todo = chosen(cs)
  const out: Result = { added: [], changed: [], skipped: [] }
  if (!todo.length) return out
  const codes = todo.map((c) => c.line.item_code)
  const items = new Map((await d.items(codes)).map((i) => [i.code, i]))
  const costs = await d.costs(storeId, codes)
  const data = await d.openOrder(storeId, vendor)
  const have = new Map(data.lines.map((l) => [l.item_code, l]))
  for (const c of todo) {
    const code = c.line.item_code
    const item = items.get(code)
    if (!item) { out.skipped.push({ code, why: 'not in the catalogue' }); continue }
    if (item.blocked) { out.skipped.push({ code, why: 'blocked' }); continue }
    if (noOrderReason(vendor, item.status)) { out.skipped.push({ code, why: `status ${item.status || 'not set'} cannot be ordered` }); continue }
    const existing = have.get(code)
    const qty = (existing?.qty ?? 0) + wholeQty(c.qty)
    if (qty > MAX_QTY) { out.skipped.push({ code, why: 'too many for one line' }); continue }
    try {
      await d.saveLine(data.order.id, { item, qty, unitCost: costs.get(code) ?? c.line.unit_cost ?? 0 }, existing?.revision ?? 0)
      ;(existing ? out.changed : out.added).push(code)
    } catch (e) {
      out.skipped.push({ code, why: d.isConflict(e) ? 'someone else changed it just now' : e instanceof Error ? e.message : 'could not be saved' })
    }
  }
  return out
}

/** One plain sentence for the toast. */
export function summary(r: Result): string {
  const n = r.added.length + r.changed.length
  const parts = [`${n} line${n === 1 ? '' : 's'} added to your order`]
  if (r.skipped.length) parts.push(`${r.skipped.length} left out (${r.skipped.slice(0, 3).map((s) => `${s.code}: ${s.why}`).join('; ')}${r.skipped.length > 3 ? '; and more' : ''})`)
  return parts.join(', ') + '.'
}
