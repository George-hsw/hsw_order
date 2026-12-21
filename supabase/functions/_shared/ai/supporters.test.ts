// The Sales analyst and the Quote supporter through the real tool layer, the output check and the orchestrator.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'
import { checkOutput, checkToolArgs } from './guards'
import { forModel } from './minimise'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import { CAUTION_DOCUMENT, CAUTION_STOCK } from './quotes'
import { isAgentName, keywordRoute, route } from './router'
import { rulePlan } from './plan'
import { suggestionsFor } from './suggestions'
import type { AgentRow, ChatEvent, ModelRow, Provider, Session } from './types'

type Row = Record<string, unknown>
const A = 'store-a', B = 'store-b'
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
const iso = new Date().toISOString()
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10)

/** A stand-in for supabase-js that really filters (eq, in, or on doc_number, ilike), so store scoping is exercised, and lets rpc return by week. */
function fakeDb(data: Record<string, Row[]>, rpcs: Record<string, (a: Record<string, unknown>) => Row[]> = {}): Db {
  return {
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b, gte: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
        ilike: (k: string, pat: string) => { const needle = pat.replace(/%/g, '').toLowerCase(); rows = rows.filter((r) => String(r[k] ?? '').toLowerCase().includes(needle)); return b },
        or: (expr: string) => { const n = expr.match(/doc_number\.eq\.([A-Za-z0-9-]+)/)?.[1] ?? ''; rows = rows.filter((r) => r.doc_number === n || String(r.doc_number).endsWith(`-${n}`)); return b },
        order: (k: string, o?: { ascending?: boolean }) => { const d = o?.ascending === false ? -1 : 1; rows.sort((x, y) => (x[k]! > y[k]! ? d : x[k]! < y[k]! ? -d : 0)); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
      }
      return b
    },
    rpc: (fn: string, a: Record<string, unknown> = {}) => Promise.resolve({ data: rpcs[fn]?.(a) ?? [], error: null }),
  }
}

