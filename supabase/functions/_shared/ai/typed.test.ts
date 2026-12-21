import { describe, expect, it } from 'vitest'
import { POLICY, extractConstraints, foldConstraints, gateEvidence, typedPlan, checkPlan } from './constraints'
import { looksLikeFollowUp } from './followup'
import { RateLimiter } from './policy'
import { runChat } from './orchestrator'
import type { Deps, Tool } from './orchestrator'
import { STATE_VERSION, parseState, refFrom, stateFrom } from './workingState'
import type { AgentRow, ChatEvent, Evidence, ModelRow, Provider, Session, ToolResult } from './types'

const plan = (q: string, history: string[] = []) => typedPlan(foldConstraints([...history, q], looksLikeFollowUp))

describe('the typed plan is worked out from the question alone', () => {
  it('Q9, Q10, Q11, Q7 and the sales question each get their own tool and exact arguments', () => {
    expect(plan('ELF products with fewer than 5 units in stock')).toEqual({ tool: 'stock_by_items', args: { prefix: 'ELF', stock_below: 5 } })
    expect(plan('Which ELF products should I reorder?')).toEqual({ tool: 'reorder_for_items', args: { prefix: 'ELF' } })
    expect(plan('Weekly sales trends for ELF products')).toEqual({ tool: 'sales_series', args: { prefix: 'ELF', weeks: 8 } })
    expect(plan('ELF products with zero sales')).toEqual({ tool: 'sales_by_items', args: { prefix: 'ELF', weeks: 8, no_sales: 1 } })
    expect(plan('What are the sales of items starting with ELF over the last 8 weeks?')).toEqual({ tool: 'sales_by_items', args: { prefix: 'ELF', weeks: 8 } })
  })
  it('the follow-up chain keeps the range and the sold subset, and "of these" becomes a reorder for that subset', () => {
    const h = ['What are the sales of items starting with ELF over the last 8 weeks?', 'Actually 12 weeks', 'Only those sold items with fewer than 5 on hand', 'Exclude anything on order']
    expect(plan('Exclude anything on order', h.slice(0, 3))).toEqual({ tool: 'sales_by_items', args: { prefix: 'ELF', weeks: 12, stock_below: 5, exclude_on_order: 1 } }) // "on order" in an exclusion is not a new stock question
    expect(plan('Which of these should I reorder?', h)).toEqual({ tool: 'reorder_for_items', args: { prefix: 'ELF', weeks: 12, stock_below: 5, exclude_on_order: 1, sold_only: 1 } })
  })
  it('whole-store questions with limits the older tools cannot honour are typed; plain ones are left to the usual rules', () => {
    expect(plan('Items with less than two weeks of stock')).toEqual({ tool: 'stock_by_items', args: { cover_below: 2 } })
    expect(extractConstraints('Items with less than two weeks of stock').weeks).toBeUndefined() // "two weeks of stock" is cover, not a period
    expect(plan('Which products are overstocked?')).toEqual({ tool: 'stock_by_items', args: { cover_above: POLICY.overstockWeeks } })
    expect(plan('Which products have incoming orders?')).toEqual({ tool: 'stock_by_items', args: { on_order_only: 1 } })
    expect(plan('Chart of weekly sales by category')).toEqual({ tool: 'sales_series', args: { weeks: 8, group_by: 'category' } })
    expect(plan('What were our sales last week?')).toBeNull()
    expect(plan('Sales for the last 8 weeks')).toBeNull()
  })
  it('limits the data cannot honour are named, never narrowed or substituted', () => {
    for (const [q, kind] of [['Stock but no sales in 90 days', 'window_days'], ['Products with declining gross profit margins', 'item_gp'], ['Top five products by gross profit', 'item_gp'], ['Exclude promotional products from sales', 'promo_flag'], ['Compare ELF sales against last year', 'prior_year_item']] as const) {
      expect(extractConstraints(q).unsupported, q).toContain(kind)
      expect(plan(q), q).toBeNull()
    }
    expect(extractConstraints('What were our gross profit and sales by store last week?').unsupported).toEqual([]) // store-level GP is held
    expect(extractConstraints('Sales for the last 30 days').unsupported).toEqual([])
  })
  it('a plan that drops a new restriction is blocked by checkPlan', () => {
    const c = extractConstraints('Items with less than two weeks of stock')
    expect(checkPlan(c, 'get_stock', {}, undefined).ok).toBe(false)
    expect(checkPlan(c, 'stock_by_items', { cover_below: 2 }, { name: 'stock_by_items', filters: ['prefix', 'description'] }).ok).toBe(true)
    expect(checkPlan(c, 'stock_by_items', {}, { name: 'stock_by_items', filters: ['prefix', 'description'] }).ok).toBe(false)
  })
})

