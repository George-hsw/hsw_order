// The three steps of a request: rewrite it, give it a structure (lookup, period, measure), run it. Every period or measure that was once answered wrongly belongs here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { measureOf, monthOfWeek, periodOf } from './period'
import { structure } from './catalogue'
import { alike, resolveFollowUp } from './followup'
import { buildTools } from './tools'
import type { Db } from './tools'
import { forModel } from './minimise'
import { checkOutput } from './guards'
import type { ModelRow, Provider, Session } from './types'

type Row = Record<string, unknown>

describe('the time period is read from the words by code', () => {
  it.each([
    ['most sold item this month', { kind: 'month' }], ['What were our sales this month?', { kind: 'month' }], ['top selling items last month', { kind: 'last_month' }],
    ['best sellers over the last 4 weeks', { kind: 'weeks', weeks: 4 }], ['sales in October', { kind: 'named', month: 10 }], ['sales the week before', { kind: 'previous' }],
    ['what is my least sold item this week?', { kind: 'week' }], ['what sold most today', { kind: 'other' }], ['best sellers this year', { kind: 'other' }], ['what are my sales', null],
    ['how does this week compare with the same week last year', { kind: 'week' }], ['may I see my sales', null],
  ])('"%s"', (q, p) => expect(periodOf(q)).toEqual(p))
  it('"most sold" counts units; money words rank by dollars', () => {
    expect(measureOf('most sold item this month')).toBe('units')
    for (const q of ['top item by sales value', 'which item made the most money', 'highest revenue item']) expect(measureOf(q)).toBe('value')
  })
  it('a week belongs to the month that holds most of it', () => {
    expect(monthOfWeek('2026-11-02')).toEqual({ year: 2026, month: 10 })
    expect(monthOfWeek('2026-11-09')).toEqual({ year: 2026, month: 11 })
  })
})

describe('the structure of a request', () => {
  it('sets the period and measure, dropping whatever the model thought they were', () => {
    expect(structure('get_item_sales', { period: 'week', measure: 'value' }, 'most sold item this month')).toEqual({ args: { period: 'month' } })
    expect(structure('get_item_sales', { order: 'lowest' }, 'lowest revenue items last month')).toEqual({ args: { order: 'lowest', period: 'last_month', measure: 'value' } })
  })
  it('says so when a period cannot be worked out, and never swaps in another', () => {
    expect(structure('get_item_sales', {}, 'best seller today')).toHaveProperty('refuse')
    expect(structure('compare_weeks', {}, 'compare this month with last month')).toHaveProperty('refuse')
    expect(structure('compare_weeks', {}, 'compare this week with the week before')).toHaveProperty('args')
    expect(structure('get_stock', {}, 'what stock is low today')).toEqual({ args: {} }) // stock is as it is now
  })
})

