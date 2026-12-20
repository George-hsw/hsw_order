import { describe, expect, it } from 'vitest'
import { BRIEF_MAX, briefText, buildBrief } from './planner'
import type { BriefInput } from './planner'

const quiet: BriefInput = { today: '2026-11-25', overdueInvoices: { count: 0, balance: 0 }, quotes: { expired: 0, expiringSoon: 0 }, customerOrdersToOrder: 0, openStockOrders: 0, noStockItems: 0, sales: { week: 45, sales: 12000, vsPrevPct: 2.5 }, reminders: [], skipped: [] }
const busy: BriefInput = {
  ...quiet, overdueInvoices: { count: 2, balance: 1300.5 }, quotes: { expired: 1, expiringSoon: 3 }, customerOrdersToOrder: 1, openStockOrders: 1, noStockItems: 7,
  sales: { week: 45, sales: 12000, vsPrevPct: -11.1 }, reminders: [{ text: 'Call Pat', overdue: true }, { text: 'Count the front shelf', overdue: false }],
}

describe('buildBrief', () => {
  it('a quiet store gets a plain all-clear, not an invented task', () => {
    const rows = buildBrief(quiet)
    expect(rows).toEqual([{ area: 'clear', priority: 9, text: 'Nothing needs your attention right now.' }])
    expect(briefText(rows)).toBe('Nothing needs your attention right now.')
  })
  it('puts money owed and your own reminders first, then customers and quotes, then housekeeping', () => {
    const rows = buildBrief(busy)
    expect(rows.map((r) => r.area)).toEqual(['reminders', 'money', 'customers', 'quotes', 'quotes', 'sales'])
    expect(rows.map((r) => r.priority)).toEqual([1, 1, 2, 2, 2, 2])
    expect(rows[0].text).toBe('2 reminders are due, 1 of them already late: Call Pat; Count the front shelf.')
    expect(rows[1].text).toBe('2 invoices are overdue, with $1300.5 owing. Follow them up.')
  })
  it('keeps at most six lines, always the most urgent', () => {
    const rows = buildBrief({ ...busy, sales: { week: 45, sales: 12000, vsPrevPct: 20 } })
    expect(rows.length).toBeLessThanOrEqual(BRIEF_MAX)
    expect(rows.some((r) => r.area === 'stock')).toBe(false) // housekeeping is what drops off
    expect(rows[0].priority).toBe(1)
  })
  it('the same data always reads the same', () => { expect(buildBrief(busy)).toEqual(buildBrief({ ...busy })) })
  it('words singular and plural correctly', () => {
    const one = buildBrief({ ...quiet, overdueInvoices: { count: 1, balance: 50 }, customerOrdersToOrder: 1, openStockOrders: 0, noStockItems: 0, quotes: { expired: 1, expiringSoon: 1 }, reminders: [{ text: 'Ring Sam', overdue: false }] }).map((r) => r.text)
    expect(one).toContain('1 reminder is due: Ring Sam.')
    expect(one).toContain('1 invoice is overdue, with $50 owing. Follow it up.')
    expect(one).toContain('1 customer order is still to be ordered.')
    expect(one).toContain('1 open quote runs out in the next 3 days.')
    expect(buildBrief({ ...quiet, noStockItems: 1, openStockOrders: 1 }).map((r) => r.text)).toEqual(['1 stock order has been open for more than 3 days without being sent.', '1 item shows no stock.'])
  })
  it('only a real move in sales is mentioned: a quiet week is not news, a fall ranks above a rise', () => {
    expect(buildBrief({ ...quiet, sales: { week: 45, sales: 1, vsPrevPct: 9.9 } }).map((r) => r.area)).toEqual(['clear'])
    expect(buildBrief({ ...quiet, sales: { week: 45, sales: 100, vsPrevPct: -10 } })[0]).toMatchObject({ area: 'sales', priority: 2, text: 'Sales in week 45 were $100, down 10% on the week before.' })
    expect(buildBrief({ ...quiet, sales: { week: 45, sales: 100, vsPrevPct: 30 } })[0]).toMatchObject({ priority: 3, text: 'Sales in week 45 were $100, up 30% on the week before.' })
    expect(buildBrief({ ...quiet, sales: { week: 45, sales: 100, vsPrevPct: null } }).map((r) => r.area)).toEqual(['clear'])
  })
  it('stock that cannot be trusted is left out and said so, never guessed', () => {
    const rows = buildBrief({ ...quiet, noStockItems: null, skipped: ['stock'] })
    expect(rows.map((r) => r.area)).toEqual(['clear', 'note'])
    expect(briefText(rows)).toBe('Nothing needs your attention right now. I could not check stock, so this list may be missing something.')
  })
  it('more than three reminders shows three and says there are more', () => {
    const r = Array.from({ length: 5 }, (_, i) => ({ text: `Task ${i}`, overdue: false }))
    expect(buildBrief({ ...quiet, reminders: r })[0].text).toBe('5 reminders are due: Task 0; Task 1; Task 2 and more.')
  })
})

describe('briefText', () => {
  it('lists the lines with a heading, in order', () => {
    expect(briefText(buildBrief({ ...quiet, customerOrdersToOrder: 2 }))).toBe('Here is what needs your attention today:\n- 2 customer orders are still to be ordered.')
  })
  it('nothing to say gives nothing', () => { expect(briefText([])).toBe('') })
})

describe('stock risks in the brief', () => {
  const base = { today: '2026-12-16', overdueInvoices: { count: 0, balance: 0 }, quotes: { expired: 0, expiringSoon: 0 }, customerOrdersToOrder: 0, openStockOrders: 0, noStockItems: null, sales: null, reminders: [], skipped: [] }
  it('names the selling items running short once each, most sales first, at most three, and says how many more', () => {
    const r = buildBrief({ ...base, risks: [{ item_code: 'A1', inventory: 2, cover_weeks: 0.54 }, { item_code: 'A1', inventory: 2, cover_weeks: 0.54 }, { item_code: 'B2', inventory: 0, cover_weeks: 0 }, { item_code: 'C3', inventory: 5, cover_weeks: 1.9 }, { item_code: 'D4', inventory: 1, cover_weeks: 1 }] })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ area: 'risk', priority: 2 })
    expect(r[0].text).toBe('Selling but running short: A1 (2 on hand, about 0.5 weeks of cover), B2 (0 on hand, about 0 weeks of cover), C3 (5 on hand, about 1.9 weeks of cover) and 1 more. Ask me which to reorder.')
  })
  it('says nothing about stock when it was not checked or nothing is short', () => {
    expect(buildBrief({ ...base, risks: null })[0].area).toBe('clear')
    expect(buildBrief({ ...base, risks: [] })[0].area).toBe('clear')
    expect(buildBrief(base)[0].area).toBe('clear')
  })
})
