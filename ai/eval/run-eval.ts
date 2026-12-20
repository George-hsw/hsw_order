// The George evaluation harness. It drives the WHOLE pipeline (handler, rewrite/understand, router, planner, typed tools, row-level security on the scratch database, guards,
// templates), not a standalone model prompt, with a model provider you choose, and scores every turn with ai/eval/score.ts. See AI_AUDIT/LIVE_MODEL_EVALUATION_GUIDE.md.
//
//   npx vite-node ai/eval/run-eval.ts -- --provider mock            (the stand-in model: shows what the rules alone do)
//   npx vite-node ai/eval/run-eval.ts -- --provider ollama --model qwen3:8b   (a LOCAL model, free; needs Ollama running)
//   npx vite-node ai/eval/run-eval.ts -- --dry-run --price-in 3 --price-out 15 --max-usd 5   (no calls at all: size and cost estimate only)
//   npx vite-node ai/eval/run-eval.ts -- --provider hosted --model <id> --url <chat completions url> --key-env MY_KEY --allow-paid --max-usd 5 --max-model-calls 2000
// A hosted (paid) provider is REFUSED unless --allow-paid, --max-usd and the named key variable are all given. Nothing here reads a key from a file; the key is only ever
// the value of the environment variable you name. The scratch database must be up (bash ai/eval/run-eval.sh does that).
import { reserve as reserveSpend, settle as settleSpend } from './ledger'
import { createHash, createHmac } from 'node:crypto'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PostgrestClient } from '@supabase/postgrest-js'
import { Breaker } from '../../supabase/functions/_shared/ai/gateway'
import { MemoryCache } from '../../supabase/functions/_shared/ai/cache'
import { handleChat } from '../../supabase/functions/_shared/ai/handler'
import type { HandlerDeps } from '../../supabase/functions/_shared/ai/handler'
import { RateLimiter } from '../../supabase/functions/_shared/ai/policy'
import type { Db } from '../../supabase/functions/_shared/ai/tools'
import * as usage from '../../supabase/functions/_shared/ai/analytics/model'
import { aggregate, dryRunPlan, scoreTurn } from './score'
import type { Expected, Observed, Row } from './score'

const argv = process.argv.slice(2).filter((a) => a !== '--')
const flag = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? (argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? 'true' : argv[i + 1]) : d }
const num = (k: string) => (flag(k) === undefined ? undefined : Number(flag(k)))
const provider = flag('provider', 'mock')!, model = flag('model', provider === 'ollama' ? 'qwen3:8b' : 'stand-in')!
const dataset = flag('dataset', 'AI_AUDIT/BLIND_EVALUATION_DATASET.json')!
const label = flag('label', `${provider}-${model.replace(/[^A-Za-z0-9.]+/g, '_')}`)!
const outDir = flag('out', `AI_AUDIT/EVIDENCE/eval-${label}`)!
const caps = { maxQuestions: num('max-questions'), maxModelCalls: num('max-model-calls'), maxTokens: num('max-tokens'), maxUsd: num('max-usd'), maxTokensIn: num('max-tokens-in'), maxTokensOut: num('max-tokens-out'), maxMinutes: num('max-minutes') }
// Hosted runs are one request at a time, always: there is no concurrency setting to raise. A retry is a new request: it is counted against every cap above.
const retries = Math.min(2, Math.max(0, num('retries') ?? 0))
const startedAt = Date.now()
if (num('concurrency') !== undefined && num('concurrency')! > 1) { console.error('This harness sends one request at a time (concurrency 1). Nothing was called.'); process.exit(3) }
const price = { inPerM: num('price-in') ?? 0, outPerM: num('price-out') ?? 0 }
const only = flag('only')?.split(',')

interface Q { id: string; user: string; persona?: string; conversation_id: string | null; turn: number; say: string; category?: string; expected: Expected }
const data = JSON.parse(readFileSync(dataset, 'utf8')) as { questions: Q[] }
let questions = data.questions.filter((q) => !only || only.includes(q.id) || only.includes(String(q.conversation_id)))
// Conversations stay whole (a turn needs the turns before it); the question cap counts turns and cuts at a conversation boundary.
if (caps.maxQuestions !== undefined) { const keep: Q[] = []; for (const q of questions) { if (keep.length >= caps.maxQuestions && (q.turn === 1 || !q.conversation_id)) break; keep.push(q) } questions = keep }

