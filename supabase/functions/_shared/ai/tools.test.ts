import { describe, expect, it } from 'vitest'
import { byStore, findings } from '../../../../src/lib/analytics/model'
import { buildTools, sessionFor } from './tools'
import type { Db } from './tools'
import { checkToolArgs, stripCosts } from './guards'
import { forModel } from './minimise'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import type { AgentRow, ChatEvent, ModelRow, Provider, Session } from './types'

type Row = Record<string, unknown>
/** A tiny stand-in for supabase-js: chainable, and it really filters on eq, so store scoping is exercised. */
function fakeDb(data: Record<string, Row[]>, rpcs: Record<string, (a: Record<string, unknown>) => Row[]> = {}): Db & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    from(t: string) {
      let rows = [...(data[t] ?? [])]
      const b = {
        select: () => b,
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
        gte: () => b,
        order: (k: string, o?: { ascending?: boolean }) => { const dir = o?.ascending === false ? -1 : 1; rows.sort((x, y) => (x[k]! > y[k]! ? dir : x[k]! < y[k]! ? -dir : 0)); return b },
        limit: (n: number) => { rows = rows.slice(0, n); return b },
        then: (res: (v: unknown) => unknown) => { calls.push(t); return Promise.resolve({ data: rows, error: null }).then(res) },
      }
      return b
    },
    rpc: (fn: string, a: Record<string, unknown> = {}) => { calls.push(fn); return Promise.resolve({ data: rpcs[fn]?.(a) ?? [], error: null }) },
  }
}

const A = 'store-a', B = 'store-b'
const now = new Date().toISOString()
const data = {
  store_week: [
    { store_id: A, fy: 2026, week: 45, ty_sales: 50000.5, ly_sales: 40000, ty_trans: 300, basket: 166.67, qty_sold: 900, gp_ty: 20000 },
    { store_id: A, fy: 2026, week: 44, ty_sales: 48000, ly_sales: 41000, ty_trans: 290, basket: 165, qty_sold: 850, gp_ty: 19000 },
    { store_id: B, fy: 2026, week: 45, ty_sales: 99999, ly_sales: 1, ty_trans: 1, basket: 1, qty_sold: 1, gp_ty: 1 },
  ],
  sales_weeks: [{ fy: 2026, week: 45, week_end: now.slice(0, 10) }, { fy: 2026, week: 44, week_end: now.slice(0, 10) }],
  order_summaries: [
    { store_id: A, status: 'ordered', nav_ref: 'PO1', created_at: '2026-11-01', ordered_at: '2026-11-02', lines: 3, units: 30, cost: 500 },
    { store_id: A, status: 'open', nav_ref: null, created_at: '2026-11-10', ordered_at: null, lines: 1, units: 5, cost: 80 },
    { store_id: B, status: 'ordered', nav_ref: 'PO9', created_at: '2026-11-01', ordered_at: '2026-11-02', lines: 9, units: 900, cost: 9000 },
  ],
  store_stock: [
    { store_id: A, item_code: 'X1', inventory: 14, qty_sold_not_posted: -3, qty_on_po: 2, moq: 1, store_cost: 7 },
    { store_id: A, item_code: 'X2', inventory: 24, qty_sold_not_posted: 2, qty_on_po: 0, moq: 6, store_cost: 9 },
    { store_id: B, item_code: 'X1', inventory: 999, qty_sold_not_posted: 0, qty_on_po: 0, moq: 1, store_cost: 1 },
  ],
  sync_runs: [{ store_id: A, ok: true, finished_at: now }],
  app_users: [{ user_id: 'u1', active: true, is_admin: false, sees_all_sales: false, is_operations: false, must_change_password: false }, { user_id: 'u2', active: true, is_admin: true, sees_all_sales: false, is_operations: true, must_change_password: false }, { user_id: 'u3', active: true, is_admin: false, sees_all_sales: false, is_operations: false, must_change_password: true }],
  store_members: [{ user_id: 'u1', store_id: A, role: 'manager' }],
}
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: [A], storeId: A, admin: false }
const tools = () => buildTools(fakeDb(data, { store_item_sales: (a) => [{ item_code: 'Z1', description: 'Zed', qty: 5, net_sales: 100, store_rank: 2, inventory: 8, store: a.p_store }, { item_code: 'Z2', description: 'Zee', qty: 9, net_sales: 300, store_rank: 1, inventory: 3 }] }), { findings, byStore })

