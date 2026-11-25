// Ordering with local knowledge. The app's own suggested-order rules (suggest.ts) say how much a store needs from its sales. This layer lets the
// people who know the store say more: "this store is near the beach, so beach items sell more here, in summer". They are RULES that people write
// and can read, worked out by code. A model never picks a quantity or a percentage.
//
// A rule changes how many weeks of sales the store aims to hold (the same `weeks` input the Order screen uses), so the existing demand, MOQ and
// on-order logic still decide the number and every line keeps its full working. Limits keep one bad rule from ordering far too much or too little.
import { suggestLine } from './suggest.ts'
import type { Suggestion } from './suggest.ts'
import { MAX_BOOST_PCT, MIN_BOOST_PCT } from './rule.ts'
import type { Rule } from './rule.ts'
export { MAX_BOOST_PCT, MIN_BOOST_PCT, checkRule } from './rule.ts'
export type { Rule } from './rule.ts'


export const MAX_LINES = 40

export interface Applied { rule: string; pct: number; because: string }
export interface Adjusted { weeks: number; applied: Applied[]; pct: number }

const norm = (s: string) => s.trim().toLowerCase()

/** Which rules apply to this item at this store, this month, and the weeks of cover that results. Deterministic. */
export function adjustWeeks(base: number, o: { storeTags: string[]; themes: string[]; month: number; soldWeeks: number }, rules: Rule[]): Adjusted {
  const tags = new Set(o.storeTags.map(norm)), themes = new Set(o.themes.map(norm))
  const applied: Applied[] = []
  let total = 0
  for (const r of rules) {
    if (!r.active) continue
    if (r.store_tag && !tags.has(norm(r.store_tag))) continue
    if (r.theme && !themes.has(norm(r.theme))) continue
    if (r.months.length && !r.months.includes(o.month)) continue
    if (r.min_sold_weeks > 0 && o.soldWeeks < r.min_sold_weeks) continue
    total += r.boost_pct
    const who = [r.store_tag && `a ${r.store_tag} store`, r.theme && `${r.theme} item`, r.min_sold_weeks > 0 && `sold in ${r.min_sold_weeks}+ weeks`].filter(Boolean).join(', ')
    applied.push({ rule: r.name, pct: r.boost_pct, because: `${r.name}: ${r.boost_pct > 0 ? '+' : ''}${r.boost_pct}% (${who || 'all items'})` })
  }
  const pct = Math.max(MIN_BOOST_PCT, Math.min(MAX_BOOST_PCT, total))
  if (pct !== total) applied.push({ rule: 'limit', pct: pct - total, because: `Held to ${pct > 0 ? '+' : ''}${pct}% in total, the limit for any one item.` })
  return { weeks: Math.max(0.5, base * (1 + pct / 100)), applied, pct }
}

export interface Candidate {
  item_code: string; description: string; vendor_no: string; division: string
  series: number[]; storeUnits: number[]; inventory: number; onOrder: number; transferIn: number; inOrder: number; waiting: number; moq: number; unitCost: number
  themes: string[]
}
export interface DraftLine { item_code: string; description: string; vendor_no: string; division: string; qty: number; unit_cost: number; why: string; rules: string[]; adjusted: boolean }

/** Draft lines for one store: the Order screen's own suggestion for each item, with the store's rules applied to the weeks of cover. */
export function planOrder(items: Candidate[], o: { weeks: number; storeTags: string[]; month: number; safetyZ?: number }, rules: Rule[]): { lines: DraftLine[]; skipped: number } {
  const out: DraftLine[] = []
  for (const c of items) {
    const soldWeeks = c.series.filter((x) => x > 0).length
    const adj = adjustWeeks(o.weeks, { storeTags: o.storeTags, themes: c.themes, month: o.month, soldWeeks }, rules)
    const s: Suggestion = suggestLine({ series: c.series, storeUnits: c.storeUnits, inventory: c.inventory, onOrder: c.onOrder, transferIn: c.transferIn, inOrder: c.inOrder, waiting: c.waiting, moq: c.moq, weeks: adj.weeks, safetyZ: o.safetyZ })
    if (!s.fill || s.qty <= 0) continue // nothing needed, or left for the person to decide (the same line the Order screen draws)
    const rulesText = adj.applied.map((a) => a.because)
    out.push({ item_code: c.item_code, description: c.description, vendor_no: c.vendor_no, division: c.division, qty: s.qty, unit_cost: c.unitCost, why: [s.why, ...rulesText].join(' '), rules: rulesText, adjusted: adj.pct !== 0 })
  }
  // The biggest spend first, so the cap keeps what matters most.
  out.sort((a, b) => b.qty * b.unit_cost - a.qty * a.unit_cost || a.item_code.localeCompare(b.item_code))
  return { lines: out.slice(0, MAX_LINES), skipped: Math.max(0, out.length - MAX_LINES) }
}
