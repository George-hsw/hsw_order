// LOCAL ONLY: a stand-in for Supabase so the REAL app can be driven in a browser against the disposable test database (hsw_rebuild_pg + PostgREST on :54340).
//   /rest/v1/*          -> PostgREST (real row-level security, real JWTs)
//   /functions/v1/ai-chat -> the REAL handler (router, planner, tools, guards, voice), with a stand-in model/voice provider
//   /__ctl, /__log, /__token -> test control: scripted transcripts, request log, tokens for the synthetic users
// Nothing here is deployed or reachable outside this machine. Run: npx vite-node ai/tests/ui/ui-server.ts
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { PostgrestClient } from '@supabase/postgrest-js'
import { Breaker } from '../../../supabase/functions/_shared/ai/gateway'
import { MemoryCache } from '../../../supabase/functions/_shared/ai/cache'
import { handleChat } from '../../../supabase/functions/_shared/ai/handler'
import type { HandlerDeps } from '../../../supabase/functions/_shared/ai/handler'
import { RateLimiter } from '../../../supabase/functions/_shared/ai/policy'
import type { Db } from '../../../supabase/functions/_shared/ai/tools'
import { load, remaining } from '../../eval/ledger'
import { guardFetch, livePrices } from './spendGuard'

const REST = process.env.UI_REST ?? 'http://127.0.0.1:54340', PORT = Number(process.env.UI_PORT ?? 54350)
const SECRET = process.env.AI_E2E_SECRET ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const USERS: Record<string, { id: string; email: string }> = {
  a1: { id: 'a1a1a1a1-0000-0000-0000-000000000001', email: 'a1@test.local' },
  b1: { id: 'b1b1b1b1-0000-0000-0000-000000000002', email: 'b1@test.local' },
  a2: { id: 'a2a2a2a2-0000-0000-0000-000000000003', email: 'a2@test.local' },
  admin: { id: '99999999-0000-0000-0000-000000000009', email: 'admin@test.local' },
}
const RealNow = Date.now.bind(Date)
// Counts the database calls the handler makes (by method and path), so the cost of one question can be read off: /__calls?reset=1
const calls = new Map<string, number>()
const realFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = (async (input: unknown, init?: RequestInit) => { const u = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url; if (u.startsWith(REST)) { const k = `${init?.method ?? 'GET'} ${new URL(u).pathname}`; calls.set(k, (calls.get(k) ?? 0) + 1) } return realFetch(input as string, init) }) as typeof fetch
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (u: { id: string; email: string }) => { const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', exp: Math.floor(RealNow() / 1000) + 86400 })}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }
// Any token signed with this local secret is a user (the load test makes 150 of them); anything else is nobody.
const userOf = (token: string) => { try { const [h, p, s] = token.split('.'); if (!h || !p || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null; const c = JSON.parse(Buffer.from(p, 'base64url').toString()) as { sub?: string; email?: string }; return c.sub ? { id: c.sub, email: c.email ?? '' } : null } catch { return null } }

// The stand-in provider. Chat: tidies the question back (the router/planner decide with rules); transcription: the next scripted transcript; speech: a short valid WAV.
const log: { at: number; kind: string; detail?: string }[] = []
const transcripts: string[] = []
let chatDelayMs = 0, speechFails = 0, speechDelayMs = 0, transcribeFails = 0, speechSec = 0.35, transcribeDelayMs = 0, dupSpeech = false, tinyChunks = false
const wavOf = (sec: number) => { const n = Math.round(8000 * sec), d = Buffer.alloc(44 + n * 2); d.write('RIFF', 0); d.writeUInt32LE(36 + n * 2, 4); d.write('WAVEfmt ', 8); d.writeUInt32LE(16, 16); d.writeUInt16LE(1, 20); d.writeUInt16LE(1, 22); d.writeUInt32LE(8000, 24); d.writeUInt32LE(16000, 28); d.writeUInt16LE(2, 32); d.writeUInt16LE(16, 34); d.write('data', 36); d.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(1500 * Math.sin(i / 6)), 44 + i * 2); return d }
const providerFetch = (async (url: string, init: { body: string }) => {
  if (/audio\/transcriptions/.test(url)) {
    log.push({ at: Date.now(), kind: 'transcribe' })
    if (transcribeDelayMs) await new Promise((r) => setTimeout(r, transcribeDelayMs))
    if (transcribeFails > 0) { transcribeFails--; return new Response('{}', { status: 500 }) }
    return new Response(JSON.stringify({ text: transcripts.shift() ?? '', usage: { seconds: 2, cost: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (/audio\/speech/.test(url)) {
    const text = String((JSON.parse(init.body) as { input?: string }).input ?? '')
    log.push({ at: Date.now(), kind: 'speak', detail: text.slice(0, 160) })
    if (speechDelayMs) await new Promise((r) => setTimeout(r, speechDelayMs))
    if (speechFails > 0) { speechFails--; return new Response('{}', { status: 500 }) }
    return new Response(new Uint8Array(wavOf(speechSec)), { status: 200, headers: { 'content-type': 'audio/wav' } })
  }
  const m = init.body.match(/<latest>([\s\S]*?)<\/latest>/) ?? init.body.match(/<request>([\s\S]*?)<\/request>/)
  return new Response(JSON.stringify({ choices: [{ message: { content: m ? m[1] : '{"tool":"none","args":{}}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
}) as unknown as typeof fetch

// The same frozen trading date as the end-to-end suite (data runs to 18 Oct 2026).
const OFFSET = Date.parse('2026-10-21T12:00:00+11:00') - Date.now()
const RealDate = Date
class Frozen extends RealDate { constructor(...a: unknown[]) { if (a.length === 0) super(RealDate.now() + OFFSET); else super(...(a as [number])) } static now() { return RealDate.now() + OFFSET } }
;(globalThis as { Date: unknown }).Date = Frozen

// UI_REAL=1: George's REAL model providers (from the model registry in this test database) instead of the stand-in, so a person can try George by hand.
// Keys are read only from this process's own environment; with none set, only the registry's local Ollama models are reachable (no cost). Synthetic data only; nothing is deployed.
const REAL = process.env.UI_REAL === '1'
// OpenRouter goes through the hard spending cap (spendGuard.ts, the cumulative ledger). If the live price list or the key cannot be checked, OpenRouter is not used at all.
let orKey = REAL ? process.env.OPENROUTER_API_KEY || undefined : undefined
let modelFetch: typeof fetch = globalThis.fetch
if (orKey) {
  try {
    modelFetch = guardFetch(globalThis.fetch, await livePrices(globalThis.fetch))
    const k = await globalThis.fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${orKey}` } }) // free: reads the key's own limits, spends nothing
    const d = k.ok ? ((await k.json()) as { data?: Record<string, unknown> }).data : undefined
    if (!d) throw new Error(`the key was not accepted (HTTP ${k.status})`)
    const l = load()
    console.log(`openrouter key ok: its own limit ${d.limit ?? 'none'} (${d.limit_reset ?? 'no reset'}), left on it ${d.limit_remaining ?? 'n/a'}, free-model requests today ${JSON.stringify(d.free_model_daily_requests ?? 'n/a')}`)
    console.log(`testing budget: $${remaining(l).toFixed(4)} left of $${l.authorisedUsd} authorised (npx tsx ai/eval/ledger.ts status)`)
  } catch (e) { console.log(`OpenRouter NOT used: ${(e as Error).message}`); orKey = undefined }
}
const realEnv = { dataClass: 'synthetic' as const, ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434', ratePerMinute: 60, timeoutMs: Number(process.env.AI_MODEL_TIMEOUT_MS) || 90_000,
  ...(orKey ? { openrouterKey: orKey } : {}), ...(process.env.NVIDIA_API_KEY ? { nvidiaKey: process.env.NVIDIA_API_KEY } : {}) }
const cache = new MemoryCache()
const deps = (): HandlerDeps => ({ cache, getUser: async (t) => userOf(t), dbFor: (t) => new PostgrestClient(REST, { headers: { Authorization: `Bearer ${t}` } }) as unknown as Db,
  env: REAL ? realEnv : { dataClass: 'synthetic', ollamaUrl: 'http://127.0.0.1:1', ratePerMinute: 100000, openrouterKey: 'local-test-key' }, rate: new RateLimiter(100000), breaker: new Breaker(), fetchImpl: REAL ? modelFetch : providerFetch,
  ...(REAL ? { onFallback: (f: string) => console.log(`model fallback: ${f}`) } : {}) })

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return }
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer)
  const body = Buffer.concat(chunks)
  try {
    if (u.pathname === '/__token') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ token: jwt(USERS[u.searchParams.get('user') ?? 'a1']), user: USERS[u.searchParams.get('user') ?? 'a1'] })); return }
    if (u.pathname === '/__ctl') {
      if (u.searchParams.has('clear')) { transcripts.length = 0; log.length = 0; speechFails = 0; speechDelayMs = 0; transcribeFails = 0; speechSec = 0.35; transcribeDelayMs = 0; dupSpeech = false; tinyChunks = false; chatDelayMs = 0 }
      if (u.searchParams.has('chatDelay')) chatDelayMs = Number(u.searchParams.get('chatDelay'))
      if (u.searchParams.has('speechSec')) speechSec = Number(u.searchParams.get('speechSec'))
      if (u.searchParams.has('transcribeDelay')) transcribeDelayMs = Number(u.searchParams.get('transcribeDelay'))
      if (u.searchParams.has('dupSpeech')) dupSpeech = u.searchParams.get('dupSpeech') === '1'
      if (u.searchParams.has('tinyChunks')) tinyChunks = u.searchParams.get('tinyChunks') === '1'
      transcripts.push(...u.searchParams.getAll('transcript'))
      if (u.searchParams.has('speechFails')) speechFails = Number(u.searchParams.get('speechFails'))
      if (u.searchParams.has('speechDelay')) speechDelayMs = Number(u.searchParams.get('speechDelay'))
      if (u.searchParams.has('transcribeFails')) transcribeFails = Number(u.searchParams.get('transcribeFails'))
      res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ queued: transcripts.length })); return
    }
    if (u.pathname === '/__stats') { const m = process.memoryUsage(); const c = process.cpuUsage(); res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ rss: m.rss, heapUsed: m.heapUsed, cpuUserMs: c.user / 1000, cpuSystemMs: c.system / 1000 })); return }
    if (u.pathname === '/__calls') { const o = Object.fromEntries([...calls.entries()].sort((a, b) => b[1] - a[1])); if (u.searchParams.has('reset')) calls.clear(); res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(o)); return }
    if (u.pathname === '/__log') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(log)); return }
    if (u.pathname === '/functions/v1/ai-chat') {
      log.push({ at: Date.now(), kind: 'chat', detail: body.toString().slice(0, 400) })
      // A slow answer, for the tests that talk while George is thinking: only a typed or spoken question is held (never a recording being turned into words).
      if (chatDelayMs && /"message"/.test(body.toString())) await new Promise((r) => setTimeout(r, chatDelayMs))
      const r = await handleChat(new Request('http://x/ai-chat', { method: req.method, headers: req.headers as Record<string, string>, body: body.length ? body : undefined }), deps())
      res.writeHead(r.status, { ...cors, ...Object.fromEntries(r.headers) })
      if (!r.body) { res.end(); return }
      const reader = r.body.getReader()
      for (;;) {
        const { done, value } = await reader.read(); if (done) break
        let out: Uint8Array = value
        // Faults on the wire, for the browser tests: every speech event sent twice, and the stream cut into tiny pieces (an event split across chunks).
        if (dupSpeech) { const s = Buffer.from(value).toString(); out = Buffer.from(s.replace(/(event: speech\ndata: [^\n]*\n\n)/g, '$1$1')) }
        if (tinyChunks) { for (let i = 0; i < out.length; i += 7) { res.write(out.subarray(i, i + 7)); await new Promise((r) => setTimeout(r, 1)) } } else res.write(out)
      }
      res.end(); return
    }
    if (u.pathname.startsWith('/rest/v1/')) {
      const target = `${REST}/${u.pathname.slice('/rest/v1/'.length)}${u.search}`
      const h: Record<string, string> = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) h[k] = v
      const r = await fetch(target, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : body })
      res.writeHead(r.status, { ...cors, 'content-type': r.headers.get('content-type') ?? 'application/json', ...(r.headers.get('content-range') ? { 'content-range': r.headers.get('content-range')! } : {}) })
      res.end(Buffer.from(await r.arrayBuffer())); return
    }
    res.writeHead(404, cors); res.end('{}')
  } catch (e) { res.writeHead(500, cors); res.end(JSON.stringify({ error: String((e as Error).message) })) }
}).listen(PORT, () => console.log(`ui-server on :${PORT}${REAL ? ` with real providers: ollama${realEnv.openrouterKey ? ', openrouter' : ''}${realEnv.nvidiaKey ? ', nvidia' : ''}` : ''}`))
