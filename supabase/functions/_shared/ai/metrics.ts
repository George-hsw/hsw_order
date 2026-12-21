// The metric catalogue: what a measure is called in the words people use, and which typed intent answers it. It is DATA, not a list of questions: a follow-up that names only a
// measure ("on hand?", "any on order", "cover?", "and the sales?") is read against this catalogue, and the active selection (range, period, limits) carries over from the chat's
// working state. Adding a measure is one entry here, with no new rule anywhere else.
// Pure: no database, no model.
import type { Intent } from './constraints.ts'

export interface Metric {
  id: string
  /** The typed intent that answers it (which typed tool the planner then picks, with the carried selection). */
  intent: Intent
  /** A limit this measure implies for the carried selection. */
  extras?: { onOrderOnly?: boolean }
  /** The whole message, after shorthand is expanded, must be this and nothing more: a measure with no range, period or verb of its own. */
  alone: RegExp
  unit: string
  label: string
}

const LEAD = '(?:(?:and|so|ok(?:ay)?|now)\\s+)?(?:(?:what|how much|how many)(?:\\s+(?:is|are|do|does))?\\s+)?(?:the\\s+)?'
const re = (body: string) => new RegExp(`^\\s*${LEAD}(?:${body})\\s*[?.!]*\\s*$`, 'i')

export const METRICS: readonly Metric[] = [
  { id: 'on_hand', intent: 'stock', unit: 'units', label: 'stock on hand', alone: re('(?:stock(?:\\s+on\\s+hand)?|on hand|in stock|inventory|stock levels?|(?:do (?:i|we) have|left|is left|are left|have we got)(?:\\s+in stock)?|(?:many|much)\\s+(?:left|do (?:i|we) have|in stock|on hand|stock))') },
  { id: 'on_order', intent: 'stock', extras: { onOrderOnly: true }, unit: 'units', label: 'stock on order', alone: re('(?:any(?:thing)?\\s+)?(?:on (?:order|the way)|incoming|coming in|due in|on purchase orders?|inbound)(?:\\s+at the moment)?') },
  { id: 'cover', intent: 'stock', unit: 'weeks', label: 'weeks of cover', alone: re('(?:(?:stock\\s+)?cover|weeks? of (?:stock|cover)|how long (?:will|would|does) (?:it|they|that|those) last)') },
  { id: 'sales', intent: 'sales', unit: 'AUD', label: 'sales', alone: re('(?:sales|sold|revenue|takings|turnover|how (?:much|many) (?:did|have) (?:it|they|those|that|we) sell?|sold)') },
]

/** The measure a message names on its own, or null. Anything with a range, a period, a number or a verb of its own is not a measure-only follow-up. */
export function metricOnly(message: string): Metric | null {
  const t = message.trim()
  if (!t || t.split(/\s+/).length > 7) return null
  return METRICS.find((m) => m.alone.test(t)) ?? null
}