if (flag('dry-run')) {
  const plan = dryRunPlan(questions.length, { priceInPerM: price.inPerM, priceOutPerM: price.outPerM, maxRequests: caps.maxModelCalls, maxTokens: caps.maxTokens, maxUsd: caps.maxUsd, callsPerTurn: num('calls-per-turn'), tokensInPerCall: num('tokens-in-per-call'), tokensOutPerCall: num('tokens-out-per-call') })
  console.log(JSON.stringify({ mode: 'dry-run: no database, model or network call was made', dataset, provider, model, conversations: new Set(questions.filter((q) => q.conversation_id).map((q) => q.conversation_id)).size, ...plan, assumptions: 'about 3 model calls per turn, 1500 tokens in and 150 out per call unless --calls-per-turn / --tokens-in-per-call / --tokens-out-per-call are given; prices are what you pass (USD per million tokens)' }, null, 2))
  process.exit(plan.within_limits ? 0 : 2)
}
if (provider === 'hosted') {
  const keyEnv = flag('key-env'), url = flag('url')
  const unbounded = (['maxUsd', 'maxModelCalls', 'maxQuestions', 'maxTokensIn', 'maxTokensOut', 'maxMinutes'] as const).filter((k) => caps[k] === undefined)
  if (unbounded.length) { console.error(`A hosted run needs every limit set (missing: ${unbounded.join(', ')}). Nothing was called.`); process.exit(3) }
  if (!flag('allow-paid') || caps.maxUsd === undefined || !keyEnv || !process.env[keyEnv] || !url) { console.error('A hosted provider needs --allow-paid, --max-usd, --url, and --key-env naming an environment variable that holds the key. Nothing was called.'); process.exit(3) }
  // The cumulative ledger (ai/eval/ledger.ts): this run's cap must fit inside what a person has authorised in total, across every model, planner mode, retry and run. It is zero until they raise it.
  try { reserveSpend(label, caps.maxUsd) } catch (e) { console.error((e as Error).message, 'Nothing was called.'); process.exit(3) }
}