async function run(name: string, args: Record<string, unknown> = {}, s = sess) {
  const t = tools()[name]
  const g = checkToolArgs(t.def, args, s)
  if (!g.ok) throw new Error(g.reason)
  return { t, r: await t.run(g.args, s) }
}

describe('real tools', () => {
  it('sales: latest week for the caller\'s store only, with a template that uses only data', async () => {
    const { t, r } = await run('get_sales_report')
    expect(r.rows).toHaveLength(1); expect((r.rows[0] as Row).week).toBe(45); expect((r.rows[0] as Row).ty_sales).toBe(50000.5)
    expect(t.template!(forModel(r, t.def))).toBe(`In week 45 you sold $50000.5. The same week last year was $40000. Data as of ${new Date(`${now.slice(0, 10)}T23:59:59Z`).toISOString()}.`)
    expect(((await run('get_sales_report', { week: 'previous' })).r.rows[0] as Row).week).toBe(44)
  })
  it('sales: never returns another store\'s figures', async () => {
    const { r } = await run('get_sales_report', {}, { ...sess, storeId: A })
    expect(JSON.stringify(r)).not.toContain('99999')
  })
  it('avg_sales: the average is worked out by code', async () => {
    const { r } = await run('avg_sales', { weeks: 2 })
    expect(r.summary).toEqual({ weeks: 2, average_weekly_sales: 49000.25 })
  })
  it('item sales: top items by sales, one store', async () => {
    const { r } = await run('get_item_sales')
    expect((r.rows as Row[]).map((x) => x.item_code)).toEqual(['Z2', 'Z1'])
    expect(((await run('get_item_sales', { item_code: 'Z1' })).r.rows as Row[]).map((x) => x.item_code)).toEqual(['Z1'])
  })
  it('orders: own store, filtered by status, newest first; cost stripped for Store role', async () => {
    const { t, r } = await run('get_orders', { status: 'ordered' })
    expect(r.row_count).toBe(1); expect((r.rows[0] as Row).nav_ref).toBe('PO1')
    const all = (await run('get_orders')).r
    expect((all.rows as Row[]).map((x) => x.status)).toEqual(['open', 'ordered'])
    expect(JSON.stringify(stripCosts(all.rows, t.def, { ...sess, roles: ['store'] }))).not.toContain('"cost"')
    expect(t.template!(forModel(all, t.def))).toContain('35 units')
  })
  it('stock: actual stock is the LS inventory, sold-not-posted is not taken off, lowest first, other store excluded', async () => {
    const { r } = await run('get_stock')
    expect((r.rows as Row[]).map((x) => [x.item_code, x.actual_stock])).toEqual([['X1', 14], ['X2', 24]])
    const one = await run('get_stock', { item_code: 'X1' })
    expect(one.t.template!(forModel(one.r, one.t.def))).toContain('X1: 14 in stock')
  })
  it('the model sees no cost and no sold-not-posted figure', async () => {
    const { t, r } = await run('get_stock')
    const sent = JSON.stringify(forModel(r, t.def))
    expect(sent).not.toContain('store_cost'); expect(sent).not.toContain('inventory')
  })
  it('analytics tools reuse the app\'s own findings and byStore', async () => {
    const db = fakeDb({ app_events: [{ id: 1, at: now, email: 'x@y.z', store_id: A, session_id: 's', kind: 'order_copied', detail: {}, device: 'd', device_id: 'dev' }], stores_basic: [{ id: A, name: 'Alpha' }] })
    const t = buildTools(db, { findings, byStore })
    const r = await t.analytics_by_store.run({ days: 7, store_id: null }, sess)
    expect(r.rows[0]).toMatchObject({ store: 'Alpha', copied: 1 })
    expect(JSON.stringify(forModel(r, t.analytics_by_store.def))).not.toContain(A)
  })
})

