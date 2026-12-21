// The outlook tools through the real tool layer: the figures come from the data by code, the store is the caller's own, and the words come from a template.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'
import { rulePlan } from './plan'
import { forModel } from './minimise'
import { keywordRoute } from './router'
import { checkOutput, cleanAnswer } from './guards'
import { suggestionsFor } from './suggestions'
import type { AgentRow, Session } from './types'

type Row = Record<string, unknown>
const A = 'store-a', B = 'store-b'
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
const iso = new Date().toISOString()

function fakeDb(data: Record<string, Row[]>): Db {
  return {
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b, gte: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
        order: (k: string, o?: { ascending?: boolean }) => { const d = o?.ascending === false ? -1 : 1; rows.sort((x, y) => (x[k]! > y[k]! ? d : x[k]! < y[k]! ? -d : 0)); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
  }
}

// 13 loaded weeks (weeks 33 to 45). Item ECH100 sold 6 a week for nine weeks and 10 a week for the last four: 13-week average (9 x 6 + 4 x 10) / 13 = 7.2.
const weeks = Array.from({ length: 13 }, (_, i) => 33 + i)
const sold = (w: number) => (w >= 42 ? 10 : 6)
const data: Record<string, Row[]> = {
  store_week: [...weeks.map((week) => ({ store_id: A, fy: 2026, week, ty_sales: week >= 42 ? 15000 : 10000 })), { store_id: B, fy: 2026, week: 45, ty_sales: 99999 }],
  sales_weeks: weeks.map((week) => ({ fy: 2026, week, week_end: today })),
  sales_item_week: [...weeks.map((week) => ({ store_id: A, fy: 2026, week, item_code: 'ECH100', qty: sold(week) })), { store_id: A, fy: 2026, week: 45, item_code: 'ECH200', qty: 3 }, { store_id: B, fy: 2026, week: 45, item_code: 'ECH100', qty: 500 }],
  store_stock: [
    { store_id: A, item_code: 'ECH100', inventory: 18, qty_sold_not_posted: -2, qty_on_po: 6, transfer_in: 0, moq: 6, vendor_no: 'V1' },
    { store_id: A, item_code: 'ECH200', inventory: 5, qty_sold_not_posted: 0, qty_on_po: 0, transfer_in: 0, moq: 1 },
    { store_id: B, item_code: 'ECH100', inventory: 999, qty_sold_not_posted: 0, qty_on_po: 0, transfer_in: 0, moq: 1 },
  ],
  items: [{ code: 'ECH100', description: 'Echo storage tub' }, { code: 'ECH200', description: 'Echo basket' }],
  store_prefs: [{ store_id: A, cover_weeks: 4 }],
  vendor_cover: [] as Row[],
  sync_runs: [{ store_id: A, ok: true, finished_at: iso }],
}
const sess = { userId: 'u', email: 'a@b.c', storeId: A, storeIds: [A], roles: ['manager'], admin: false } as unknown as Session
const tools = () => buildTools(fakeDb(data))

describe('item_outlook', () => {
  it('works the figures out in code: 7.2 a week, 94 over 13 weeks, 24 on hand lasts 3 weeks, a saved 4 weeks counts as 8, which needs 58 so 36 more in boxes of 6', async () => {
    const r = await tools().item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)
    expect(r.rows[0]).toMatchObject({ item_code: 'ECH100', weeks_of_history: 13, rate_per_week: 7.2, recent_rate_per_week: 10, trend: 'up', next_13_weeks: 94, in_stock: 18, on_order: 6, stock_lasts_weeks: 3, cover_target_weeks: 8, suggested_order: 36, moq: 6 })
  })
  it('stock is the LS inventory: Qty. Sold not Posted is not taken off, whatever its sign', async () => {
    const pos = buildTools(fakeDb({ ...data, store_stock: [{ ...(data.store_stock[0]), qty_sold_not_posted: 2 }] }))
    expect(((await pos.item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)).rows[0] as Row).in_stock).toBe(18)
  })
  it('a week with no row counts as nothing sold: ECH200 sold 3 in one of 13 weeks', async () => {
    const r = await tools().item_outlook.run({ store_id: A, item_code: 'ECH200' }, sess)
    expect(r.rows[0]).toMatchObject({ rate_per_week: 0.2, next_13_weeks: 3, stock_lasts_weeks: 21, suggested_order: 0 })
  })
  it('only the caller\'s own store: the other store\'s numbers never appear, and an item it does not stock has no outlook', async () => {
    const r = await tools().item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)
    expect(JSON.stringify(r)).not.toMatch(/500|999|99999/)
    expect((await tools().item_outlook.run({ store_id: A, item_code: 'NOPE1' }, sess)).row_count).toBe(0)
  })
  it('refuses a code that is not a code, and says it plainly when there is nothing to show', async () => {
    expect((await tools().item_outlook.run({ store_id: A, item_code: "x'; drop table items;--" }, sess)).row_count).toBe(0)
    expect(tools().item_outlook.whenEmpty).toMatch(/at least 4/)
  })
  it('the template reads the figures back exactly, with the caveat and the data time', async () => {
    const t = tools().item_outlook
    const text = t.template!(await t.run({ store_id: A, item_code: 'ECH100' }, sess))
    expect(text).toContain('expect about 7.2 sales a week (the average of the last 13 weeks), so about 94 sold over the next 13 weeks')
    expect(text).toContain('running higher, at 10 a week')
    expect(text).toContain('With 18 in stock and 6 on order, that lasts about 3 weeks')
    expect(text).toContain('To hold 8 weeks you would order 36 (it comes in boxes of 6)')
    expect(text).toContain('no seasonal lift'); expect(text).toContain('Data as of')
  })
})

