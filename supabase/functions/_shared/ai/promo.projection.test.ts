// "What are the best promo buys?" through the real orchestrator, tool, minimiser, template and output check, against a stand-in database.
// Regression for AI_AUDIT failure 1, defect D1: the answer was written from the minimised copy made for the model, which has no vendor and no coverage note,
// so it read "Best promo buys for undefined" and never said that other suppliers exist or were not read. Also: a store-role person must never be shown a saving.
import { describe, expect, it } from 'vitest'
import { RateLimiter } from './policy'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { buildTools, promoBudget } from './tools'
import { promoBuys } from './promo'
import type { AgentRow, ChatEvent, ModelRow, Provider, Session, ToolResult } from './types'

const day = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
const model = (alias: string): ModelRow => ({ alias, fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 1, cost_out_per_m: 1, status: 'active', approved: true })
const agent: AgentRow = { agent: 'orders', version: 1, status: 'active', allowed_roles: ['store', 'manager', 'area', 'ops', 'admin'], allowed_tools: ['promo_buys'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
const manager: Session = { userId: 'u1', email: 'm@x.y', roles: ['manager'], storeIds: ['s1'], storeId: 's1', admin: false }
const staff: Session = { ...manager, roles: ['store'] }

/** vendors: [vendor_no, how many promo items, normal cost, promo cost]. Each item sold 4 a week, nothing on hand. */
function stub(vendors: [string, number, number, number][]) {
  const stock = vendors.flatMap(([v, n, normal, promo]) => Array.from({ length: n }, (_, k) => ({ item_code: `${v}-${k}`, vendor_no: v, store_cost: promo, normal_cost: normal, cost_promo_until: day(13) })))
  const asked: string[] = []
  const inserts: unknown[] = []
  const q = (rows: unknown[]) => {
    const c: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'gte', 'gt', 'order', 'limit', 'in']) c[m] = () => c
    c.range = () => Promise.resolve({ data: rows, error: null })
    c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(r)
    c.insert = (row: unknown) => { inserts.push(row); return q([{ id: `d${inserts.length}` }]) }
    return c
  }
  const db = {
    from: (t: string) => q(t === 'store_stock' ? stock : t === 'sync_runs' ? [{ finished_at: new Date().toISOString() }] : t === 'items' ? stock.map((s) => ({ code: s.item_code, status: 'ACTIVE' })) : []),
    rpc: async (_f: string, p: { p_vendor: string }) => { if (_f === 'ai_action_propose') return { data: null, error: { message: 'not here' } }; asked.push(p.p_vendor); return { data: stock.filter((s) => s.vendor_no === p.p_vendor).map((s) => ({ item_code: s.item_code, description: `Item ${s.item_code}`, division: 'Home', vendor_no: s.vendor_no, moq: 1, inventory: 0, on_order: 0, transfer_in: 0, in_order: 0, series: Array(13).fill(4) })), error: null } },
  }
  return { db, asked, inserts }
}

async function ask(s: Session, vendors: Parameters<typeof stub>[0], question = 'What are the best promo buys?') {
  const st = stub(vendors)
  const provider: Provider = async () => ({ content: '{"tool":"none","args":{}}', toolCalls: [], tokensIn: 1, tokensOut: 1 })
  const deps: Deps = {
    gateway: { models: [model('chat-primary'), model('router-small')], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 },
    agents: [agent], tools: buildTools(st.db as never), prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }),
    caps: { request: 4000, userDay: 100000, storeMonth: 1e6, globalMonth: 1e7 }, rate: new RateLimiter(100), otherStores: [], traceId: () => 'T',
  }
  const events: ChatEvent[] = []
  for await (const e of runChat(question, s, deps)) events.push(e)
  const text = events.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join('')
  const result = (events.find((e) => e.type === 'tool_end') as { result: ToolResult } | undefined)?.result
  return { text, events, result, ...st }
}

