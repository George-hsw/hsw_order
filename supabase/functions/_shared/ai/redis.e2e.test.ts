// Runs only through ai/tests/run-redis.sh (a real Redis in local Docker). Skipped in a normal `npm test`.
import { exec } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { bumpStore, guarded, storeVersion, toolKey, upstashCache } from './cache'
import { runChat } from './orchestrator'
import type { Deps, Tool } from './orchestrator'
import { Breaker } from './gateway'
import { RateLimiter } from './policy'
import type { AgentRow, ChatEvent, Session } from './types'

const URL_ = process.env.AI_REDIS_URL!, TOKEN = process.env.AI_REDIS_TOKEN!
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const S: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['A'], storeId: 'A', admin: false }

describe.skipIf(!process.env.AI_REDIS_URL)('cache against a real Redis', () => {
  const c = upstashCache(URL_, TOKEN)

  it('stores and reads values, returns null for a missing key, and keeps exact text (quotes, unicode, newlines)', async () => {
    const v = JSON.stringify({ rows: [{ note: 'quote " and\nnewline and é — ✓' }] })
    await c.set('t:roundtrip', v, 60)
    expect(await c.get('t:roundtrip')).toBe(v)
    expect(await c.get('t:missing')).toBeNull()
  })
  it('really expires entries after their time to live', async () => {
    await c.set('t:short', 'x', 1)
    expect(await c.get('t:short')).toBe('x')
    await sleep(1500)
    expect(await c.get('t:short')).toBeNull()
  })
  it('a store bump makes old tool keys unreadable, in Redis itself', async () => {
    const before = await storeVersion(c, 'S-bump')
    const k1 = toolKey(S, 'get_sales_report', { week: 'latest' }, before)
    await c.set(k1, 'old', 60)
    await bumpStore(c, 'S-bump', () => Date.now() + 5)
    const after = await storeVersion(c, 'S-bump')
    expect(after).not.toBe(before)
    expect(await c.get(toolKey(S, 'get_sales_report', { week: 'latest' }, after))).toBeNull()
  })
  it('a bad token is refused, and the guard turns that into misses instead of errors', async () => {
    const bad = upstashCache(URL_, 'wrong-token')
    await expect(bad.get('x')).rejects.toThrow('cache 401')
    const g = guarded(bad)
    expect(await g.get('x')).toBeNull()
    await g.set('x', 'y', 5) // no throw
  })
  it('with Redis stopped mid-run, answers carry on from the database and the cache recovers when Redis returns', async () => {
    let runs = 0
    const agent: AgentRow = { agent: 'sales', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['get_sales_report'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
    const tool: Tool = {
      def: { name: 'get_sales_report', params: { week: { type: 'string' } }, modelFields: ['ty_sales'], rowCap: 20 } as never,
      spec: { name: 'get_sales_report', description: '', parameters: {} }, freshness: 'sales',
      run: async () => { runs++; return { rows: [{ ty_sales: 100 }], as_of: new Date().toISOString(), row_count: 1 } },
      template: (r) => `Sales were $${(r.rows[0] as { ty_sales: number }).ty_sales}.`,
    }
    const cache = guarded(upstashCache(URL_, TOKEN, fetch, 400), Date.now, 1500)
    const d: Deps = { gateway: { models: [], providers: {}, dataClass: 'synthetic', timeoutMs: 100, breaker: new Breaker() }, agents: [agent], tools: { get_sales_report: tool }, prompt: () => '', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(1000), otherStores: [], cache }
    const ask = async () => { const ev: ChatEvent[] = []; for await (const e of runChat('What were our sales last week?', { ...S, storeId: 'S-outage', storeIds: ['S-outage'] }, d)) ev.push(e); return ev.some((e) => e.type === 'token') }

    expect(await ask()).toBe(true); expect(await ask()).toBe(true); expect(runs).toBe(1) // second answer from Redis
    await promisify(exec)('docker stop hsw_ai_redis')
    for (let i = 0; i < 4; i++) expect(await ask()).toBe(true) // every answer still arrives, straight from the database
    expect(runs).toBeGreaterThanOrEqual(4)
    await promisify(exec)('docker start hsw_ai_redis')
    await sleep(2500) // past the guard's pause
    const afterRestart = runs
    expect(await ask()).toBe(true); expect(await ask()).toBe(true)
    // Redis saves to disk on a clean stop, so the earlier entry may have survived (0 reads); if not, one read refills it. Never more than one.
    expect(runs - afterRestart).toBeLessThanOrEqual(1)
  }, 60_000)
})