const ev = (over: Partial<Evidence> = {}): Evidence => ({ tool: 'sales_by_items', filters: [{ field: 'item_code', op: 'starts_with', value: 'ELF' }], weeks: { asked: 8, covered: 8, keys: [], from: null, to: null, missing: [] }, matched: 3, shown: 3, totals: { net_sales: 2400, units: 24 }, ...over })
describe('the output gate compares what ran with what was asked (negative controls)', () => {
  const asked = extractConstraints('What are the sales of items starting with ELF over the last 8 weeks?')
  it('passes the exact evidence', () => { expect(gateEvidence(asked, ev()).ok).toBe(true) })
  it('blocks evidence that lost the prefix, changed it, or has none', () => {
    expect(gateEvidence(asked, ev({ filters: [] })).ok).toBe(false)
    expect(gateEvidence(asked, ev({ filters: [{ field: 'item_code', op: 'starts_with', value: 'XELF' }] })).ok).toBe(false)
    expect(gateEvidence(asked, undefined).ok).toBe(false)
  })
  it('blocks evidence for the wrong period, and a narrower answer than asked', () => {
    expect(gateEvidence(extractConstraints('ELF sales over the last 12 weeks'), ev()).ok).toBe(false)
    const narrower = gateEvidence(asked, ev({ filters: [{ field: 'item_code', op: 'starts_with', value: 'ELF' }, { field: 'stock', op: 'lt', value: '5' }] }))
    expect(narrower.ok).toBe(false)
  })
  it('requires every follow-up restriction in the evidence', () => {
    const c = foldConstraints(['What are the sales of items starting with ELF over the last 8 weeks?', 'Exclude anything on order'], looksLikeFollowUp)
    expect(gateEvidence(c, ev()).ok).toBe(false)
    expect(gateEvidence(c, ev({ filters: [{ field: 'item_code', op: 'starts_with', value: 'ELF' }, { field: 'on_order', op: 'eq', value: '0' }] })).ok).toBe(true)
  })
})

describe('the working state is rebuilt field by field and expires', () => {
  const now = Date.parse('2026-10-21T02:00:00Z')
  const good = () => ({ v: STATE_VERSION, at: new Date(now - 60_000).toISOString(), c: extractConstraints('Sales of items starting with ELF over the last 8 weeks'), ref: { tool: 'sales_by_items', matched: 3, codes: ['ELF001', 'ELF002', 'ELF003'], asOf: null } })
  it('round-trips a good state', () => { expect(parseState(good(), now)?.c.items).toEqual([{ op: 'starts_with', value: 'ELF', implicit: false }]) })
  it('drops what the contract does not define: no store, no role, no extra filter', () => {
    const w = parseState({ ...good(), c: { ...good().c, storeId: 'bbbb', roles: ['admin'], sql: 'x' }, store_id: 'bbbb' }, now)!
    expect(JSON.stringify(w)).not.toMatch(/bbbb|admin|sql/)
  })
  it('refuses a wrong version, an old one, a future one, and junk', () => {
    expect(parseState({ ...good(), v: 2 }, now)).toBeNull()
    expect(parseState({ ...good(), at: new Date(now - 25 * 3600_000).toISOString() }, now)).toBeNull()
    expect(parseState({ ...good(), at: new Date(now + 3600_000).toISOString() }, now)).toBeNull()
    expect(parseState('x', now)).toBeNull(); expect(parseState(null, now)).toBeNull()
    expect(parseState({ ...good(), c: { ...good().c, items: [{ op: 'raw_sql', value: 'x' }] } }, now)!.c.items).toEqual([])
  })
  it('takes the newest valid state of a chat', () => {
    const turns = [{ w: good() }, { w: { ...good(), v: 9 } }, { q: 'no state' }]
    expect(stateFrom(turns, now)?.ref?.matched).toBe(3)
  })
  it('keeps the exact codes only when every match is whole and small', () => {
    const r = { rows: [{ item_code: 'ELF001' }, { item_code: 'ELF003' }], as_of: null, row_count: 2, evidence: ev({ matched: 2, shown: 2 }) } as unknown as ToolResult
    expect(refFrom('sales_by_items', r)?.codes).toEqual(['ELF001', 'ELF003'])
    expect(refFrom('sales_by_items', { ...r, evidence: ev({ matched: 500, shown: 2 }) })?.codes).toBeUndefined()
  })
})

