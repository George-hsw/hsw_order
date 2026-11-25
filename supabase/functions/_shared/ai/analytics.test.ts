import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import * as usage from './analytics/model'
import { buildTools } from './tools'
import type { AnalyticsFns, Db } from './tools'
import { suggestionsFor } from './suggestions'
import type { AgentRow, Session } from './types'

const iso = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString()
const ev = (id: number, email: string, device: string, minsAgo: number, kind = 'session_start') => ({ id, at: iso(minsAgo), email, store_id: 'S1', session_id: `s${id}`, kind, detail: {}, device, device_id: device })

const db = (events: unknown[]): Db => ({
  from: (t: string) => {
    const rows = t === 'stores_basic' ? [{ id: 'S1', name: 'Alpha Store' }] : events
    const b: Record<string, unknown> = {}
    for (const k of ['select', 'gte', 'order', 'limit', 'eq']) b[k] = () => b
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res)
    return b
  },
  rpc: () => Promise.resolve({ data: null, error: null }),
} as unknown as Db)
const fns = { findings: usage.findings, byStore: usage.byStore } as unknown as AnalyticsFns
const admin: Session = { userId: 'a', email: 'a@b.c', roles: ['admin'], storeIds: [], storeId: 'S1', admin: true }

describe('Analytics agent uses the same rules as the Analytics screen', () => {
  it('flagged_logins reports what findings() reports, with emails kept off the model-facing fields', async () => {
    const events = [ev(1, 'x@hsw.test', 'phone', 300), ev(2, 'x@hsw.test', 'laptop', 200), ev(3, 'x@hsw.test', 'tablet', 100), ev(4, 'x@hsw.test', 'kiosk', 50)]
    const t = buildTools(db(events), fns).flagged_logins
    const r = await t.run({ hours: 24, limit: 50, store_id: 'S1' }, admin)
    expect(r.rows).toEqual(usage.findings(events as never, new Date(), 24))
    expect(r.rows.length).toBeGreaterThan(0)
    expect(t.def.modelFields).toEqual(['severity', 'title', 'at']) // no `who` (an email) and no free-text detail
  })
  it('analytics_by_store adds the store name from the store list', async () => {
    const r = await buildTools(db([ev(1, 'x@hsw.test', 'phone', 10)]), fns).analytics_by_store.run({ days: 7, limit: 50, store_id: 'S1' }, admin)
    expect(r.rows[0]).toMatchObject({ store: 'Alpha Store', events: 1, users: 1 })
  })
  it('without the module the tool fails closed', async () => {
    await expect(buildTools(db([])).flagged_logins.run({ store_id: 'S1', limit: 50 }, admin)).rejects.toThrow('analytics not available')
  })
  it('only admins are offered the Analytics chip', () => {
    const agent: AgentRow = { agent: 'analytics', version: 1, status: 'active', allowed_roles: ['admin'], allowed_tools: ['flagged_logins', 'analytics_by_store'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
    expect(suggestionsFor([agent], admin).map((s) => s.id)).toEqual(['analytics-stores', 'analytics-flagged'])
    expect(suggestionsFor([agent], { ...admin, roles: ['manager'], admin: false })).toEqual([])
  })
  it('the copied analytics code matches the app source (run node scripts/ai-build-analytics.mjs if this fails)', () => {
    expect(() => execFileSync('node', ['scripts/ai-build-analytics.mjs', '--check'], { stdio: 'pipe' })).not.toThrow()
  })
})
