// A question that names an item is answered about that item or not at all: never with the store's figure in its place (audit, 30 November 2026).
import { afterAll, describe, expect, it, vi } from 'vitest'
import { USE_CASES, forItem, itemsIn } from './catalogue'
import { extractConstraints, typedPlan } from './constraints'
import { buildTools } from './tools'
import type { Db } from './tools'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import type { AgentRow, Session } from './types'

type Row = Record<string, unknown>
// A fixed day in the middle of a month, so "this month" always has a loaded week behind it.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-18T02:00:00Z') })
afterAll(() => { vi.useRealTimers() })
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString()
const data: Record<string, Row[]> = {
  store_week: [{ store_id: 's', fy: 2027, week: 22, ty_sales: 50000, ly_sales: 45000, ty_trans: 900, basket: 55.5, qty_sold: 4000, gp_ty: 20000 }],
  sales_weeks: [{ fy: 2027, week: 22, week_end: day(-2).slice(0, 10) }],
  store_stock: [{ store_id: 's', item_code: 'AAA1000', inventory: 0, qty_sold_not_posted: 0, qty_on_po: 0, moq: 1 }, { store_id: 's', item_code: 'PLT7007', inventory: 14, qty_sold_not_posted: 0, qty_on_po: 6, moq: 6 }],
  sync_runs: [{ store_id: 's', ok: true, finished_at: day(0) }],
}
const db: Db = {
  from(t: string) {
    let rows = [...(data[t] ?? [])]
    const b = {
      select: () => b, order: () => b, gte: () => b,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
      in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
      limit: (n: number) => { rows = rows.slice(0, n); return b },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
    }
    return b
  },
  rpc: (fn: string) => Promise.resolve({ data: fn === 'store_item_sales' ? [{ item_code: 'PLT7007', description: 'HANGER BELT WOOD NAT', qty: 7, net_sales: 118.65 }, { item_code: 'AAA1000', description: 'OTHER', qty: 90, net_sales: 900 }] : [], error: null }),
}
const sess: Session = { userId: 'u', email: 'a@b.c', roles: ['manager'], storeIds: ['s'], storeId: 's', admin: false }
const agents = (['sales', 'orders', 'quotes'] as const).map((a) => ({ agent: a, version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: Object.entries(USE_CASES).filter(([, u]) => u.agent === a).map(([t]) => t), model_alias: 'chat-primary', prompt_version: '1', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }) as AgentRow)

async function ask(q: string) {
  const deps: Deps = { gateway: { models: [], providers: {}, dataClass: 'synthetic', timeoutMs: 500 }, agents, tools: buildTools(db), prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: [] }
  let text = ''; const ran: string[] = []
  for await (const e of runChat(q, sess, deps)) { if (e.type === 'token') text += e.text; if (e.type === 'tool_end') ran.push(e.tool) }
  return { text, ran }
}

describe('the item codes a question names', () => {
  it.each([['How much stock of plt7007', ['PLT7007']], ['stock of PLT7007 and PLT7005', ['PLT7007', 'PLT7005']], ['Draft an order for vendor PLT001', []], ['sales by supplier no. MYHO001', []], ['sales for FY2026', []], ['status of quote QUO-ALP-1042', []]])('%s', (q, codes) => { expect(itemsIn(q)).toEqual(codes) })
})

describe('one named item', () => {
  it('units of an item are that item’s, not the store’s', async () => {
    const { text, ran } = await ask('How many units of PLT7007 have we sold this month')
    expect(ran).toEqual(['get_item_sales'])
    expect(text).toMatch(/you sold 7 of HANGER BELT WOOD NAT \(PLT7007\)/)
    expect(text).not.toContain('4000')
  })
  it('says so when the item did not sell', async () => { expect((await ask('How many units of PLT7005 have we sold this month')).text).toMatch(/no sales for PLT7005/) })
  it('stock of an item is that item’s', async () => {
    const { text, ran } = await ask('How much stock of PLT7007')
    expect(ran).toEqual(['get_stock'])
    expect(text).toMatch(/^PLT7007: 14 in stock, 6 on order/)
  })
  it('a comparison it cannot do for one item is said, and nothing store-wide is fetched', async () => {
    const { text, ran } = await ask('Sales of PLT7007 vs last year')
    expect(ran).toEqual([])
    expect(text).toMatch(/can’t answer that for one item yet. For PLT7007/)
  })
  it('two named items are looked up together as one exact list (both codes, nothing else), never one of them alone or the store figure in their place', async () => {
    expect(typedPlan(extractConstraints('How much stock of PLT7007 and PLT7005'))).toEqual({ tool: 'stock_by_items', args: { codes: 'PLT7007,PLT7005' } })
    const r = await ask('How much stock of PLT7007 and PLT7005')
    expect(r.text).not.toMatch(/50,000|\b14 in stock\b/); expect(r.ran.filter((x) => x !== 'stock_by_items')).toEqual([])
  })
  it.each(['sales_trend', 'avg_sales', 'item_movers', 'get_orders', 'find_quotes', 'quote_summary', 'daily_brief'])('%s is never run for a named item, whoever chose it', (tool) => {
    expect(forItem(tool, {}, 'show PLT7007', [tool])).toHaveProperty('refuse')
  })
  it('leaves a question with no item alone', () => { expect(forItem('compare_weeks', {}, 'compare our sales', ['compare_weeks'])).toEqual({ tool: 'compare_weeks', args: {} }) })
})