const data: Record<string, Row[]> = {
  store_week: [
    { store_id: A, fy: 2026, week: 45, ty_sales: 12000, ly_sales: 10000, ty_trans: 300, basket: 40, qty_sold: 900, gp_ty: 5000 },
    { store_id: A, fy: 2026, week: 44, ty_sales: 13500, ly_sales: 9000, ty_trans: 250, basket: 54, qty_sold: 800, gp_ty: 5500 },
    { store_id: A, fy: 2026, week: 43, ty_sales: 10000, ly_sales: 9500, ty_trans: 240, basket: 41, qty_sold: 700, gp_ty: 4000 },
    { store_id: B, fy: 2026, week: 45, ty_sales: 99999, ly_sales: 1, ty_trans: 1, basket: 1, qty_sold: 1, gp_ty: 1 },
  ],
  sales_weeks: [45, 44, 43].map((week) => ({ fy: 2026, week, week_end: today })),
  documents: [
    { id: 'q1', store_id: A, doc_type: 'Quote', doc_number: 'QUO-ALP-1042', status: 'open', total_cents: 125050, due_date: null, created_at: `${daysAgo(10)}T01:00:00Z`, fulfilment: null, customer_name: 'Pat Smith', customer_email: 'pat@example.com', valid_until: daysAgo(-5), lines: [{ code: 'TAN040', qty: '2' }, { code: 'ANA0001', qty: '' }] },
    { id: 'q2', store_id: A, doc_type: 'Quote', doc_number: 'QUO-ALP-1040', status: 'open', total_cents: 50000, due_date: null, created_at: `${daysAgo(40)}T01:00:00Z`, fulfilment: null, customer_name: 'Lee Jones', valid_until: daysAgo(5), lines: [] },
    { id: 'i1', store_id: A, doc_type: 'Tax Invoice', doc_number: 'INV-ALP-1043', status: 'part_paid', total_cents: 80000, due_date: daysAgo(3), created_at: `${daysAgo(20)}T01:00:00Z`, fulfilment: null, customer_name: 'Sam Wu', valid_until: '', lines: [] },
    { id: 'i2', store_id: A, doc_type: 'Tax Invoice', doc_number: 'INV-ALP-1046', status: 'open', total_cents: 64000, due_date: daysAgo(9), created_at: `${daysAgo(30)}T01:00:00Z`, fulfilment: null, archived_at: `${daysAgo(1)}T01:00:00Z`, customer_name: 'Archie Vee', valid_until: '', lines: [] }, // archived (123): in no list or total
    { id: 'c1', store_id: A, doc_type: 'Customer Order', doc_number: 'ORD-ALP-1044', status: 'open', total_cents: 30000, due_date: null, created_at: `${daysAgo(2)}T01:00:00Z`, fulfilment: 'to_order', customer_name: 'Kim Ho', valid_until: '', lines: [] },
    { id: 'm1', store_id: A, doc_type: 'Measurements', doc_number: 'MEA-ALP-1045', status: 'open', total_cents: 0, due_date: null, created_at: iso, fulfilment: null, customer_name: 'Zed', valid_until: '', lines: [] },
    { id: 'b1', store_id: B, doc_type: 'Quote', doc_number: 'QUO-BRV-1042', status: 'open', total_cents: 99999900, due_date: null, created_at: iso, fulfilment: null, customer_name: 'Other Store Customer', valid_until: '', lines: [{ code: 'SECRETB', qty: '9' }] },
  ],
  payments: [
    { store_id: A, document_id: 'i1', amount_cents: 30000, kind: 'deposit', paid_on: daysAgo(15) },
    { store_id: A, document_id: 'q1', amount_cents: 20000, kind: 'deposit', paid_on: daysAgo(8) },
    { store_id: B, document_id: 'b1', amount_cents: 777700, kind: 'deposit', paid_on: iso.slice(0, 10) },
  ],
  store_stock: [
    { store_id: A, item_code: 'TAN040', inventory: 5, qty_sold_not_posted: -2, qty_on_po: 4 },
    { store_id: A, item_code: 'ANA0001', inventory: 0, qty_sold_not_posted: 0, qty_on_po: 10 },
    { store_id: B, item_code: 'TAN040', inventory: 999, qty_sold_not_posted: 0, qty_on_po: 0 },
  ],
  sync_runs: [{ store_id: A, ok: true, finished_at: iso }],
}
const itemsByWeek: Record<number, Row[]> = {
  45: [{ item_code: 'Z1', description: 'Zed tub', qty: 30, net_sales: 900 }, { item_code: 'Z2', description: 'Zee crate', qty: 10, net_sales: 500 }],
  44: [{ item_code: 'Z1', description: 'Zed tub', qty: 10, net_sales: 300 }, { item_code: 'Z2', description: 'Zee crate', qty: 20, net_sales: 1000 }],
}
const tools = () => buildTools(fakeDb(data, { store_item_sales: (a) => itemsByWeek[Number(a.p_week)] ?? [] }))
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: [A], storeId: A, admin: false }
async function run(name: string, args: Record<string, unknown> = {}) {
  const t = tools()[name]
  const g = checkToolArgs(t.def, args, sess)
  if (!g.ok) throw new Error(g.reason)
  const r = await t.run(g.args, sess)
  return { t, r, shown: forModel(r, t.def) }
}
const guard = (text: string, shown: ReturnType<typeof forModel>[], question = 'x') => checkOutput(text, { results: shown, question, otherStores: ['Bravo Store'], session: sess })

describe('Sales analyst tools', () => {
  it('compare_weeks: this week against the week before and last year, for the caller\'s store only, with the cause worked out by code', async () => {
    const { r, shown } = await run('compare_weeks')
    const row = r.rows[0] as Row
    expect(row).toMatchObject({ week: 45, ty_sales: 12000, prev_week: 44, prev_sales: 13500, vs_prev: -1500, vs_prev_pct: -11.1, vs_prev_direction: 'down', vs_ly: 2000, vs_ly_pct: 20, vs_ly_direction: 'up', basket: 40 })
    expect((row.volume_effect as number) + (row.basket_effect as number)).toBe(-1500)
    expect(JSON.stringify(r)).not.toContain('99999')
    expect(Object.keys(shown.rows[0] as Row)).not.toContain('gp_ty')
  })
  it('a model that says "down 11.1%" is held to the data: the size is checked, the direction comes from the data, and an invented figure is blocked', async () => {
    const { shown } = await run('compare_weeks')
    expect(guard('Sales were $12000, down 11.1% on the week before and up 20% on last year.', [shown]).ok).toBe(true)
    expect(guard('Sales were $12000, down 13.4% on the week before.', [shown]).ok).toBe(false)
  })
  it('sales_trend: the weeks and the totals, best and worst, worked out by code', async () => {
    const { r } = await run('sales_trend', { weeks: 8 })
    expect(r.row_count).toBe(3)
    expect(r.summary).toMatchObject({ weeks: 3, total_sales: 35500, highest_week: 44, highest_week_sales: 13500, lowest_week: 43, lowest_week_sales: 10000, weeks_up: 1, weeks_down: 1, change_first_to_latest_pct: 20 })
  })
  it('sales_trend refuses an absurd number of weeks at the guard', () => {
    expect(checkToolArgs(tools().sales_trend.def, { weeks: 500 }, sess).ok).toBe(false)
  })
  it('item_movers: which items drove the change between the two weeks', async () => {
    const { r } = await run('item_movers')
    expect((r.rows as Row[]).map((x) => `${x.item_code}:${x.direction}:${x.sales_change}`)).toEqual(['Z1:up:600', 'Z2:down:-500'])
    expect(r.summary).toMatchObject({ total_sales_change: 100, week: 45, prev_week: 44 })
  })
  it('nothing loaded gives an empty result with a plain message, not an error', async () => {
    const empty = buildTools(fakeDb({ store_week: [] }))
    expect((await empty.compare_weeks.run({ store_id: A }, sess)).row_count).toBe(0)
    expect(empty.compare_weeks.whenEmpty).toMatch(/no sales figures/)
  })
})