describe('item_outlook: every way of having nothing to show says its own reason', () => {
  const run = (d: Record<string, Row[]>, code: string) => buildTools(fakeDb(d)).item_outlook.run({ store_id: A, item_code: code }, sess)
  it('no code, no weeks loaded, an item the store does not stock and too little history are four different messages, and a good item has none', async () => {
    const none = await run(data, '')
    expect(none.note).toMatch(/Which item\?/)
    const noWeeks = await run({ ...data, store_week: [], sales_weeks: [] }, 'ECH100')
    expect(noWeeks.note).toMatch(/no weeks of sales loaded/)
    const unstocked = await run(data, 'NOPE99')
    expect(unstocked.note).toMatch(/not on this store's stock list/)
    const shortHist = await run({ ...data, store_week: weeks.slice(-2).map((week) => ({ store_id: A, fy: 2026, week, ty_sales: 1 })), sales_weeks: weeks.slice(-2).map((week) => ({ fy: 2026, week, week_end: today })) }, 'ECH100')
    expect(shortHist.note).toMatch(/only 2 weeks of sales loaded.*at least 4/)
    expect(new Set([none.note, noWeeks.note, unstocked.note, shortHist.note]).size).toBe(4)
    const good = await run(data, 'ECH100')
    expect(good.row_count).toBe(1); expect(good.note).toBeUndefined()
  })
  it('none of them claims stale inventory or a numerical failure', async () => {
    for (const r of [await run(data, ''), await run(data, 'NOPE99')]) expect(r.note).not.toMatch(/out of date|stale|calculation|error/i)
  })
})

describe('item_outlook: the vendor weeks win over the store target', () => {
  it('a vendor set to 13 weeks: 13 x 7.2 = 93.6 less 24 on hand needs 69.6, so 72 in boxes of 6; other vendors are unchanged', async () => {
    const withVendor = buildTools(fakeDb({ ...data, vendor_cover: [{ vendor_no: 'V1', cover_weeks: 13 }, { vendor_no: 'V2', cover_weeks: 2 }] }))
    const r = await withVendor.item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)
    expect(r.rows[0]).toMatchObject({ cover_target_weeks: 13, suggested_order: 72 })
    const other = buildTools(fakeDb({ ...data, vendor_cover: [{ vendor_no: 'V2', cover_weeks: 2 }] }))
    expect(((await other.item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)).rows[0] as Row).cover_target_weeks).toBe(8)
  })
})

describe('sales_outlook', () => {
  it('carries the 13-week average forward: (9 x 10,000 + 4 x 15,000) / 13 = 11,538.46 a week, 150,000 over 13 weeks', async () => {
    const r = await tools().sales_outlook.run({ store_id: A }, sess)
    expect(r.rows[0]).toMatchObject({ weeks_of_history: 13, average_weekly_sales: 11538.46, next_13_weeks_sales: 150000, trend: 'up' })
    expect(JSON.stringify(r)).not.toMatch(/99999/)
  })
  it('too few weeks is an empty result, not an error', async () => {
    const few = buildTools(fakeDb({ ...data, store_week: data.store_week.slice(0, 2) }))
    expect((await few.sales_outlook.run({ store_id: A }, sess)).row_count).toBe(0)
  })
})

describe('asking for an outlook', () => {
  const agent = (tools: string[]): AgentRow => ({ agent: 'sales', version: 2, status: 'active', allowed_roles: ['store', 'manager', 'admin'], allowed_tools: tools, model_alias: 'chat-primary', prompt_version: '1.2.0' } as unknown as AgentRow)
  const sales = agent(['get_sales_report', 'compare_weeks', 'item_outlook', 'sales_outlook'])
  const plan = (q: string, a = sales) => rulePlan(q, a, () => true)
  it.each([
    ['Will ECH100 run out in the next few weeks?', 'item_outlook', { item_code: 'ECH100' }],
    ['What is the outlook for item ech100', 'item_outlook', { item_code: 'ECH100' }],
    ['how long will ECH200 last', 'item_outlook', { item_code: 'ECH200' }],
    ['What is the outlook for item 9300633', 'item_outlook', { item_code: '9300633' }],
    ['What is the outlook for item number 12345678?', 'item_outlook', { item_code: '12345678' }],
    ['What is our sales outlook for the next 13 weeks?', 'sales_outlook', {}],
    ['give me a forecast', 'sales_outlook', {}],
  ])('"%s"', (q, tool, args) => { expect(plan(q)).toMatchObject({ tool, args, narrate: 'template' }) })
  it('an agent version that does not list the tools never plans them', () => {
    expect(plan('What is our sales outlook for the next 13 weeks?', agent(['get_sales_report']))).toBeNull()
  })
  it('the suggestions offer the outlook only where the agent has the tool', () => {
    const s = { userId: 'u', email: 'a@b.c', storeId: A, storeIds: [A], roles: ['manager'], admin: false } as unknown as Session
    expect(suggestionsFor([sales], s, 20).map((x) => x.id)).toEqual(expect.arrayContaining(['sales-outlook', 'item-outlook']))
    expect(suggestionsFor([agent(['get_sales_report'])], s, 20).map((x) => x.id)).not.toContain('sales-outlook')
  })
})

