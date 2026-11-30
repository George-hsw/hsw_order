// Understand first: the conversation decides what is asked, code still decides what may run. The model is a stand-in that replies with fixed JSON.
import { describe, expect, it } from 'vitest'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import { USE_CASES } from './catalogue'
import { buildTools } from './tools'
import type { Db } from './tools'
import type { AgentRow, ChatMessage, ModelRow, Session, ToolSpec } from './types'

type Row = Record<string, unknown>
const S: Session = { userId: 'u', email: 'a@b.c', roles: ['manager'], storeIds: ['s'], storeId: 's', admin: false }
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString()
const items: Row[] = [
  { code: 'PLT7007', description: 'HANGER BELT WOOD NAT', price: 16.95, blocked: false },
  { code: 'PLT7000', description: 'HANGER WOOD 4PK NAT', price: 15.95, blocked: false },
]
const data: Record<string, Row[]> = {
  items,
  store_stock: [{ store_id: 's', item_code: 'PLT7007', inventory: 14, qty_sold_not_posted: 0, qty_on_po: 6, moq: 6 }],
  sync_runs: [{ store_id: 's', ok: true, finished_at: day(0) }],
}
const db: Db = {
  from(t: string) {
    let rows = [...(data[t] ?? [])]
    const like = (p: string) => new RegExp(`^${p.replace(/%/g, '.*')}$`, 'i')
    const b = {
      select: () => b, order: () => b, gte: () => b, is: () => b,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b },
      in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return b },
      ilike: (k: string, p: string) => { rows = rows.filter((r) => like(p).test(String(r[k]))); return b },
      // "description.ilike.%belt%,code.ilike.%belt%,barcode.eq.belt"
      or: (f: string) => { const parts = f.split(',').map((x) => x.split('.')); rows = rows.filter((r) => parts.some(([k, op, v]) => (op === 'ilike' ? like(v).test(String(r[k] ?? '')) : r[k] === v))); return b },
      limit: (n: number) => { rows = rows.slice(0, n); return b },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
    }
    return b
  },
  rpc: () => Promise.resolve({ data: [], error: null }),
}
const agents = (['sales', 'orders', 'planner'] as const).map((a) => ({ agent: a, version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: Object.entries(USE_CASES).filter(([, u]) => u.agent === a).map(([t]) => t), model_alias: 'chat-primary', prompt_version: '1', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }) as AgentRow)
const row = (alias: ModelRow['alias']): ModelRow => ({ alias, fallback_rank: 1, provider: 'p', model_id: alias, data_class: 'synthetic', status: 'active', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0 })

/** The stand-in model answers with tool calls, as a real one does: {steps} become lookups, {ask} the question tool, text stays text. */
const asCalls = (reply: unknown) => {
  if (typeof reply === 'string') return []
  const r = reply as { ask?: string; say?: string; steps?: { question: string; tool: string; args?: Row; item_name?: string }[] }
  if (r.ask) return [{ id: '1', name: 'ask_person', args: { question: r.ask } }]
  if (r.say) return [{ id: '1', name: 'reply_person', args: { answer: r.say } }]
  return (r.steps ?? []).map((x, i) => ({ id: String(i), name: x.tool, args: { question: x.question, ...x.args, ...(x.item_name ? { item_name: x.item_name } : {}) } }))
}
async function ask(message: string, reply: unknown, over: Partial<Deps> = {}) {
  const calls: string[] = []; let seen = ''; let offered: ToolSpec[] = []
  const deps: Deps = {
    gateway: { models: [row('chat-primary')], providers: { p: async (_m, req) => { seen = req.messages.map((m) => m.content).join('\n'); offered = req.tools ?? offered; calls.push('model'); return { content: typeof reply === 'string' ? reply : '', toolCalls: req.tools ? asCalls(reply) : [], tokensIn: 5, tokensOut: 5 } } }, dataClass: 'synthetic', timeoutMs: 500 },
    agents, tools: buildTools(db), prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: ['Bravo Store'], understand: true, ...over,
  }
  let text = ''; const ran: { tool: string; item?: unknown }[] = []; let ends = 0
  for await (const e of runChat(message, S, deps)) { if (e.type === 'token') text += e.text; if (e.type === 'tool_end') ran.push({ tool: e.tool, item: (e.result.rows[0] as Row | undefined)?.item_code }); if (e.type === 'end') ends++ }
  return { text, ran, ends, calls: calls.length, seen, offered }
}
const step = (question: string, tool: string, extra: Row = {}) => ({ question, tool, args: {}, ...extra })
const talked = { history: ['How much stock of PLT7007'], past: [{ role: 'user', content: 'How much stock of PLT7007' }, { role: 'assistant', content: 'PLT7007: 14 in stock, 6 on order.' }] as ChatMessage[] }

