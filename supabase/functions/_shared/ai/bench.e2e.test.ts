// A LIVE benchmark: the real handler, the real local database and the real models (NVIDIA free tier first, local Ollama as the backup),
// synthetic data only. Skipped unless AI_BENCH=1 (see ai/tests/run-bench.sh). It asks the same questions repeatedly, reads each request's real
// trace (latency, tokens, cost, path, tier) and writes ai/reports/bench-latest.md.
import { createHmac } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { PostgrestClient } from '@supabase/postgrest-js'
import { describe, expect, it } from 'vitest'
import { benchmark, markdown } from './bench'
import type { Sample } from './bench'
import { Breaker } from './gateway'
import { handleChat } from './handler'
import { RateLimiter } from './policy'
import type { Db } from './tools'

const URL_ = process.env.AI_E2E_URL!, SECRET = process.env.AI_E2E_SECRET!
const RUNS = Number(process.env.AI_BENCH_RUNS ?? 6)
const A1 = { id: 'a1a1a1a1-0000-0000-0000-000000000001', email: 'a1@test.local' }
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (u: { id: string; email: string }) => { const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }

const QUESTIONS = [
  'What were our sales last week?', // a template: code words the answer, no model
  'how are my sales going', // a model writes the answer from the data
  'tell me about our sales this year',
  'Why might my sales be going up or down?', // needs reasoning: the thinking model
  'What should I look at in my sales this week?',
]

describe.skipIf(!process.env.AI_BENCH)('benchmark: latency, tokens and cost on the real stack', () => {
  it('measures every kind of answer and writes a report', async () => {
    const samples: Sample[] = []
    for (let i = 0; i < RUNS; i++) {
      for (const message of QUESTIONS) {
        const t0 = Date.now()
        let trace: Sample | null = null
        const res = await handleChat(new Request('http://x/ai-chat', { method: 'POST', headers: { authorization: `Bearer ${jwt(A1)}` }, body: JSON.stringify({ message }) }), {
          getUser: async (t: string) => (t === jwt(A1) ? A1 : null),
          dbFor: (t: string) => new PostgrestClient(URL_, { headers: { Authorization: `Bearer ${t}` } }) as unknown as Db,
          env: { dataClass: 'synthetic' as const, nvidiaKey: process.env.NVIDIA_API_KEY, ollamaUrl: 'http://127.0.0.1:11434', timeoutMs: 60_000 },
          rate: new RateLimiter(10_000), breaker: new Breaker(), judgeRate: 0,
          onTrace: (t) => { trace = { path: t.path, tier: t.spans.find((s) => s.name === 'model' && s.attrs?.step !== 'rewrite')?.attrs?.tier as string ?? '', outcome: t.outcome, latency_ms: 0, tokens_in: t.tokens_in, tokens_out: t.tokens_out, cost_usd: t.cost_usd } },
        })
        await res.text() // read to the last event: the time the person waits
        const ms = Date.now() - t0
        if (trace) samples.push({ ...(trace as Sample), latency_ms: ms })
      }
    }
    const report = benchmark(samples)
    const md = markdown(report, { when: new Date().toISOString().slice(0, 16).replace('T', ' '), models: 'NVIDIA free tier (Nemotron) with local qwen3:8b as backup', runs: samples.length })
    mkdirSync(new URL('../../../../ai/reports/', import.meta.url), { recursive: true })
    writeFileSync(new URL('../../../../ai/reports/bench-latest.md', import.meta.url), md)
    console.log(md)
    expect(samples.length).toBe(RUNS * QUESTIONS.length) // every request left a trace
  }, 900_000)
})