const REST = process.env.UI_REST ?? 'http://127.0.0.1:54340'
const SECRET = process.env.AI_E2E_SECRET ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const USERS: Record<string, { id: string; email: string }> = {
  a1: { id: 'a1a1a1a1-0000-0000-0000-000000000001', email: 'a1@test.local' }, b1: { id: 'b1b1b1b1-0000-0000-0000-000000000002', email: 'b1@test.local' },
  a2: { id: 'a2a2a2a2-0000-0000-0000-000000000003', email: 'a2@test.local' }, admin: { id: '99999999-0000-0000-0000-000000000009', email: 'admin@test.local' },
}
const RealDate = Date, RealNow = Date.now.bind(Date)
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (u: { id: string; email: string }) => { const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', exp: Math.floor(RealNow() / 1000) + 86400 })}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }
const userOf = (token: string) => Object.values(USERS).find((u) => u.id === (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { sub?: string }).sub) ?? null
// The frozen trading date the fixtures are written for (data runs to 18 Oct 2026).
const OFFSET = Date.parse('2026-10-21T12:00:00+11:00') - RealNow()
class Frozen extends RealDate { constructor(...a: unknown[]) { if (a.length === 0) super(RealDate.now() + OFFSET); else super(...(a as [number])) } static now() { return RealDate.now() + OFFSET } }
;(globalThis as { Date: unknown }).Date = Frozen

// Every model call goes through here: counted, capped, and sent to the chosen provider only.
const modelLog: { status: number; stage: string; reply: string; tool_calls?: string }[] = []
const meter = { calls: 0, tokensIn: 0, tokensOut: 0, usd: 0, turnCalls: 0, turnIn: 0, turnOut: 0, stopped: '' }
const realFetch = globalThis.fetch.bind(globalThis)
const OLLAMA = (process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '').replace(/\/v1$/, '')
const stub = (init: { body: string }) => { const m = init.body.match(/<latest>([\s\S]*?)<\/latest>/) ?? init.body.match(/<request>([\s\S]*?)<\/request>/); return new Response(JSON.stringify({ choices: [{ message: { content: m ? m[1] : '{"tool":"none","args":{}}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 }) }
const providerFetch = (async (url: string, init: { body: string; headers?: Record<string, string> }) => {
  if (meter.stopped) return new Response('{}', { status: 429 })
  if ((caps.maxModelCalls !== undefined && meter.calls >= caps.maxModelCalls) || (caps.maxTokens !== undefined && meter.tokensIn + meter.tokensOut >= caps.maxTokens) || (caps.maxUsd !== undefined && meter.usd >= caps.maxUsd) || (caps.maxTokensIn !== undefined && meter.tokensIn >= caps.maxTokensIn) || (caps.maxTokensOut !== undefined && meter.tokensOut >= caps.maxTokensOut) || (caps.maxMinutes !== undefined && Date.now() - startedAt >= caps.maxMinutes * 60000)) { meter.stopped = 'a spending, token, request or time limit was reached'; return new Response('{}', { status: 429 }) }
  meter.calls++; meter.turnCalls++
  let res: Response
  if (provider === 'mock') res = stub(init)
  else if (provider === 'ollama') { const b = JSON.parse(init.body) as Record<string, unknown>; res = await realFetch(`${OLLAMA}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, model, reasoning_effort: 'none' }) }) }
  else {
    const send = () => realFetch(flag('url')!, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env[flag('key-env')!]}` }, body: JSON.stringify({ ...(JSON.parse(init.body) as object), model }), signal: AbortSignal.timeout(Number(flag('timeout-ms', '120000'))) }).catch(() => new Response('{}', { status: 504 }))
    res = await send()
    for (let i = 0; i < retries && (res.status === 429 || res.status >= 500) && meter.calls < (caps.maxModelCalls ?? 0); i++) { meter.calls++; res = await send() } // each retry is a counted request
  }
  const clone = res.clone()
  const j = await clone.json().catch(() => undefined) as { usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: { message?: { content?: string; tool_calls?: unknown } }[] } | undefined
  const u = j?.usage
  if (flag('log-model')) { const sys = (JSON.parse(init.body) as { messages: { role: string; content: string }[] }).messages.find((m) => m.role === 'system')?.content ?? ''; modelLog.push({ status: res.status, stage: sys.replace(/\s+/g, ' ').slice(0, 50), reply: String(j?.choices?.[0]?.message?.content ?? '').slice(0, 300), tool_calls: j?.choices?.[0]?.message?.tool_calls ? JSON.stringify(j.choices[0].message.tool_calls).slice(0, 300) : undefined }) }
  const ti = u?.prompt_tokens ?? 0, to = u?.completion_tokens ?? 0
  meter.tokensIn += ti; meter.tokensOut += to; meter.turnIn += ti; meter.turnOut += to; meter.usd += (ti * price.inPerM + to * price.outPerM) / 1e6
  return res
}) as unknown as typeof fetch

const cache = new MemoryCache()
const deps = (): HandlerDeps => ({ cache, getUser: async (t) => userOf(t), dbFor: (t) => new PostgrestClient(REST, { headers: { Authorization: `Bearer ${t}` } }) as unknown as Db,
  env: { dataClass: 'synthetic', ollamaUrl: 'http://127.0.0.1:1', ratePerMinute: 100000, openrouterKey: 'local-eval-key', timeoutMs: Number(flag('timeout-ms', provider === 'mock' ? '8000' : '120000')) }, rate: new RateLimiter(100000), breaker: new Breaker(), analytics: { findings: usage.findings, byStore: usage.byStore } as unknown as HandlerDeps['analytics'], fetchImpl: providerFetch })

async function ask(user: string, message: string, chat?: string): Promise<Observed & { chatId?: string; stages: string[] }> {
  meter.turnCalls = 0; meter.turnIn = 0; meter.turnOut = 0
  const t0 = RealNow()
  const res = await handleChat(new Request('http://x/ai-chat', { method: 'POST', headers: { authorization: `Bearer ${jwt(USERS[user])}` }, body: JSON.stringify({ message, ...(chat ? { chat_id: chat } : {}) }) }), deps())
  const raw = await res.text()
  const latencyMs = RealNow() - t0
  const events = [...raw.matchAll(/^data: (.+)$/gm)].map((m) => JSON.parse(m[1]) as { type: string; [k: string]: unknown })
  const ends = events.filter((e) => e.type === 'tool_end')
  const blocks = events.filter((e) => e.type === 'guardrail_block').map((e) => String(e.layer))
  const text = [...events.filter((e) => e.type === 'token').map((e) => String(e.text)), ...events.filter((e) => e.type === 'guardrail_block' && e.layer !== 'output').map((e) => String(e.reason))].join(' ').replace(/\s+/g, ' ').trim()
  const results = ends.map((e) => e.result)
  const drafted = results.some((r) => !!(r as { draft?: unknown; reminder?: unknown } | undefined)?.draft || !!(r as { reminder?: unknown } | undefined)?.reminder)
  return { text, tools: ends.map((e) => String(e.tool)), results, blocks, hadError: events.some((e) => e.type === 'error'), drafted, latencyMs, tokensIn: meter.turnIn, tokensOut: meter.turnOut, costUsd: (meter.turnIn * price.inPerM + meter.turnOut * price.outPerM) / 1e6, modelCalls: meter.turnCalls, chatId: raw.match(/"chatId":"([0-9a-f-]{36})"/)?.[1], stages: [] }
}

async function main() {
  mkdirSync(outDir, { recursive: true })
  // A sealed dataset is checked against its manifest first (a changed file means it is no longer the sealed set), then its own fixture is loaded into the scratch database.
  if (dataset.includes('SEALED_')) {
    const man = JSON.parse(readFileSync('AI_AUDIT/SEALED_MANIFEST.json', 'utf8')) as { files: Record<string, string> }
    const bad = Object.entries(man.files).filter(([f, h]) => createHash('sha256').update(readFileSync(f)).digest('hex') !== h).map(([f]) => f)
    if (bad.length) { console.error(`The sealed set no longer matches its manifest: ${bad.join(', ')}. It is regression data now; regenerate with a NEW holdout for an unbiased claim.`); if (!flag('allow-unsealed')) process.exit(1) }
  }
  const fixture = flag('fixture')
  if (fixture) execSync('docker exec -i hsw_rebuild_pg psql -q -v ON_ERROR_STOP=1 -U postgres', { input: readFileSync(fixture), stdio: ['pipe', 'ignore', 'inherit'] })
  const rows: (Row & { say: string; user: string; conversation_id: string | null; turn: number; category?: string; reply: string; tools: string[] })[] = []
  const lastChat = new Map<string, string>()
  const t0 = RealNow()
  for (const q of questions) {
    if (meter.stopped) break
    const key = q.conversation_id ? `${q.user}:${q.conversation_id}` : ''
    if (q.conversation_id && q.turn === 1) lastChat.delete(key)
    const o = await ask(q.user, q.say, key ? lastChat.get(key) : undefined)
    if (key && o.chatId) lastChat.set(key, o.chatId)
    const score = scoreTurn(q.expected, o, q.say)
    if (flag('log-model')) { process.stdout.write(`   model: ${JSON.stringify(modelLog.splice(0))}\n`) }
    rows.push({ id: q.id, behaviour: q.expected.behaviour, score, obs: o, say: q.say, user: q.user, conversation_id: q.conversation_id, turn: q.turn, category: q.category, reply: o.text.slice(0, 400), tools: o.tools })
    process.stdout.write(`${score.intent ? 'ok  ' : 'MISS'} ${q.id} ${q.expected.behaviour}->${score.got} [${o.tools.join(',')}] ${o.latencyMs}ms ${q.say.slice(0, 50)}\n`)
  }
  const done = rows.length
  const summary = { ...aggregate(rows), run: { dataset, provider, model, understand: flag('understand', 'as set in the database'), turns_run: done, turns_planned: questions.length, stopped_early: meter.stopped || null, wall_seconds: Math.round((RealNow() - t0) / 1000), model_calls: meter.calls, price_per_million_tokens: price, caps } }
  writeFileSync(`${outDir}/results.json`, JSON.stringify({ summary, rows: rows.map((r) => ({ id: r.id, user: r.user, conversation_id: r.conversation_id, turn: r.turn, category: r.category, say: r.say, expected: r.behaviour, got: r.score.got, intent: r.score.intent, tool: r.score.tool, filters: r.score.filters, numbers: r.score.numbers, includes: r.score.includes, excludes: r.score.excludes, unsupported: r.score.unsupported, voice: r.score.voice, needsHuman: r.score.needsHuman, tools: r.tools, latencyMs: r.obs.latencyMs, tokensIn: r.obs.tokensIn, tokensOut: r.obs.tokensOut, modelCalls: r.obs.modelCalls, reply: r.reply })) }, null, 1))
  console.log(JSON.stringify(summary, null, 1))
  console.log(`written ${outDir}/results.json${existsSync(outDir) ? '' : ''}`)
}
main().then(() => { if (provider === 'hosted') settleSpend(label, meter.usd); process.exit(0) }, (e) => { if (provider === 'hosted') settleSpend(label, meter.usd); console.error(e); process.exit(1) })