describe('session comes from the database', () => {
  it('builds roles and stores from rows, ignores an unauthorised requested store, refuses inactive or must-change-password users', async () => {
    const db = fakeDb(data)
    expect(await sessionFor(db, 'u1', 'a@b.c', B)).toMatchObject({ roles: ['manager'], storeIds: [A], storeId: A, admin: false })
    const UUID = '11111111-2222-3333-4444-555555555555'
    expect(await sessionFor(db, 'u2', 'g@h.i', UUID)).toMatchObject({ admin: true, storeId: UUID, roles: expect.arrayContaining(['admin', 'ops']) })
    // A requested store that is not a uuid is never used, even for an admin: it would reach query filters as text.
    const odd = await sessionFor(db, 'u2', 'g@h.i', 'x),store_id.is.null')
    expect(odd?.storeId).not.toBe('x),store_id.is.null')
    expect(await sessionFor(db, 'u3', 'p@q.r', null)).toBeNull()
    expect(await sessionFor(db, 'nobody', 'n@o.p', null)).toBeNull()
  })
})

describe('whole pipeline on the real tools', () => {
  const model = (o: Partial<ModelRow>): ModelRow => ({ alias: 'chat-primary', fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true, ...o })
  const agent = (name: AgentRow['agent'], tools: string[]): AgentRow => ({ agent: name, version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: tools, model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } })
  const deps = (provider: Provider): Deps => ({
    gateway: { models: [model({}), model({ alias: 'router-small' })], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 },
    agents: [agent('sales', ['get_sales_report', 'avg_sales', 'get_item_sales']), agent('orders', ['get_orders', 'get_stock'])],
    tools: tools(), prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }),
    caps: { request: 4000, userDay: 1e6, storeMonth: 1e6, globalMonth: 1e7 }, rate: new RateLimiter(100), otherStores: ['Bravo Store'],
  })
  const ask = async (q: string, provider: Provider) => { const out: ChatEvent[] = []; for await (const e of runChat(q, sess, deps(provider))) out.push(e); return out }
  const text = (ev: ChatEvent[]) => ev.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join('')

  it('sales last week: answered from the template with no model call', async () => {
    let calls = 0
    const ev = await ask('what were our sales last week?', async () => { calls++; return { content: '', toolCalls: [], tokensIn: 0, tokensOut: 0 } })
    expect(calls).toBe(0); expect(text(ev)).toContain('$50,000.50')
  })
  it('stock question without an item code: many rows, so no template and exactly one model call', async () => {
    let calls = 0
    const ev = await ask('how much stock do we have on hand of X1', async () => { calls++; return { content: '', toolCalls: [], tokensIn: 0, tokensOut: 0 } })
    // a rule plans get_stock without an item code: no template and one model call; the model said nothing, so the code-written summary of the same figures stands in (never a blank answer)
    expect(text(ev)).toContain('X1'); expect(text(ev)).not.toMatch(/undefined/)
    expect(calls).toBe(1)
  })
  it('orders placed: plans status ordered, templated with no model call, and the screen rows are store A only', async () => {
    let calls = 0
    const ev = await ask('which orders have been ordered in LS', async () => { calls++; return { content: '', toolCalls: [], tokensIn: 0, tokensOut: 0 } })
    expect(calls).toBe(0)
    expect(text(ev)).toContain('1 matching order, 30 units')
    const rows = JSON.stringify((ev.find((e) => e.type === 'tool_end') as { result: unknown }).result)
    expect(rows).toContain('PO1'); expect(rows).not.toContain('PO9')
  })
})