// The gate inside the real orchestrator: a typed tool whose evidence does not match the question releases nothing.
const model = (o: Partial<ModelRow> = {}): ModelRow => ({ alias: 'chat-primary', fallback_rank: 1, provider: 'a', model_id: 'm1', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 1, cost_out_per_m: 2, status: 'active', approved: true, ...o })
const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['s1'], storeId: 's1', admin: false }
const agent: AgentRow = { agent: 'sales', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['sales_by_items'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 4, deadline_s: 20, tool_timeout_s: 5, min_confidence: 0 } as AgentRow['limits'] }
const stub = (evidence: Evidence | undefined): Tool => ({
  def: { name: 'sales_by_items', params: { prefix: { type: 'string' }, weeks: { type: 'number', max: 26 } }, rowCap: 50, modelFields: ['item_code'] },
  spec: { name: 'sales_by_items', description: 'x', parameters: {} }, freshness: 'sales', templateOnly: true, filters: ['prefix', 'description'], noCache: true,
  run: async () => ({ rows: [{ item_code: 'ELF001', net_sales: 2400, qty: 24 }], as_of: new Date().toISOString(), row_count: 1, summary: { total_sales: 2400 }, ...(evidence ? { evidence } : {}) }),
  template: () => 'Sales of items with a code starting with ELF: $2,400.00',
})
const run = async (evidence: Evidence | undefined) => {
  const provider: Provider = async () => ({ content: '{"tool":"none","args":{}}', toolCalls: [], tokensIn: 1, tokensOut: 1 })
  const deps: Deps = { gateway: { models: [model(), model({ alias: 'router-small' })], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 }, agents: [agent], tools: { sales_by_items: stub(evidence) }, prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e5, storeMonth: 1e6, globalMonth: 1e7 }, rate: new RateLimiter(100), otherStores: [], traceId: () => 'T', typedPlan: true }
  const out: ChatEvent[] = []; for await (const e of runChat('What are the sales of items starting with ELF over the last 8 weeks?', sess, deps)) out.push(e); return out
}
describe('the gate inside the orchestrator', () => {
  it('releases the answer when the evidence matches', async () => {
    const e = await run(ev())
    expect(e.some((x) => x.type === 'tool_end')).toBe(true)
  })
  it('releases NOTHING (no rows, no words, no chart data) when the evidence lost the prefix', async () => {
    const e = await run(ev({ filters: [] }))
    expect(e.filter((x) => ['tool_end', 'token', 'sources'].includes(x.type))).toEqual([])
    expect(e.find((x) => x.type === 'guardrail_block')).toMatchObject({ layer: 'tool', reason: expect.stringContaining('did not apply the code starting with ELF') })
  })
  it('releases nothing when the tool gave no evidence at all', async () => {
    const e = await run(undefined)
    expect(e.some((x) => x.type === 'tool_end')).toBe(false)
  })
})
