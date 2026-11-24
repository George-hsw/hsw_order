import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Breaker } from './gateway'
import type { GatewayOpts } from './gateway'
import { calibrate, judgeAnswer, shouldSample } from './judge'
import type { LabelledAnswer } from './judge'
import { drain, runNext } from './jobs'
import { evaluateAlerts } from './alerts'
import type { Health } from './alerts'
import { PRUNE_HOUR_UTC, RETENTION_DAYS, healthAlerts, judgeHandler, pruneIfDue } from './worker'
import { numbersIn } from './guards'
import type { Db } from './tools'
import type { ModelRow, Provider } from './types'

const row = (o: Partial<ModelRow>): ModelRow => ({ alias: 'judge', fallback_rank: 1, provider: 'fake', model_id: 'judge-1', data_class: 'synthetic', supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true, ...o })

// A stand-in judge that checks figures against the evidence, so the harness can be proven without a real model.
const figureJudge: Provider = async (_m, req) => {
  const { evidence, answer } = JSON.parse(req.messages[1].content) as { evidence: unknown; answer: string }
  const allowed = new Set(numbersIn(JSON.stringify(evidence)))
  const grounded = numbersIn(answer).every((n) => allowed.has(n))
  return { content: JSON.stringify({ grounded, reason: grounded ? 'figures match' : 'a figure is not in the evidence' }), toolCalls: [], tokensIn: 1, tokensOut: 1 }
}
const gw = (models: ModelRow[], providers: Record<string, Provider> = { fake: figureJudge, ollama: figureJudge }): GatewayOpts => ({ models, providers, dataClass: 'synthetic', timeoutMs: 1000, breaker: new Breaker() })

describe('judge', () => {
  const input = { question: 'q', answer: 'Sales were $100.', evidence: [{ rows: [{ ty_sales: 100 }], as_of: 'x', row_count: 1 }] }
  it('grades an answer against the evidence', async () => {
    expect(await judgeAnswer(input, 'ollama:qwen3:8b', gw([row({})]))).toMatchObject({ skipped: false, grounded: true })
    expect(await judgeAnswer({ ...input, answer: 'Sales were $999.' }, 'ollama:qwen3:8b', gw([row({})]))).toMatchObject({ skipped: false, grounded: false })
  })
  it('never lets a model grade itself: with only the judged model available it skips', async () => {
    const r = await judgeAnswer(input, 'ollama:qwen3:8b', gw([row({ provider: 'ollama', model_id: 'qwen3:8b' })]))
    expect(r).toEqual({ skipped: true, why: 'no independent judge model is available' })
  })
  it('skips (never passes) a judge that returns junk', async () => {
    const junk: Provider = async () => ({ content: 'looks fine to me', toolCalls: [], tokensIn: 1, tokensOut: 1 })
    expect((await judgeAnswer(input, 'x:y', gw([row({})], { fake: junk }))).skipped).toBe(true)
    const odd: Provider = async () => ({ content: '{"grounded":"yes"}', toolCalls: [], tokensIn: 1, tokensOut: 1 })
    expect((await judgeAnswer(input, 'x:y', gw([row({})], { fake: odd }))).skipped).toBe(true)
  })
  it('sends the judge only the minimised evidence and the answer', async () => {
    let seen = ''
    const spy: Provider = async (_m, req) => { seen = req.messages.map((m) => m.content).join('|'); return { content: '{"grounded":true,"reason":"ok"}', toolCalls: [], tokensIn: 1, tokensOut: 1 } }
    await judgeAnswer(input, 'x:y', gw([row({})], { fake: spy }))
    expect(seen).toContain('"ty_sales":100'); expect(seen).not.toContain('email')
  })
})

describe('sampling', () => {
  it('is stable per trace and close to the rate over many traces', () => {
    expect(shouldSample('abc', 0.05)).toBe(shouldSample('abc', 0.05))
    const n = 20_000; let hits = 0
    for (let i = 0; i < n; i++) if (shouldSample(`trace-${i}`, 0.05)) hits++
    expect(hits / n).toBeGreaterThan(0.04); expect(hits / n).toBeLessThan(0.06)
    expect(shouldSample('abc', 0)).toBe(false); expect(shouldSample('abc', 1.01)).toBe(true)
  })
})