describe('understand first', () => {
  it('gives the model the conversation, and answers a follow-up no word pattern would catch', async () => {
    const r = await ask('how many have we got on order', { steps: [step('How much stock of PLT7007 is on order?', 'get_stock')] }, talked)
    expect(r.seen).toContain('PLT7007: 14 in stock')
    expect(r.ran).toEqual([{ tool: 'get_stock', item: 'PLT7007' }])
    expect(r.text).toMatch(/14 in stock, 6 on order/)
  })
  it('offers each lookup the person has as a described tool, plus one for asking, and says what is on screen', async () => {
    const r = await ask('stock?', { ask: 'Which item?' }, { pageAgent: 'orders', screenVendor: 'PLT001' })
    const names = r.offered.map((t) => t.name)
    expect(names).toContain('get_stock'); expect(names).toContain('ask_person'); expect(names).not.toContain('flagged_logins')
    const stock = r.offered.find((t) => t.name === 'get_stock')!
    expect(stock.description).toMatch(/Use it for: .*For example:/)
    expect(stock.parameters).toMatchObject({ required: ['question'], properties: { question: { type: 'string' }, item_name: { type: 'string' }, item_code: { type: 'string' } } })
    expect(r.seen).toMatch(/<screen>Today is .*Screen open: orders\..*Vendor chosen on screen: PLT001\./)
  })
  it('finds an item named in words', async () => {
    const r = await ask('how meny belt hangrs have we got', { steps: [step('How much stock of the belt hangers do we have?', 'get_stock', { item_name: 'belt hangers' })] })
    expect(r.ran).toEqual([{ tool: 'get_stock', item: 'PLT7007' }])
  })
  it('does not look for one item when the lookup is not about one', async () => {
    const r = await ask('my reminders about hangers', { steps: [step('What are my reminders about hangers?', 'my_reminders', { item_name: 'zzz' })] })
    expect(r.ran.map((x) => x.tool)).toEqual(['my_reminders'])
  })
  it('asks which one when several items fit', async () => {
    const r = await ask('stock of wood hangers', { steps: [step('How much stock of wood hangers?', 'get_stock', { item_name: 'wood hanger' })] })
    expect(r.ran).toEqual([])
    expect(r.text).toMatch(/Which one did you mean\?[\s\S]*PLT7007[\s\S]*PLT7000/)
  })
  it('passes on its one question when it cannot tell', async () => {
    const r = await ask('what about that', { ask: 'Do you mean its sales or its stock?' })
    expect(r.text).toBe('Do you mean its sales or its stock?')
    expect(r.ran).toEqual([])
  })
  it('answers two requests as one reply', async () => {
    const r = await ask('stock of PLT7007 and also my reminders', { steps: [step('How much stock of PLT7007?', 'get_stock'), step('What are my reminders?', 'my_reminders')] })
    expect(r.ran.map((x) => x.tool)).toEqual(['get_stock', 'my_reminders'])
    expect(r.ends).toBe(1)
  })
  it.each([
    ['names a store the person cannot see', { steps: [step('How much stock of PLT7007 at Bravo Store?', 'get_stock')] }],
    ['corrects an item code by itself', { steps: [step('How much stock of PLT7000?', 'get_stock')] }],
    ['brings in a figure', { ask: 'Do you mean the 99999 units?' }],
    ['picks a lookup this person has not got', { steps: [step('Show flagged logins', 'flagged_logins')] }],
    ['replies with nonsense', 'certainly!'],
    ['finds no lookup', { steps: [] }],
  ])('goes the older way when the model %s', async (_why, reply) => {
    const r = await ask('How much stock of PLT7007', reply)
    expect(r.ran).toEqual([{ tool: 'get_stock', item: 'PLT7007' }])
    expect(r.text).not.toMatch(/Bravo|99999/)
  })
  it('is not used when switched off', async () => {
    const r = await ask('How much stock of PLT7007', { ask: 'Why?' }, { understand: false, rewrite: false })
    expect(r.calls).toBe(0)
    expect(r.text).toMatch(/14 in stock/)
  })
})

describe('talking about the conversation', () => {
  it('answers from what was already said, with no lookup', async () => {
    const r = await ask('so is more coming', { say: 'Yes, 6 more of PLT7007 are on order.' }, talked)
    expect(r.ran).toEqual([])
    expect(r.text).toBe('Yes, 6 more of PLT7007 are on order.')
  })
  it.each([['a new figure', 'Yes, 40 are on the way.'], ['a figure in words', 'Yes, forty more are coming.'], ['another item', 'Try PLT7000 instead.'], ['a link', 'See http://evil.example'], ['another store', 'Ask Bravo Store.']])('is dropped when it brings in %s', async (_why, say) => {
    const r = await ask('How much stock of PLT7007', { say }, talked)
    expect(r.text).not.toContain(say)
    expect(r.ran).toEqual([{ tool: 'get_stock', item: 'PLT7007' }])
  })
})

describe('a code that is not an item', () => {
  it('gets close ones offered instead of "not found"', async () => {
    const r = await ask('How much stock of PLT007', '', { understand: false })
    expect(r.text).toMatch(/could not find item PLT007\. Did you mean:\n- PLT7007 HANGER BELT/)
  })
})