describe('the run uses that structure', () => {
  const store = 's1'
  const weeks = [
    { fy: 2027, week: 21, end: '2026-11-23', sales: 300 }, { fy: 2027, week: 20, end: '2026-11-16', sales: 200 },
    { fy: 2027, week: 19, end: '2026-11-09', sales: 100 }, { fy: 2027, week: 18, end: '2026-11-02', sales: 999 },
  ]
  // 1,500 items a week: the one that sells most in units sits beyond the first page of 1,000 the database hands back
  const items = (week: number): Row[] => [
    ...Array.from({ length: 1498 }, (_, i) => ({ item_code: `A${i}`, description: 'Filler', qty: 0, net_sales: 0 })),
    { item_code: 'DEAR', description: 'Garment rack', qty: week === 21 ? 3 : 0, net_sales: week === 21 ? 414.55 : 0 },
    { item_code: 'PEG', description: 'Peg', qty: week === 18 ? 500 : 4, net_sales: week === 18 ? 500 : 6.5 },
  ]
  const db: Db = {
    from(t: string) {
      const rows: Row[] = t === 'store_week' ? weeks.map((w) => ({ store_id: store, fy: w.fy, week: w.week, ty_sales: w.sales, ly_sales: 50, ty_trans: 10, qty_sold: 20, basket: 1 })) : t === 'sales_weeks' ? weeks.map((w) => ({ fy: w.fy, week: w.week, week_end: w.end })) : []
      let out = rows
      const b = { select: () => b, eq: (k: string, v: unknown) => { out = out.filter((r) => r[k] === v); return b }, order: () => b, limit: (n: number) => { out = out.slice(0, n); return b }, then: (res: (v: unknown) => unknown) => Promise.resolve({ data: out, error: null }).then(res) }
      return b
    },
    rpc: (_fn: string, a: Row = {}) => {
      const all = items(Number(a.p_week))
      const page = (from: number, to: number) => Promise.resolve({ data: all.slice(from, to + 1), error: null })
      return Object.assign(page(0, 999), { range: page })
    },
  }
  const session = { userId: 'u', email: 'e@x.y', roles: ['manager'], storeIds: [store], storeId: store, admin: false } as Session
  const ask = async (tool: string, question: string, planned: Row = {}) => {
    const t = buildTools(db)[tool]
    const shaped = structure(tool, planned, question)
    if ('refuse' in shaped) throw new Error(shaped.refuse)
    const r = forModel(await t.run({ ...shaped.args, store_id: store }, session), t.def)
    const text = t.template!(r, question)
    expect(checkOutput(text, { results: [r], question, otherStores: [], session, relevance: false })).toMatchObject({ ok: true }) // every figure said is in the data
    return { r, text }
  }
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-27T03:00:00Z')) })
  afterEach(() => { vi.useRealTimers() })

  it('"most sold item this month" adds up November\'s weeks and ranks by units, reading every page of items', async () => {
    const { text } = await ask('get_item_sales', 'most sold item this month')
    expect(text).toContain('November so far (weeks 19 to 21)'); expect(text).toContain('your most sold item was Peg (PEG), 12 sold for $19.5')
  })
  it('the same question about this week uses week 21 only', async () => {
    expect((await ask('get_item_sales', 'most sold item this week')).text).toContain('In week 21 your most sold item was Peg (PEG), 4 sold')
  })
  it('by money, the ranking and the wording change', async () => {
    expect((await ask('get_item_sales', 'top item by sales value this week')).text).toContain('top by sales value item was Garment rack (DEAR)')
  })
  it('last month is October', async () => {
    expect((await ask('get_item_sales', 'most sold item last month')).text).toContain('In October (week 18) your most sold item was Peg (PEG), 500 sold')
  })
  it('sales this month are the total of the month\'s weeks', async () => {
    expect((await ask('get_sales_report', 'What were our sales this month?')).text).toContain('In November so far (weeks 19 to 21) you sold $600. The same weeks last year was $150.')
  })
  it('a month with nothing loaded says so', async () => {
    expect((await ask('get_sales_report', 'sales in March')).text).toBe('I have no sales loaded for March.')
  })
})

describe('step one: the request is rewritten', () => {
  const gw = (content: string) => ({ models: [{ alias: 'router-small', fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true } as ModelRow], dataClass: 'synthetic' as const, timeoutMs: 200, providers: { a: (async () => ({ content, toolCalls: [], tokensIn: 1, tokensOut: 1 })) as unknown as Provider } })
  const tidy = (q: string, said: string) => resolveFollowUp(q, [], [], gw(said), [], true)
  it('spelling is fixed', async () => {
    expect(await tidy('mosr sold itme this month', 'What is the most sold item this month?')).toMatchObject({ changed: true, text: 'What is the most sold item this month?' })
  })
  it.each([
    ['loses the time period', 'most sold item this month', 'What is the most sold item?'],
    ['changes the time period', 'most sold item this month', 'What is the most sold item this week?'],
    ['loses a number', 'status of quote 1042', 'What is the status of the quote?'],
    ['answers instead', 'what are my sales', 'I can show you your sales.'],
    ['asks something else', 'most sold item', 'Which invoices are overdue right now?'],
  ])('a rewrite that %s is not used', async (_n, q, said) => { expect(await tidy(q, said)).toMatchObject({ changed: false, text: q }) })
  it.each(['hi', 'what can you do?', 'remind me to call Pat tomorrow at 3pm'])('"%s" is left as typed', async (q) => { expect(await tidy(q, 'x')).toMatchObject({ tried: false, text: q }) })
  it('likeness is high for a spelling fix and low for another sentence', () => {
    expect(alike('whta is my sles', 'What is my sales?')).toBeGreaterThan(0.5)
    expect(alike('what are my sales', 'Which invoices are overdue?')).toBeLessThan(0.5)
  })
})
