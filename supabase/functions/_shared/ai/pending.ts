// The unfinished (or just-finished) business request of a chat, kept as a typed objective rather than as words (V10.1 R-05).
// "Prepare an order within $2,000" -> George asks which supplier -> "ELFV01" completes the SAME request ($2,000 kept) -> "actually make it $1,500" changes only the budget ->
// "exclude anything already on order" adds only the exclusion. Every field the person said stays until THEY change it; nothing is re-asked, and nothing is invented.
// Pure: no database, no model. It reads what a short message says (typed values only), applies it to the open request, and writes the request back as one plain sentence that the
// ordinary pipeline reads exactly as if it had been typed in full (every check, gate and confirmation still applies to it). An open request expires, and a message that is about
// something else drops it, so an old request can never leak into an unrelated question.
import { extractConstraints } from './constraints.ts'
import type { Objective } from './request.ts'

export type Slot = 'vendor'
export interface OpenRequest {
  v: 1
  kind: 'draft'
  objective: Objective
  /** What is still missing before this can run (null: complete, kept so a later correction can change it). */
  needs: Slot | null
  /** The question George asked, for the audit and so a repeat is not asked word for word again. */
  asked: string
  /** Counts every change the person made: 0 when first stated. */
  revision: number
  at: string
}
export const OPEN_TTL_MS = 30 * 60 * 1000
export const live = (o: OpenRequest | undefined, now: number): o is OpenRequest => !!o && Date.parse(o.at) <= now + 5 * 60_000 && now - Date.parse(o.at) <= OPEN_TTL_MS

const VENDOR_CODE = /^[A-Za-z]{0,6}\d{1,6}[A-Za-z]?\d{0,3}$/
const AMOUNT = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g
/** The LAST dollar amount in a message: when someone corrects themselves inside one sentence, the correction is the one that counts. */
export function amountCents(message: string): number | undefined {
  const all = [...message.matchAll(AMOUNT)]
  const last = all[all.length - 1]
  if (!last) return undefined
  const cents = Math.round(Number(last[1].replace(/,/g, '')) * 100)
  return Number.isFinite(cents) && cents > 0 && cents <= 1_000_000_000 ? cents : undefined
}

export function draftObjective(p: { vendor?: string; budgetCents?: number; excludeOnOrder?: boolean; weeks?: number }): Objective {
  return {
    id: 'o1', kind: 'draft', domain: 'purchasing', metrics: ['reorder_qty', 'budget_spend'], dimensions: ['vendor'],
    selectors: p.vendor ? [{ kind: 'vendor', value: p.vendor.toUpperCase() }] : [], filters: [], exclusions: p.excludeOnOrder ? ['on_order'] : [],
    ...(p.weeks ? { period: { weeks: p.weeks } } : {}), ...(p.budgetCents ? { budgetCents: p.budgetCents } : {}),
    dependsOn: [], action: { type: 'draft_order', ...(p.vendor ? { vendor: p.vendor.toUpperCase() } : {}) }, needsConfirmation: true, evidenceRequired: false,
  }
}
export const open = (objective: Objective, needs: Slot | null, asked: string, now: number, revision = 0): OpenRequest => ({ v: 1, kind: 'draft', objective, needs, asked, revision, at: new Date(now).toISOString() })

export interface Delta { vendor?: string; budgetCents?: number; excludeOnOrder?: boolean; weeks?: number }
export const isEmpty = (d: Delta): boolean => Object.keys(d).length === 0

/** What a short message changes in an open request, from typed values only. Words that name something else (an item range, a different topic) change nothing here. */
export function readDelta(message: string, needs: Slot | null): Delta {
  const words = message.trim().split(/\s+/).filter(Boolean).length
  if (words > 18) return {} // a long message is a request of its own, not a patch
  const c = extractConstraints(message)
  const d: Delta = {}
  const named = message.match(/\b(?:vendor|supplier)\s+([A-Za-z]{0,6}\d{1,6}[A-Za-z]?)\b/i)?.[1]
  const bare = needs === 'vendor' ? message.trim().replace(/^(?:it'?s|its|for|the)\s+/i, '').replace(/[.!?]+$/, '') : ''
  if (named) d.vendor = named.toUpperCase()
  else if (needs === 'vendor' && bare.split(/\s+/).length === 1 && VENDOR_CODE.test(bare)) d.vendor = bare.toUpperCase()
  const cents = amountCents(message)
  if (cents !== undefined) d.budgetCents = cents
  if (c.excludeOnOrder) d.excludeOnOrder = true
  if (c.weeks !== undefined && !c.items.length) d.weeks = c.weeks
  return d
}

/** True when the message is a patch of the open request and says nothing about a different subject. */
export function patches(message: string, d: Delta): boolean {
  if (isEmpty(d)) return false
  const c = extractConstraints(message)
  return !c.items.length && (d.vendor !== undefined || (!c.exactCodes.length && !c.ambiguous.length)) && !/\b(?:sales?|sells?|sold|selling|quotes?|invoices?|remind|labels?|forecast|compare)\b/i.test(message)
}

export function apply(o: OpenRequest, d: Delta, now: number): OpenRequest {
  const cur = o.objective
  const vendor = d.vendor ?? cur.selectors.find((s) => s.kind === 'vendor')?.value
  const next = draftObjective({
    ...(vendor ? { vendor } : {}),
    ...(d.budgetCents ?? cur.budgetCents ? { budgetCents: d.budgetCents ?? cur.budgetCents } : {}),
    excludeOnOrder: !!d.excludeOnOrder || cur.exclusions.includes('on_order'),
    ...(d.weeks ?? cur.period?.weeks ? { weeks: d.weeks ?? cur.period?.weeks } : {}),
  })
  return { ...o, objective: next, needs: vendor ? null : 'vendor', revision: o.revision + 1, at: new Date(now).toISOString() }
}

/** The request as one plain sentence, in words the ordinary draft path reads back into the same typed values. */
export function sentence(o: OpenRequest): string {
  const x = o.objective
  const vendor = x.selectors.find((s) => s.kind === 'vendor')?.value
  return `prepare a draft order${vendor ? ` for vendor ${vendor}` : ''}${x.budgetCents ? ` within a budget of $${(x.budgetCents / 100).toFixed(2)}` : ''}${x.exclusions.includes('on_order') ? ', excluding anything already on order' : ''}${x.period ? ` over the last ${x.period.weeks} weeks` : ''}`
}

/** One plain sentence saying what is kept, so the person sees that nothing they said was dropped. Amounts come from their own words, computed here, never from a model. */
export function keptNote(o: OpenRequest): string {
  const x = o.objective
  const bits: string[] = []
  if (x.budgetCents) bits.push(`the budget of $${(x.budgetCents / 100).toFixed(2)}`)
  if (x.exclusions.includes('on_order')) bits.push('leaving out anything already on order')
  if (x.period) bits.push(`the last ${x.period.weeks} weeks`)
  return bits.length ? `I have kept ${bits.join(', ')}.` : ''
}
