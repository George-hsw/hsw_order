// Step two of understanding a request: the time period and the measure are read from the (rewritten) question by CODE, never chosen by a model,
// so "this month" can never quietly become "this week". No imports: this file is pure.

export type PeriodKind = 'week' | 'previous' | 'month' | 'last_month' | 'named' | 'weeks' | 'other'
export interface Period { kind: PeriodKind; weeks?: number; month?: number }

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const NAMED = new RegExp(`\\b(?:in|for|during|of)\\s+(${MONTHS.join('|')})\\b|\\b(${MONTHS.filter((m) => m !== 'May' && m !== 'March').join('|')})(?:'s)?\\s+(?:sales|sellers|items)\\b`, 'i')

/** The period a question asks about, null when it names none, "other" when it names one that nothing here can work out. */
export function periodOf(q: string): Period | null {
  if (/\b(today|yesterday|tonight)(?:'s)?\b|\byear to date\b|\bytd\b|\b(this|the|current|last|previous|past)\s+(financial\s+)?(quarter|fortnight)\b|\b(this|current)\s+(financial\s+)?year\b|\b(last|past)\s+(\d+|few)\s+(days|months|years)\b|\b(sold|sell\w*|items?)\b[^?]*\blast year\b/i.test(q)) return { kind: 'other' }
  const n = q.match(/\b(?:last|past|previous)\s+(\d{1,2})\s+weeks\b/i)
  if (n) return { kind: 'weeks', weeks: Math.min(Math.max(Number(n[1]), 1), 13) }
  if (/\b(week before|previous week|week prior)\b/i.test(q)) return { kind: 'previous' }
  if (/\b(last|previous)\s+month(?:'s)?\b/i.test(q)) return { kind: 'last_month' }
  if (/\b(this|current|the)\s+month(?:'s)?\b|\bmonth to date\b|\bmtd\b|\bmonthly\b/i.test(q)) return { kind: 'month' }
  const named = q.match(NAMED)
  if (named) { const name = (named[1] ?? named[2]).toLowerCase(); return { kind: 'named', month: MONTHS.findIndex((m) => m.toLowerCase() === name) + 1 } }
  if (/\b(this|last|latest|past)\s+week(?:'s)?\b/i.test(q)) return { kind: 'week' }
  return null
}

/** Units unless the words ask about money: "most sold" means how many, "highest sales value" means dollars. */
export const measureOf = (q: string): 'units' | 'value' => (/\b(value|revenue|dollars?|money|takings|turnover|grossing)\b|\$|\bby sales\b/i.test(q) ? 'value' : 'units')

/** The month (1-12) a loaded week belongs to: the one holding most of its days, so a week ending 2 November counts as October. */
export const monthOfWeek = (weekEnd: string): { year: number; month: number } => {
  const mid = new Date(Date.parse(`${weekEnd}T00:00:00Z`) - 3 * 864e5)
  return { year: mid.getUTCFullYear(), month: mid.getUTCMonth() + 1 }
}
