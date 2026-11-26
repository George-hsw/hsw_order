// Which suggestions to show, and in what order. The server decides what a person MAY be offered; this only orders that list for the moment:
// the time of the week and month (byTime), and during a chat the questions already asked drop out, the agent that just answered comes first
// (a natural next question) and ones that need typing come last (nextChips).
import type { Chip } from './chat'

export const AGENT_LABEL: Record<string, string> = {
  sales: 'Sales', orders: 'Orders', quotes: 'Quotes', planner: 'Today', labels: 'Labels', space: 'Space', ops: 'How we work', analytics: 'Admin',
}

/** The ids worth asking first right now, most useful first. `now` is the person's own clock (their stores are on their local time). */
export function timely(now: Date): string[] {
  const day = now.getDay() // 0 Sunday
  const hour = now.getHours()
  const date = now.getDate()
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const weekday = day >= 1 && day <= 5
  const ids: string[] = []
  if (weekday && hour < 10) ids.push('planner-today') // the first thing on a working morning
  if ((day === 1 || day === 2) && hour < 15) ids.push('sales-last-week', 'sales-compare') // the week just finished
  if (day === 5 && hour >= 12) ids.push('orders-stock', 'orders-ordered') // before the weekend: what is on the shelf and what has been ordered
  if (date >= lastDay - 2 || date <= 2) ids.push('quotes-overdue', 'quotes-open') // month end and start: invoices to chase
  if (!weekday || hour >= 16) ids.push('planner-reminders') // out of the rush: what was left to do
  return ids
}

/** Moves the timely suggestions to the front. On a screen that belongs to an agent, only that agent's (and the planner's) are moved, so the page still comes first. */
export function byTime(chips: Chip[], now: Date, pageAgent?: string | null): Chip[] {
  const want = timely(now).filter((id) => {
    const c = chips.find((x) => x.id === id)
    return c && (!pageAgent || c.agent === pageAgent || c.agent === 'planner')
  })
  if (want.length === 0) return chips
  const front = want.slice(0, 3).map((id) => chips.find((c) => c.id === id)!)
  return [...front, ...chips.filter((c) => !front.includes(c))]
}

export function nextChips(chips: Chip[], asked: string[], lastAgent?: string | null, max = 6): Chip[] {
  const done = new Set(asked.map((q) => q.trim().toLowerCase()))
  const rank = (c: Chip) => (c.prefill ? 2 : c.agent === lastAgent ? 0 : 1)
  return chips
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.prefill || !done.has(c.question.trim().toLowerCase()))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .slice(0, max)
    .map(({ c }) => c)
}