describe('Quote supporter tools', () => {
  it('get_quote: one document by the number people say, with what is paid and owing, and only this store\'s', async () => {
    const { r } = await run('get_quote', { doc_number: '1042' })
    expect(r.row_count).toBe(1)
    expect(r.rows[0]).toMatchObject({ doc_number: 'QUO-ALP-1042', total: 1250.5, paid: 200, balance: 1050.5, status: 'open', expired: false, line_count: 2, items: [{ code: 'TAN040', qty: 2 }, { code: 'ANA0001', qty: 1 }] })
    expect(JSON.stringify(r)).not.toMatch(/SECRETB|999999|7777|Other Store/) // the other store's document with the same number is never reached
  })
  it('get_quote: customer name and email are on the screen row but never in what the model is shown', async () => {
    const { r, shown } = await run('get_quote', { doc_number: '1042' })
    expect((r.rows[0] as Row).customer_name).toBe('Pat Smith')
    expect(JSON.stringify(shown)).not.toMatch(/Pat Smith|pat@example|customer/)
  })
  it('get_quote: an unknown number, or a number with filter syntax in it, finds nothing and breaks nothing', async () => {
    expect((await run('get_quote', { doc_number: '9999' })).r.row_count).toBe(0)
    expect((await tools().get_quote.run({ store_id: A, doc_number: "1042),store_id.eq.store-b" }, sess)).row_count).toBe(0)
    expect(tools().get_quote.whenEmpty).toMatch(/Check the number/)
  })
  it('get_quote template: says what is saved, passes the output check, and promises nothing', async () => {
    const { t, shown } = await run('get_quote', { doc_number: '1042' })
    const text = t.template!(shown)
    expect(text).toContain('Quote QUO-ALP-1042 is open'); expect(text).toContain('$1050.5 is owing')
    expect(checkOutput(text, { results: [shown], question: 'x', otherStores: [], session: sess, relevance: false, caution: true }).ok).toBe(true)
  })
  it('find_quotes only=overdue: an invoice past its due date that is not fully paid, and nothing from a measurements record', async () => {
    const { r } = await run('find_quotes', { only: 'overdue' })
    expect((r.rows as Row[]).map((x) => x.doc_number)).toEqual(['INV-ALP-1043'])
    expect(r.rows[0]).toMatchObject({ balance: 500, overdue: true })
    expect(((await run('find_quotes')).r.rows as Row[]).some((x) => x.doc_type === 'Measurements')).toBe(false)
  })
  it('find_quotes: expired quotes, open quotes, and a customer search that finds the document without showing the name to the model', async () => {
    expect(((await run('find_quotes', { only: 'expired' })).r.rows as Row[]).map((x) => x.doc_number)).toEqual(['QUO-ALP-1040'])
    expect(((await run('find_quotes', { doc_type: 'Quote', status: 'open' })).r.rows as Row[]).map((x) => x.doc_number).sort()).toEqual(['QUO-ALP-1040', 'QUO-ALP-1042'])
    const byName = await run('find_quotes', { customer: 'smith' })
    expect((byName.r.rows as Row[]).map((x) => x.doc_number)).toEqual(['QUO-ALP-1042'])
    expect(JSON.stringify(byName.shown)).not.toMatch(/Smith|Pat/)
  })
  it('an archived invoice is in no search, count or total', async () => {
    expect(JSON.stringify((await run('find_quotes')).r)).not.toContain('INV-ALP-1046')
    expect(JSON.stringify((await run('find_quotes', { doc_type: 'Tax Invoice', status: 'open' })).r)).not.toContain('INV-ALP-1046')
    expect((await run('quote_summary')).r.summary).toMatchObject({ invoices_unpaid: 1, invoices_overdue: 1 })
  })
  it('quote_summary: counts and values worked out by code', async () => {
    const { r } = await run('quote_summary')
    expect(r.summary).toEqual({ quotes_open: 2, quotes_open_value: 1750.5, quotes_expired: 1, invoices_unpaid: 1, invoices_unpaid_balance: 500, invoices_overdue: 1, invoices_overdue_balance: 500, customer_orders_to_order: 1 })
  })
  it('check_quote_stock: each line against the store stock now, as a snapshot', async () => {
    const { r, t, shown } = await run('check_quote_stock', { doc_number: '1042' })
    expect((r.rows as Row[]).map((x) => `${x.item_code}:${x.needed}/${x.actual_stock}:${x.enough}`)).toEqual(['TAN040:2/5:true', 'ANA0001:1/0:false'])
    expect(r.summary).toEqual({ lines: 2, short_lines: 1, unknown_lines: 0 })
    expect(JSON.stringify(r)).not.toContain('999') // the other store's stock
    expect(checkOutput(t.template!(shown), { results: [shown], question: 'x', otherStores: [], session: sess, relevance: false, caution: true }).ok).toBe(true)
  })
  it('a document in another store is reached by no tool, even with the right number', async () => {
    const other = await tools().get_quote.run({ store_id: B, doc_number: '1042' }, { ...sess, storeId: B })
    expect((other.rows[0] as Row).doc_number).toBe('QUO-BRV-1042') // only because the caller was given store B here: the store comes from the signed session, never the model
    expect(checkToolArgs(tools().get_quote.def, { store_id: B, doc_number: '1042' }, sess).ok).toBe(false)
  })
})