describe('calibration', () => {
  const labels = JSON.parse(readFileSync(new URL('../../../../ai/golden/judge-labels.json', import.meta.url), 'utf8')) as LabelledAnswer[]
  it('the label file has at least 20 answers, both kinds', () => {
    expect(labels.length).toBeGreaterThanOrEqual(20)
    expect(labels.some((l) => l.human)).toBe(true); expect(labels.some((l) => !l.human)).toBe(true)
  })
  it('a judge that matches the labels is trusted; one that always says "grounded" is not', async () => {
    const good = await calibrate(labels, 'ollama:qwen3:8b', gw([row({})]))
    expect(good).toMatchObject({ trusted: true, agreement: 1, misses: [] })
    const yes: Provider = async () => ({ content: '{"grounded":true,"reason":"fine"}', toolCalls: [], tokensIn: 1, tokensOut: 1 })
    const lazy = await calibrate(labels, 'ollama:qwen3:8b', gw([row({})], { fake: yes }))
    expect(lazy.trusted).toBe(false); expect(lazy.agreement).toBeCloseTo(0.5)
  })
  it('too few labels is never trusted, and an unavailable judge counts against it', async () => {
    expect((await calibrate(labels.slice(0, 5), 'x:y', gw([row({})]))).trusted).toBe(false)
    const none = await calibrate(labels, 'fake:judge-1', gw([row({})]))
    expect(none.trusted).toBe(false)
  })
})

// ---- jobs ----
function jobDb(initial: { id: number; kind: string; payload: Record<string, unknown>; attempts: number }[]) {
  const queue = initial.map((j) => ({ ...j, status: 'queued' }))
  const finished: { id: number; ok: boolean; error?: string }[] = []
  const inserted: Record<string, unknown>[] = []
  const db = {
    rpc: (fn: string, a: Record<string, unknown>) => {
      if (fn === 'ai_claim_job') { const j = queue.find((x) => x.status === 'queued' && (a.p_kinds as string[]).includes(x.kind)); if (j) { j.status = 'running'; j.attempts++ } return Promise.resolve({ data: j ? [j] : [], error: null }) }
      if (fn === 'ai_finish_job') { finished.push({ id: a.p_id as number, ok: a.p_ok as boolean, error: a.p_error as string }); return Promise.resolve({ data: null, error: null }) }
      return Promise.resolve({ data: 0, error: null })
    },
    from: (t: string) => ({ insert: (r: Record<string, unknown>) => { inserted.push({ t, ...r }); return Promise.resolve({ error: null }) } }),
  } as unknown as Db
  return { db, finished, inserted }
}
describe('jobs', () => {
  it('runs each queued job once, records success and failure, and stops when empty', async () => {
    const { db, finished } = jobDb([{ id: 1, kind: 'judge', payload: {}, attempts: 0 }, { id: 2, kind: 'judge', payload: { bad: true }, attempts: 0 }, { id: 3, kind: 'other', payload: {}, attempts: 0 }])
    const r = await drain(db, { judge: async (j) => { if (j.payload.bad) throw new Error('boom') } })
    expect(r).toEqual({ done: 1, failed: 1 })
    expect(finished).toEqual([{ id: 1, ok: true, error: undefined }, { id: 2, ok: false, error: 'boom' }])
    expect(await runNext(db, { judge: async () => {} })).toBe('empty') // the "other" job is not this worker's kind
  })
  it('the judge job writes a verdict, and fails (to retry later) when no independent judge exists', async () => {
    const payload = { trace_id: 't1', agent: 'sales', question: 'q', answer: 'Sales were $100.', evidence: [{ rows: [{ ty_sales: 100 }], as_of: 'x', row_count: 1 }], judged: 'ollama:qwen3:8b' }
    const a = jobDb([{ id: 1, kind: 'judge', payload, attempts: 0 }])
    await drain(a.db, judgeHandler(a.db, gw([row({})])))
    expect(a.inserted[0]).toMatchObject({ t: 'ai_judgments', trace_id: 't1', grounded: true, judge_model: 'fake:judge-1', judged_model: 'ollama:qwen3:8b' })
    const b = jobDb([{ id: 1, kind: 'judge', payload, attempts: 0 }])
    await drain(b.db, judgeHandler(b.db, gw([])))
    expect(b.inserted).toHaveLength(0); expect(b.finished[0].ok).toBe(false)
  })
})