describe('promo_buys through the orchestrator (AI_AUDIT D1)', () => {
  it('names the vendor and says which other suppliers have promo buys: no "undefined"', async () => {
    const { text } = await ask(manager, [['V100', 3, 10, 8], ['V200', 2, 10, 9]])
    expect(text).not.toMatch(/undefined|NaN|\[object/)
    expect(text).toContain('Best promo buys for V100')
    expect(text).toContain('Other vendors with promo buys: V200')
  })
  it('keeps a real vendor code (letters and digits) in the answer instead of blocking it for being absent from the data', async () => {
    const { text, events } = await ask(manager, [['SHEL001', 2, 10, 8]])
    expect(text).toContain('Best promo buys for SHEL001')
    expect(events.some((e) => e.type === 'guardrail_block')).toBe(false)
  })
  it('a plain store-role person is never shown a saving, a cost or a normal price, in the text, the summary, the note or the rows', async () => {
    const { text, result } = await ask(staff, [['V100', 3, 10, 8], ['V200', 2, 10, 9]])
    expect(text).toContain('Best promo buys for V100')
    expect(text).not.toMatch(/sav(e|ing)|\$/i)
    const blob = JSON.stringify(result)
    for (const k of ['total_saving', 'saving_each', 'unit_cost', 'normal_cost']) expect(blob, k).not.toContain(k)
    expect(blob).not.toMatch(/save \$/i)
  })
  it('a manager still sees the saving', async () => {
    const { text, result } = await ask(manager, [['V100', 3, 10, 8]])
    expect(text).toMatch(/saving \$\d/); expect(result!.summary!.total_saving).toBeGreaterThan(0)
  })
  it('does not claim "best" overall when some suppliers were not read: it says how many were checked and offers the rest', async () => {
    const many = Array.from({ length: 10 }, (_, v) => [`VND${String(v).padStart(3, '0')}`, 10 - v, 10, 8] as [string, number, number, number])
    const was = promoBudget.ms; promoBudget.ms = -1 // the time budget is spent: the first six are still read, the rest named
    const { text, asked, result } = await ask(manager, many).finally(() => { promoBudget.ms = was })
    expect(asked.length).toBe(6) // the audited minimum: six suppliers read
    expect(text).toMatch(/best among the 6 of 10 suppliers checked/i)
    expect(text).toContain('not worked out here')
    expect(result!.summary).toMatchObject({ vendors_eligible: 10, vendors_checked: 6 })
  })
  it('with the time to do it, reads EVERY eligible supplier and so claims no partial coverage', async () => {
    const many = Array.from({ length: 10 }, (_, v) => [`VND${String(v).padStart(3, '0')}`, 10 - v, 10, 8] as [string, number, number, number])
    const { text, asked, result } = await ask(manager, many)
    expect(asked.length).toBe(10); expect(text).not.toMatch(/best among|not worked out here/i); expect(result!.summary).toMatchObject({ vendors_eligible: 10, vendors_checked: 10 })
  })
  it('says nothing about coverage when every supplier was read', async () => {
    const { text } = await ask(manager, [['V100', 3, 10, 8], ['V200', 2, 10, 9]])
    expect(text).not.toMatch(/best among/i)
  })
  it('a named vendor outside the first six is found and drafted, once', async () => {
    const many = Array.from({ length: 30 }, (_, v) => [`VND${String(v).padStart(3, '0')}`, 30 - v, 10, 8] as [string, number, number, number])
    const { text, asked, inserts } = await ask(manager, many, 'Best promo buys for VND029')
    expect(asked).toEqual(['VND029']); expect(text).toContain('Best promo buys for VND029'); expect(inserts).toHaveLength(1)
  })
  it('the draft is written once per request', async () => {
    const { inserts } = await ask(manager, [['V100', 3, 10, 8]])
    expect(inserts).toHaveLength(1)
  })
})

describe('promo maths against an independent calculation (brief 11C)', () => {
  // 13 weeks at 7 units a week, 7 promotion days left (today inclusive), 10 on hand, 5 on PO, MOQ 6, normal $10, promo $8.
  // Independent expected: daily rate 1, horizon 7 days + 8 weeks = 63 days, target 63, less 15 held = shortfall 48, a multiple of 6 so 48 units, saving 48 * $2 = $96.
  it('target 63, shortfall 48, draft 48 units, saving $96', () => {
    const today = '2026-12-16', until = '2026-12-22'
    const [b] = promoBuys([{ item_code: 'X1', description: 'x', vendor_no: 'V1', division: 'Home', series: Array(13).fill(7), inventory: 10, on_order: 5, transfer_in: 0, in_order: 0, moq: 6, promo_cost: 8, normal_cost: 10, until }], today)
    expect(b.qty).toBe(48)
    expect(b.total_saving).toBe(96)
  })
})