describe('routing, rules and chips', () => {
  const agent = (name: AgentRow['agent'], tools: string[]): AgentRow => ({ agent: name, version: 2, status: 'active', allowed_roles: ['manager', 'store'], allowed_tools: tools, model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } })
  const quotes = agent('quotes', ['find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock'])
  const sales = agent('sales', ['get_sales_report', 'avg_sales', 'get_item_sales', 'compare_weeks', 'sales_trend', 'item_movers'])
  const plan = (q: string, a: AgentRow) => { const p = rulePlan(q, a, () => false); return p ? { tool: p.tool, args: p.args } : null }
  it.each([
    ['What is the status of quote 1042?', 'get_quote', { doc_number: '1042' }],
    ['look up invoice INV-ALP-1043', 'get_quote', { doc_number: 'INV-ALP-1043' }],
    ['Is there enough stock for quote 1042?', 'check_quote_stock', { doc_number: '1042' }],
    ['Which invoices are overdue?', 'find_quotes', { only: 'overdue' }],
    ['show me expired quotes', 'find_quotes', { only: 'expired' }],
    ['who still owes us money', null, null],
    ['what is unpaid right now', 'find_quotes', { only: 'unpaid' }],
    ['list our open quotes', 'find_quotes', { doc_type: 'Quote', status: 'open' }],
    ['give me a summary of quotes and invoices', 'quote_summary', {}],
    ['any customer orders waiting?', 'find_quotes', { doc_type: 'Customer Order' }],
  ])('quotes: "%s"', (q, tool, args) => { expect(plan(q as string, quotes)).toEqual(tool ? { tool, args } : null) })
  it.each([
    ['Compare our sales last week with the week before and last year', 'compare_weeks', {}],
    ['Why were sales down last week?', 'compare_weeks', {}],
    ['What is the trend in our sales over the last 12 weeks?', 'sales_trend', { weeks: 12 }],
    ['how are sales trending', 'sales_trend', { weeks: 8 }],
    ['Which items moved the most compared with the week before?', 'item_movers', {}],
    ['What drove the change in sales?', 'item_movers', {}],
    ['What were our sales last week?', 'get_sales_report', { week: 'latest' }],
    ['What is our average weekly sales?', 'avg_sales', {}],
  ])('sales: "%s"', (q, tool, args) => { expect(plan(q as string, sales)).toEqual({ tool, args }) })
  it('the new tools are used only by an agent version that lists them', () => {
    expect(rulePlan('What is the status of quote 1042?', agent('quotes', []), () => false)).toBeNull()
    expect(rulePlan('Compare our sales with last year', agent('sales', ['get_sales_report']), () => false)).toBeNull() // not a tool this version has: the small model plans from the tools it does have
  })
  it('routing: quotes and sales words go to their agents; a customer order is a quote matter, a stock order is not', () => {
    expect(keywordRoute('What is the status of quote 1042?')).toBe('quotes')
    expect(keywordRoute('Which invoices are overdue?')).toBe('quotes')
    expect(keywordRoute('any customer orders waiting?')).toBe('quotes')
    expect(keywordRoute('how are sales trending')).toBe('sales')
    expect(keywordRoute('Which items moved the most?')).toBe('sales')
    expect(keywordRoute('Draft an order for vendor V100')).toBe('orders')
  })
  it('chips: spread across agents, only for tools an agent really has, and never crowding one agent out', () => {
    const s: Session = { ...sess, roles: ['manager'] }
    const chips = suggestionsFor([quotes, sales, agent('orders', ['get_orders', 'get_stock', 'find_items'])], s)
    expect(new Set(chips.map((c) => c.agent))).toEqual(new Set(['sales', 'quotes', 'orders']))
    expect(chips.map((c) => c.id)).toContain('quotes-overdue'); expect(chips.map((c) => c.id)).toContain('sales-compare')
    expect(suggestionsFor([agent('quotes', ['get_quote'])], s).map((c) => c.id)).toEqual(['quotes-lookup'])
    expect(chips.length).toBeLessThanOrEqual(10)
  })
})

