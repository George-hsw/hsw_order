import { describe, expect, it } from 'vitest'
import { MemoryCache, bumpStore, guarded, parseResult, planKey, storeVersion, toolKey, upstashCache } from './cache'
import type { Cache } from './cache'
import { runChat } from './orchestrator'
import type { Deps, Tool } from './orchestrator'
import { Breaker } from './gateway'
import { RateLimiter } from './policy'
import type { AgentRow, ChatEvent, Session } from './types'

const S = (over: Partial<Session> = {}): Session => ({ userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['A'], storeId: 'A', admin: false, ...over })

describe('cache keys', () => {
  it('never share an entry across stores, roles or arguments, whatever the argument order', () => {
    const k = (s: Session, a: Record<string, unknown> = { week: 'latest', limit: 20 }) => toolKey(s, 'get_sales_report', a, '0')
    expect(k(S())).toBe(k(S(), { limit: 20, week: 'latest' }))
    expect(k(S())).not.toBe(k(S({ storeId: 'B' })))
    expect(k(S())).not.toBe(k(S({ roles: ['store'] })))
    expect(k(S())).not.toBe(k(S({ admin: true })))
    expect(k(S())).not.toBe(k(S(), { week: 'previous', limit: 20 }))
    expect(toolKey(S(), 't', {}, '1')).not.toBe(toolKey(S(), 't', {}, '2'))
  })
  it('plan keys ignore case and spacing but not the agent version', async () => {
    expect(await planKey('sales', 1, 'How  are my SALES?')).toBe(await planKey('sales', 1, ' how are my sales? '))
    expect(await planKey('sales', 1, 'x')).not.toBe(await planKey('sales', 2, 'x'))
  })
})

describe('memory cache and versions', () => {
  it('expires entries, and a store bump makes every old key unreadable', async () => {
    let t = 0; const c = new MemoryCache(() => t)
    await c.set('a', '1', 10); expect(await c.get('a')).toBe('1'); t = 11_000; expect(await c.get('a')).toBeNull()
    expect(await storeVersion(c, 'A')).toBe('0'); await bumpStore(c, 'A', () => 5); expect(await storeVersion(c, 'A')).toBe('5')
  })
  it('rejects damaged cached results', () => {
    expect(parseResult('{nope')).toBeNull(); expect(parseResult('{"rows":1}')).toBeNull(); expect(parseResult(null)).toBeNull()
    expect(parseResult('{"rows":[],"row_count":0,"as_of":null}')).not.toBeNull()
  })
})

describe('upstash adapter and the guard', () => {
  it('sends commands as the REST API expects', async () => {
    const seen: { body: string; auth: string }[] = []
    const f = (async (_u: unknown, i: RequestInit) => { seen.push({ body: String(i.body), auth: (i.headers as Record<string, string>).authorization }); return new Response(JSON.stringify({ result: 'v' })) }) as typeof fetch
    const c = upstashCache('http://r', 'tok', f)
    expect(await c.get('k')).toBe('v'); await c.set('k', 'v', 60)
    expect(seen.map((x) => x.body)).toEqual(['["GET","k"]', '["SET","k","v","EX",60]']); expect(seen[0].auth).toBe('Bearer tok')
  })
  it('turns failures into misses and switches off after 3, then recovers', async () => {
    let t = 0; let fail = true
    const inner: Cache = { get: async () => { if (fail) throw new Error('down'); return 'x' }, set: async () => { if (fail) throw new Error('down') } }
    const g = guarded(inner, () => t, 1000)
    expect(await g.get('k')).toBeNull(); expect(await g.get('k')).toBeNull(); expect(await g.get('k')).toBeNull()
    fail = false; expect(await g.get('k')).toBeNull() // paused: not even tried
    t = 1500; expect(await g.get('k')).toBe('x')
  })
})

// ---- through the orchestrator ----
const agent: AgentRow = { agent: 'sales', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['get_sales_report'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
function mk(cache: Cache | undefined, asOf: () => string) {
  let runs = 0
  const tool: Tool = {
    def: { name: 'get_sales_report', params: { week: { type: 'string' } }, modelFields: ['ty_sales'], rowCap: 20, sumFields: [] } as never,
    spec: { name: 'get_sales_report', description: '', parameters: {} }, freshness: 'sales',
    run: async () => { runs++; return { rows: [{ ty_sales: 100 }], as_of: asOf(), row_count: 1 } },
    template: (r) => `Sales were $${(r.rows[0] as { ty_sales: number }).ty_sales}.`,
  }
  const audits: { detail?: Record<string, unknown> }[] = []
  const d: Deps = { gateway: { models: [], providers: {}, dataClass: 'synthetic', timeoutMs: 100, breaker: new Breaker() }, agents: [agent], tools: { get_sales_report: tool }, prompt: () => '', audit: (r) => { audits.push(r) }, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: [], cache }
  return { d, runs: () => runs, audits }
}
const run = async (d: Deps, s = S()) => { const ev: ChatEvent[] = []; for await (const e of runChat('What were our sales last week?', s, d)) ev.push(e); return ev }

describe('orchestrator with a cache', () => {
  it('the second identical question comes from the cache; a bump forces a fresh read; another store never sees it', async () => {
    const c = new MemoryCache(); const m = mk(c, () => new Date().toISOString())
    await run(m.d); await run(m.d); expect(m.runs()).toBe(1)
    expect(m.audits.filter((a) => a.detail?.cached === true)).toHaveLength(1)
    await bumpStore(c, 'A', () => Date.now() + 1); await run(m.d); expect(m.runs()).toBe(2)
    await run(m.d, S({ storeId: 'B', storeIds: ['B'] })); expect(m.runs()).toBe(3)
  })
  it('stale data is neither cached nor allowed through', async () => {
    const c = new MemoryCache(); const old = mk(c, () => new Date(Date.now() - 30 * 86400_000).toISOString())
    const ev = await run(old.d); expect(ev.some((e) => e.type === 'guardrail_block')).toBe(true); expect(c.size).toBe(0)
  })
  it('a cached result is still held to the freshness limit when it is read back', async () => {
    const c = new MemoryCache(); const m = mk(c, () => new Date().toISOString())
    await run(m.d)
    const key = [...(c as unknown as { m: Map<string, unknown> }).m.keys()].find((k) => k.startsWith('tool:'))!
    await c.set(key, JSON.stringify({ rows: [{ ty_sales: 100 }], as_of: new Date(Date.now() - 30 * 86400_000).toISOString(), row_count: 1 }), 60)
    expect((await run(m.d)).some((e) => e.type === 'guardrail_block')).toBe(true)
  })
  it('a broken cache never blocks an answer', async () => {
    const broken: Cache = { get: async () => { throw new Error('down') }, set: async () => { throw new Error('down') } }
    const m = mk(guarded(broken), () => new Date().toISOString())
    expect((await run(m.d)).some((e) => e.type === 'token')).toBe(true)
  })
  it('works the same with no cache at all', async () => {
    const m = mk(undefined, () => new Date().toISOString()); await run(m.d); await run(m.d); expect(m.runs()).toBe(2)
  })
})