describe('the written outlook passes the output check (a template answer skips only the off-topic test, as in the pipeline)', () => {
  it.each([['item_outlook', { store_id: A, item_code: 'ECH100' }, 'Will ECH100 run out?'], ['sales_outlook', { store_id: A }, 'What is our sales outlook for the next 13 weeks?']] as const)('%s', async (name, args, question) => {
    const t = tools()[name]
    const r = await t.run(args as never, sess)
    const text = t.template!(r)
    const v = checkOutput(text, { results: [r], question, otherStores: ['Bravo Store'], session: sess, relevance: false })
    expect(v.ok, JSON.stringify(v)).toBe(true)
    expect(cleanAnswer(text)).toContain(name === 'sales_outlook' ? '$11,538' : '7.2')
  })
})

describe('the answer is checked against only what the model-facing fields carry', () => {
  it.each([['item_outlook', { store_id: A, item_code: 'ECH100' }], ['sales_outlook', { store_id: A }]] as const)('%s: every figure in the written answer is in the fields the guard sees', async (name, args) => {
    const t = tools()[name]
    const r = await t.run(args as never, sess)
    const text = t.template!(r)
    const seen = forModel(r, t.def) // the minimised rows, as the pipeline passes them on
    const v = checkOutput(text, { results: [seen], question: 'outlook', otherStores: [], session: sess, relevance: false })
    expect(v.ok, JSON.stringify(v)).toBe(true)
  })
  it('the router sends outlook and forecast questions to the sales agent', () => {
    for (const q of ['What is the outlook for FOX100?', 'give me a forecast', 'sales projection please']) expect(keywordRoute(q)).toBe('sales')
  })
})

describe('what is private to a person is never put in the shared cache', () => {
  it('the tools that read a person\'s own reminders opt out of the cache, whose key has no user in it', () => {
    const t = tools()
    for (const name of ['my_reminders', 'daily_brief', 'draft_reminder'] as const) expect(t[name].noCache, name).toBe(true)
  })
})

describe('asking for a graph', () => {
  const sales: AgentRow = { agent: 'sales', version: 2, status: 'active', allowed_roles: ['store', 'manager', 'admin'], allowed_tools: ['sales_trend', 'compare_weeks', 'get_sales_report'], model_alias: 'chat-primary', prompt_version: '1.2.0' } as unknown as AgentRow
  const plan = (q: string) => rulePlan(q, sales, () => false)
  it.each([
    ['Show me a graph of our sales', { weeks: 13 }], ['chart the sales for the last 8 weeks', { weeks: 8 }], ['Can you plot revenue over 20 weeks', { weeks: 20 }],
    ['visualise the sales trend', { weeks: 13 }], ['sales graph please', { weeks: 13 }],
  ])('"%s" fetches the trend with a window to draw', (q, args) => { expect(plan(q)).toMatchObject({ tool: 'sales_trend', args }) })
  it('the weekly figures behind an outlook come with it, so a chart can be drawn from the data', async () => {
    const r = await tools().item_outlook.run({ store_id: A, item_code: 'ECH100' }, sess)
    expect((r.rows[0] as Row).weekly).toEqual([6, 6, 6, 6, 6, 6, 6, 6, 6, 10, 10, 10, 10])
    const s = await tools().sales_outlook.run({ store_id: A }, sess)
    expect(((s.rows[0] as Row).weekly as number[]).length).toBe(13)
  })
})

describe('a graph asked for with no subject', () => {
  const sales = { agent: 'sales', version: 2, status: 'active', allowed_roles: ['store', 'manager', 'admin'], allowed_tools: ['sales_trend', 'get_sales_report'], model_alias: 'chat-primary', prompt_version: '1.2.0' } as unknown as AgentRow
  it.each(['can you create a graph?', 'draw a chart', 'plot it'])('"%s" draws the 13-week sales trend', (q) => { expect(rulePlan(q, sales, () => false)).toMatchObject({ tool: 'sales_trend', args: { weeks: 13 } }) })
})
