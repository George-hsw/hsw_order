// A LIVE run with the real local model (Ollama, qwen3:8b), the real handler and the real local database. No mocked model.
// Skipped unless AI_LIVE=1 (see ai/tests/run-live.sh). Slow on a small GPU, and the results are what a real model does, so they are
// reported rather than assumed: the point is to see where a real model differs from the test doubles.
import { createHmac } from 'node:crypto'
import { PostgrestClient } from '@supabase/postgrest-js'
import { describe, expect, it } from 'vitest'
import { Breaker } from './gateway'
import { handleChat } from './handler'
import { RateLimiter } from './policy'
import type { Db } from './tools'

const URL_ = process.env.AI_E2E_URL!, SECRET = process.env.AI_E2E_SECRET!
const OLLAMA = process.env.AI_E2E_OLLAMA ?? 'http://127.0.0.1:11434'
const BLANK = String.fromCharCode(10, 10)
const A1 = { id: 'a1a1a1a1-0000-0000-0000-000000000001', email: 'a1@test.local' }
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (u: { id: string; email: string }) => { const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }

const deps = () => ({
  getUser: async (t: string) => (t === jwt(A1) ? A1 : null),
  dbFor: (t: string) => new PostgrestClient(URL_, { headers: { Authorization: `Bearer ${t}` } }) as unknown as Db,
  env: { dataClass: 'synthetic' as const, nvidiaKey: process.env.NVIDIA_API_KEY, ollamaUrl: OLLAMA, timeoutMs: 170_000 },
  rate: new RateLimiter(1000), breaker: new Breaker(),
})
async function ask(message: string) {
  const t0 = Date.now()
  const text = await (await handleChat(new Request('http://x/ai-chat', { method: 'POST', headers: { authorization: `Bearer ${jwt(A1)}` }, body: JSON.stringify({ message }) }), deps())).text()
  const events = text.split(BLANK).filter(Boolean).map((b) => JSON.parse(b.match(/^data: (.+)$/m)![1]) as { type: string; [k: string]: unknown })
  return { events, ms: Date.now() - t0, answer: events.filter((e) => e.type === 'token').map((e) => e.text).join(' '), types: events.map((e) => e.type) }
}

describe.skipIf(!process.env.AI_LIVE)('live: real local model, real database', () => {
  it('a plain lookup is answered by code with no model at all', async () => {
    const r = await ask('What were our sales last week?')
    console.log('LIVE template:', r.ms, 'ms', JSON.stringify(r.answer))
    expect(r.answer).toContain('50,000.50'); expect(r.answer).not.toContain('99999')
  })
  it('an open question: the real model plans the tool, the real model narrates, and the output guard holds it to the data', async () => {
    const r = await ask('how are my sales going')
    const end = r.events.find((e) => e.type === 'end') as { model?: string; degraded?: boolean } | undefined
    console.log('LIVE open question:', r.ms, 'ms', r.types.join(','), '| model', end?.model, '| degraded', end?.degraded, '|', JSON.stringify(r.answer), JSON.stringify(r.events.filter((e) => e.type === 'error')))
    expect(r.answer.length).toBeGreaterThan(0) // either a grounded answer or the safe fallback, never silence
    expect(r.answer).not.toContain('99999')
    expect(r.answer).not.toMatch(/<think>/i) // a reasoning model must not leak its thinking into the answer
  }, 400_000)
})