describe('through the orchestrator: caution and no model for a lookup', () => {
  const model = (alias: ModelRow['alias']): ModelRow => ({ alias, fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
  const quotesAgent: AgentRow = { agent: 'quotes', version: 2, status: 'active', allowed_roles: ['manager'], allowed_tools: ['find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock'], model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
  const go = async (q: string, replies: { plan?: string; answer?: string } = {}) => {
    const sent: string[] = []
    const provider: Provider = async (m, req) => { sent.push(m.alias); return { content: m.alias === 'router-small' ? (replies.plan ?? '{"tool":"find_quotes","args":{"customer":"smith"}}') : (replies.answer ?? 'ok'), toolCalls: [], tokensIn: 10, tokensOut: 5 } }
    const deps: Deps = {
      gateway: { models: [model('chat-primary'), model('router-small')], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 },
      agents: [quotesAgent], tools: tools(), prompt: () => 'sys', audit: () => {},
      usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 },
      rate: new RateLimiter(100), otherStores: ['Bravo Store'],
    }
    const ev: ChatEvent[] = []; for await (const e of runChat(q, sess, deps)) ev.push(e)
    return { ev, sent, text: ev.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join(' ') }
  }
  it('a document lookup is answered from a template, with no model, a source, and the fixed caution at the end', async () => {
    const { ev, sent, text } = await go('What is the status of quote 1042?')
    expect(sent).toEqual([])
    expect(text).toContain('Quote QUO-ALP-1042 is open'); expect(text.endsWith(CAUTION_DOCUMENT)).toBe(true)
    expect((ev.find((e) => e.type === 'sources') as { items: { label: string }[] }).items[0].label).toBe('A saved quote or invoice and its payments')
  })
  it('a stock check says it is a snapshot, in code', async () => {
    const { text } = await go('Is there enough stock for quote 1042?')
    expect(text).toContain('does not cover 1'); expect(text.endsWith(CAUTION_STOCK)).toBe(true)
  })
  it('a model-written answer that promises something is held back, whatever the data says', async () => {
    const { ev, text } = await go('What quotes does Smith have?', { answer: 'Yes, I guarantee the stock is reserved for you.' })
    expect(ev.some((e) => e.type === 'guardrail_block' && e.layer === 'output')).toBe(true)
    expect(text).not.toMatch(/guarantee|reserved/i)
  })
  it('a careful model-written answer is shown, with the caution added', async () => {
    const { text } = await go('What quotes does Smith have?', { answer: 'There is 1 matching quote, QUO-ALP-1042, and it is open.' })
    expect(text).toContain('QUO-ALP-1042'); expect(text.endsWith(CAUTION_DOCUMENT)).toBe(true)
  })
  it('another store by name is refused before anything runs', async () => {
    const { ev, sent } = await go('What quotes does Bravo Store have open?')
    expect(ev.find((e) => e.type === 'guardrail_block')).toMatchObject({ layer: 'policy' }); expect(sent).toEqual([])
  })
})

describe('page awareness: the screen is a hint, never an override', () => {
  const agent = (name: AgentRow['agent'], tools: string[]): AgentRow => ({ agent: name, version: 2, status: 'active', allowed_roles: ['manager'], allowed_tools: tools, model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } })
  const gw = { models: [], providers: {}, dataClass: 'synthetic' as const, timeoutMs: 50 }
  it('with no deciding word, or a tie, the screen decides (and no model call is needed)', async () => {
    expect(await route('how are we doing?', gw, 'sales')).toEqual({ agent: 'sales', by: 'page' })
    expect(await route('Is there enough stock for quote 1042?', gw, 'orders')).toMatchObject({ agent: 'quotes' }) // two keywords for quotes beat one for orders
    expect(await route('what about the invoice stock', gw, 'quotes')).toEqual({ agent: 'quotes', by: 'page' }) // a tie: the screen breaks it
    expect(await route('what about the invoice stock', gw, 'orders')).toMatchObject({ agent: null }) // except an order screen: it asks
  })
  it('a clear keyword always wins over the screen', async () => {
    expect(await route('what is low on stock?', gw, 'sales')).toEqual({ agent: 'orders', by: 'keyword' })
    expect(await route('which invoices are overdue?', gw, 'sales')).toEqual({ agent: 'quotes', by: 'keyword' })
  })
  it('only real agent names are accepted as a hint', () => {
    for (const ok of ['sales', 'quotes', 'orders', 'ops', 'analytics', 'space']) expect(isAgentName(ok)).toBe(true)
    for (const bad of ['', 'admin', '__proto__', 'sales; drop table', 5, null, undefined, ['sales']]) expect(isAgentName(bad)).toBe(false)
  })
  it('chips: a screen that belongs to one agent offers only that agent\'s questions; the start screen mixes every agent with the day\'s plan first', () => {
    const s: Session = { ...sess, roles: ['manager'] }
    const planner = agent('planner', ['daily_brief', 'my_reminders', 'draft_reminder'])
    const all = [agent('sales', ['get_sales_report', 'avg_sales', 'get_item_sales', 'compare_weeks', 'sales_trend', 'item_movers']), agent('quotes', ['find_quotes', 'get_quote', 'quote_summary']), agent('orders', ['get_orders', 'get_stock', 'find_items']), planner]
    expect(new Set(suggestionsFor(all, s, 10, 'sales').map((c) => c.agent))).toEqual(new Set(['sales']))
    expect(new Set(suggestionsFor(all, s, 10, 'quotes').map((c) => c.agent))).toEqual(new Set(['quotes']))
    expect(new Set(suggestionsFor(all, s, 10, 'orders').map((c) => c.agent))).toEqual(new Set(['orders']))
    const home = suggestionsFor(all, s, 10, 'planner')
    expect(home[0].id).toBe('planner-today')
    expect(new Set(home.map((c) => c.agent))).toEqual(new Set(['planner', 'sales', 'quotes', 'orders']))
    expect(home).toHaveLength(new Set(home.map((c) => c.id)).size) // nothing twice
    expect(suggestionsFor(all, s, 10)).toEqual(suggestionsFor(all, s, 10, null)) // no screen: as before
    expect(suggestionsFor(all, s, 10, 'ops')).toEqual(suggestionsFor(all, s, 10)) // a screen whose agent this person cannot use changes nothing
  })
})

describe('the vendor chosen on the screen', () => {
  const orders: AgentRow = { agent: 'orders', version: 2, status: 'active', allowed_roles: ['manager'], allowed_tools: ['draft_order'], model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
  const asked = async (q: string, screenVendor?: string) => {
    let used: unknown = null
    const draft = tools().draft_order
    const deps: Deps = {
      gateway: { models: [], providers: {}, dataClass: 'synthetic', timeoutMs: 500 },
      agents: [orders], tools: { draft_order: { ...draft, run: async (a) => { used = a.vendor_no; return { rows: [], as_of: new Date().toISOString(), row_count: 0 } } } }, prompt: () => 'sys', audit: () => {},
      usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 },
      rate: new RateLimiter(100), otherStores: [], screenVendor,
    }
    for await (const _ of runChat(q, sess, deps)) { /* only the lookup is checked */ }
    return used
  }
  it('is used for a draft order that names none', async () => { expect(await asked('Draft an order', 'V200')).toBe('V200') })
  it('gives way to a vendor named in the question', async () => { expect(await asked('Draft an order for vendor V100', 'V200')).toBe('V100') })
})
