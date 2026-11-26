import { describe, expect, it } from 'vitest'
import { byTime, nextChips } from './chips'
import type { Chip } from './chat'

const c = (id: string, agent: string, question = `${id}?`, prefill = false): Chip => ({ id, label: id, question, agent, ...(prefill ? { prefill } : {}) })
const all = [c('a', 'planner'), c('b', 'sales'), c('c', 'sales'), c('d', 'orders'), c('find', 'orders', 'Find: ', true)]

describe('nextChips', () => {
  it('puts the agent that just answered first, then the rest in server order, typed ones last', () => {
    expect(nextChips(all, [], 'sales').map((x) => x.id)).toEqual(['b', 'c', 'a', 'd', 'find'])
  })
  it('drops questions already asked (case-insensitive) but keeps ones that need typing', () => {
    expect(nextChips(all, ['B?', 'Find: '], 'sales').map((x) => x.id)).toEqual(['c', 'a', 'd', 'find'])
  })
  it('limits the row and copes with no agent', () => {
    expect(nextChips(all, [], null, 2).map((x) => x.id)).toEqual(['a', 'b'])
    expect(nextChips([], [], 'sales')).toEqual([])
  })
})

describe('byTime', () => {
  const ids = ['planner-today', 'planner-reminders', 'sales-last-week', 'sales-compare', 'quotes-overdue', 'quotes-open', 'orders-stock', 'orders-ordered', 'x']
  const agentOf = (id: string) => id.split('-')[0]
  const list: Chip[] = ids.map((id) => ({ id, label: id, question: `${id}?`, agent: agentOf(id) }))
  const order = (d: Date, page?: string | null) => byTime(list, d, page).map((x) => x.id)
  it('Monday morning: the day plan, then last week\'s sales', () => {
    expect(order(new Date(2026, 10, 23, 9, 0)).slice(0, 3)).toEqual(['planner-today', 'sales-last-week', 'sales-compare'])
  })
  it('Friday afternoon: stock and what is on its way', () => {
    expect(order(new Date(2026, 10, 27, 14, 0)).slice(0, 2)).toEqual(['orders-stock', 'orders-ordered'])
  })
  it('month end: invoices to chase; weekends and evenings: reminders', () => {
    expect(order(new Date(2026, 10, 28, 11, 0)).slice(0, 3)).toEqual(['quotes-overdue', 'quotes-open', 'planner-reminders'])
    expect(order(new Date(2026, 10, 25, 17, 0))[0]).toBe('planner-reminders')
  })
  it('a quiet midweek midday leaves the server order alone', () => {
    expect(order(new Date(2026, 10, 25, 12, 0))).toEqual(ids)
  })
  it('on a screen that belongs to an agent, only that agent and the planner move', () => {
    expect(order(new Date(2026, 10, 23, 9, 0), 'sales').slice(0, 3)).toEqual(['planner-today', 'sales-last-week', 'sales-compare'])
    expect(order(new Date(2026, 10, 23, 9, 0), 'orders').slice(0, 3)).toEqual(['planner-today', 'planner-reminders', 'sales-last-week']) // the sales ones stay put
    expect(order(new Date(2026, 10, 27, 14, 0), 'sales')).toEqual(ids) // Friday's stock questions belong to Orders, so they stay where the server put them
  })
  it('never drops or repeats a suggestion, and skips ids the server did not offer', () => {
    const d = new Date(2026, 10, 30, 9, 0)
    expect([...order(d)].sort()).toEqual([...ids].sort())
    expect(byTime(list.slice(5), d).length).toBe(list.slice(5).length)
  })
})