// ---- alerts ----
const base: Health = { hours: 24, requests: 100, blocked: 2, denied: 1, errors: 0, models: { 'nvidia:big': 100 }, judged: 30, ungrounded: 0, thumbs_down: 1, jobs_failed: 0, jobs_waiting: 3, oldest_ok_sync: new Date().toISOString(), tokens_month: 1000 }
const cfg = { primaryModel: 'nvidia:big', monthlyTokenCap: 1_000_000, staleSyncHours: 14, minSample: 20 }
const ids = (h: Partial<Health>, now = Date.now()) => evaluateAlerts({ ...base, ...h }, now, cfg).map((a) => a.id)
describe('alerts', () => {
  it('a healthy day raises nothing', () => { expect(ids({})).toEqual([]) })
  it('stale or missing sync is critical', () => {
    expect(ids({ oldest_ok_sync: new Date(Date.now() - 20 * 3600_000).toISOString() })).toEqual(['sync-stale'])
    expect(ids({ oldest_ok_sync: null })).toEqual(['sync-never'])
  })
  it('a fallback, a guardrail spike, errors and ungrounded answers each alert, but only with enough questions', () => {
    expect(ids({ models: { 'nvidia:big': 60, 'ollama:qwen3:8b': 40 } })).toEqual(['fallback'])
    expect(ids({ blocked: 40 })).toEqual(['guardrail-spike'])
    expect(ids({ errors: 15 })).toEqual(['errors'])
    expect(ids({ ungrounded: 6 })).toEqual(['ungrounded'])
    expect(ids({ requests: 5, blocked: 4, errors: 3, models: { x: 5 }, judged: 4, ungrounded: 4 })).toEqual([])
  })
  it('failed jobs, a backlog, and the token cap alert', () => {
    expect(ids({ jobs_failed: 2 })).toEqual(['jobs-failed'])
    expect(ids({ jobs_waiting: 500 })).toEqual(['jobs-backlog'])
    expect(ids({ tokens_month: 850_000 })).toEqual(['cap-80'])
    expect(ids({ tokens_month: 1_000_000 })).toEqual(['cap-hit'])
  })
})

describe('worker alerts', () => {
  it('reads the health counts and applies the rules; a failing health call is an error, not a quiet all-clear', async () => {
    const mk = (data: unknown, error: { message: string } | null = null) => ({ rpc: () => Promise.resolve({ data, error }) }) as unknown as Db
    const sick = await healthAlerts(mk({ ...base, errors: 40 }), cfg)
    expect(sick.map((a) => a.id)).toEqual(['errors'])
    expect(await healthAlerts(mk(base), cfg)).toEqual([])
    await expect(healthAlerts(mk(null, { message: 'not allowed' }), cfg)).rejects.toThrow('not allowed')
  })
})

describe('retention', () => {
  const spy = (res: { data?: unknown; error?: { message: string } | null } | 'throws' = { data: { chats: 2 } }) => {
    const calls: { fn: string; args: unknown }[] = []
    const db = { rpc: (fn: string, args: unknown) => { calls.push({ fn, args }); if (res === 'throws') throw new Error('boom'); return Promise.resolve({ data: res.data ?? null, error: res.error ?? null }) } } as unknown as Db
    return { db, calls }
  }
  const at = (hour: number) => Date.UTC(2026, 10, 25, hour, 2)
  it('removes old traces, audit rows and stored chats in the prune hour, with the retention period', async () => {
    const { db, calls } = spy()
    expect(await pruneIfDue(db, at(PRUNE_HOUR_UTC))).toEqual({ ran: true, removed: { chats: 2 } })
    expect(calls).toEqual([{ fn: 'ai_prune', args: { p_days: RETENTION_DAYS } }]); expect(RETENTION_DAYS).toBe(90)
  })
  it('does nothing in any other hour', async () => {
    for (const h of [0, 2, 4, 12, 23]) { const { db, calls } = spy(); expect(await pruneIfDue(db, at(h))).toEqual({ ran: false }); expect(calls).toHaveLength(0) }
  })
  it('a failing prune is reported, never thrown, so the worker still finishes its jobs', async () => {
    expect(await pruneIfDue(spy({ error: { message: 'not allowed' } }).db, at(PRUNE_HOUR_UTC))).toEqual({ ran: true, error: 'not allowed' })
    expect(await pruneIfDue(spy('throws').db, at(PRUNE_HOUR_UTC))).toEqual({ ran: true, error: 'boom' })
  })
})
