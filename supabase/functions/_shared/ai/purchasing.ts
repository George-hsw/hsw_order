// Spending ONE budget across several suppliers (V10). The lines of every supplier that needs stock are served in one order of priority, whole boxes only, never over the budget:
//   1. items on a promotional purchase cost first (the saving is time-limited), 2. then the fewest weeks of stock left, 3. then item code, so the same question spends the same money
//   the same way. The result is one draft per supplier plus a combined summary. Money is whole cents throughout. Pure: no database, no model.
import { fitRestock } from './budget.ts'

export interface NeedLine {
  item_code: string; vendor_no: string; qty: number; box: number; unit_cost_cents: number | null; weeks_left: number | null; promo: boolean
  /** What one unit saves against the normal cost while a promotion runs, in cents (null when none or not known). */
  saving_each_cents?: number | null
  /** Units sold a week, as measured (null when not known). */
  rate_per_week?: number | null
}

/**
 * How a limited budget is served. Every one of these is a GREEDY ORDER: lines are taken one after another, whole boxes only, until the money runs out. None of them is a search for the best
 * possible basket, and none is described as optimal anywhere the person can read it.
 */
export type Strategy = 'urgent' | 'savings' | 'demand' | 'balanced' | 'priority'
export const STRATEGIES: Strategy[] = ['urgent', 'savings', 'demand', 'balanced', 'priority']
export const STRATEGY_WORDS: Record<Strategy, string> = {
  urgent: 'the lines running out soonest first (items on a promotional cost first)',
  savings: 'the lines with the biggest promotional saving first',
  demand: 'the fastest sellers first',
  balanced: 'one line from each supplier in turn, so no supplier takes all of the money',
  priority: 'the items you named first, then the rest by how soon they run out',
}
const byUrgency = (x: NeedLine, y: NeedLine) => Number(y.promo) - Number(x.promo) || (x.weeks_left ?? 1e9) - (y.weeks_left ?? 1e9) || x.item_code.localeCompare(y.item_code)

/** The order the lines are served in. Ties always end on the item code, so the same question spends the same money the same way. */
export function orderByStrategy(lines: NeedLine[], strategy: Strategy = 'urgent', priority: string[] = []): NeedLine[] {
  const rank = new Map(priority.map((c, i) => [c.toUpperCase(), i]))
  const out = [...lines]
  if (strategy === 'savings') return out.sort((x, y) => ((y.saving_each_cents ?? 0) * y.qty) - ((x.saving_each_cents ?? 0) * x.qty) || byUrgency(x, y))
  if (strategy === 'demand') return out.sort((x, y) => (y.rate_per_week ?? -1) - (x.rate_per_week ?? -1) || byUrgency(x, y))
  if (strategy === 'priority') return out.sort((x, y) => (rank.get(x.item_code.toUpperCase()) ?? 1e9) - (rank.get(y.item_code.toUpperCase()) ?? 1e9) || byUrgency(x, y))
  if (strategy === 'balanced') {
    const by = new Map<string, NeedLine[]>()
    for (const l of out.sort(byUrgency)) by.set(l.vendor_no, [...(by.get(l.vendor_no) ?? []), l])
    const vendors = [...by.keys()].sort()
    const turns: NeedLine[] = []
    for (let i = 0; turns.length < out.length; i++) for (const v of vendors) { const l = by.get(v)![i]; if (l) turns.push(l) }
    return turns
  }
  return out.sort(byUrgency)
}
export interface VendorShare { vendor_no: string; lines: { item_code: string; qty: number; cost_cents: number; cut_back: boolean }[]; spend_cents: number; units: number }
export interface MultiPlan {
  budget_cents: number
  spent_cents: number
  vendors: VendorShare[]
  /** How the money was served, in words a person can check against what was drafted. */
  strategy: { name: Strategy; says: string }
  /** Lines that were not drafted, with the reason: no cost on record, no supplier, or no money left. */
  left_out: { item_code: string; vendor_no: string; reason: 'no_cost' | 'no_room' | 'no_supplier' }[]
}

export function allocateAcrossSuppliers(lines: NeedLine[], budgetCents: number, strategy: Strategy = 'urgent', priority: string[] = []): MultiPlan {
  const left_out: MultiPlan['left_out'] = []
  const usable = lines.filter((l) => { if (!l.vendor_no) { left_out.push({ item_code: l.item_code, vendor_no: '', reason: 'no_supplier' }); return false } return true })
  const ordered = orderByStrategy(usable, strategy, priority)
  const vendorOf = new Map(ordered.map((l) => [l.item_code, l.vendor_no]))
  const fit = fitRestock(ordered.map((l) => ({ item_code: l.item_code, qty: l.qty, box: l.box, unit_cost_cents: l.unit_cost_cents })), budgetCents)
  for (const x of fit.left_out) left_out.push({ item_code: x.item_code, vendor_no: vendorOf.get(x.item_code) ?? '', reason: x.reason })
  const by = new Map<string, VendorShare>()
  for (const c of fit.chosen) {
    const v = vendorOf.get(c.item_code)!
    const s = by.get(v) ?? { vendor_no: v, lines: [], spend_cents: 0, units: 0 }
    s.lines.push(c); s.spend_cents += c.cost_cents; s.units += c.qty
    by.set(v, s)
  }
  // Suppliers are listed by what is spent with them, then by number, so the summary reads the same every time.
  const vendors = [...by.values()].sort((a, b) => b.spend_cents - a.spend_cents || a.vendor_no.localeCompare(b.vendor_no))
  return { budget_cents: fit.budget_cents, spent_cents: fit.spent_cents, vendors, left_out, strategy: { name: strategy, says: `${STRATEGY_WORDS[strategy]}, whole boxes, until the budget ran out` } }
}

/** A way of serving the budget the person SAID ("fastest sellers first", "biggest saving first", "spread it across the suppliers", "prioritise ELF001"). Nothing is assumed: no words, no strategy. */
export function strategyFrom(message: string): { strategy: Strategy; priority?: string } | null {
  const m = message
  const named = [...m.matchAll(/\b([A-Za-z]{1,6}\d{1,6}[A-Za-z]?)\b/g)].map((x) => x[1].toUpperCase()).filter((c) => !/^\d/.test(c) && !/^(?:V|ELFV|ABCV)\d/.test(c) || /[A-Z]{3,}\d/.test(c))
  if (/\b(?:priori[ts]i[sz]e|priority|put\s+first|first\s+(?:the\s+)?items?)\b/i.test(m) && named.length) return { strategy: 'priority', priority: named.join(',') }
  if (/\b(?:biggest|greatest|largest|best|most)\s+(?:promo\w*\s+)?savings?\b|\bsavings?\s+first\b/i.test(m)) return { strategy: 'savings' }
  if (/\b(?:fastest|best)[- ](?:selling|sellers?|moving)\b|\bfast(?:est)?\s+(?:selling|sellers|movers)\b|\bhighest\s+(?:projected\s+)?demand\b|\bmost\s+popular\b/i.test(m)) return { strategy: 'demand' }
  if (/\b(?:balanc\w+|spread\w*|evenly|fairly)\b[^.?]*\bsuppliers?\b|\bone\s+(?:line\s+)?from\s+each\s+(?:supplier|vendor)\b/i.test(m)) return { strategy: 'balanced' }
  if (/\bmost\s+urgent\b|\burgent(?:ly)?\s+first\b|\brunning\s+out\s+(?:soonest|first)\b|\blowest\s+stock\s+first\b/i.test(m)) return { strategy: 'urgent' }
  return null
}
