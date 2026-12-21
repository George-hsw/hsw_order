// The whole request handler, with every outside thing handed in (auth, database, provider keys, clock), so it runs the same in the edge
// function and in tests. The edge function (ai-chat/index.ts) only wires in the real Deno pieces.
import type { TermCounts } from './entities.ts'
import { Breaker, chainFor } from './gateway.ts'
import type { GatewayOpts } from './gateway.ts'
import type { Cache } from './cache.ts'
import { runChat } from './orchestrator.ts'
import type { AuditRow } from './orchestrator.ts'
import { nvidiaProvider, ollamaProvider, openrouterProvider } from './providers.ts'
import { PROMPTS } from './prompts.generated.ts'
import { RateLimiter, checkCaps, costUsd } from './policy.ts'
import type { Caps } from './policy.ts'
import { shouldSample } from './judge.ts'
import { isAgentName } from './router.ts'
import { exportOtlp } from './trace.ts'
import { MAX_IMAGE_CHARS, describePhoto, validImage, withPhoto } from './photo.ts'
import { CHECK_THE_CHAT, aussie, pieces, synthesize, transcribe, validAudio, validSpeak, validSpeech } from './voice.ts'
import type { Said } from './voice.ts'
import { spaceTools } from './space.ts'
import { embedFor, ragTools } from './rag.ts'
import { modelRerank } from './rerank.ts'
import { measureFromPhoto } from './measure.ts'
import { toneBlock } from './tone.ts'
import { suggestionsFor } from './suggestions.ts'
import { aiError, errorDetail, errorEvent } from './errors.ts'
import { checkAgents, checkModels } from './config.ts'
import type { ConfigProblem } from './config.ts'
import { stateFrom } from './workingState.ts'
import type { WorkingState } from './workingState.ts'
import { TurnRecorder, isUuid, memoryFrom, storeFrom, lastTurnFrom, reportFrom, lastAgentFrom, conversationFrom } from './chats.ts'
import { answersAsk, resolveScope } from './scope.ts'
import { applyPrefs, continueReport, memoryReply, noteProblem, parseMemory } from './memory.ts'
import type { Prefs } from './memory.ts'
import { mentionsOtherStore } from './guards.ts'
import { buildTools, sessionFor } from './tools.ts'
import type { AnalyticsFns, Db } from './tools.ts'
import type { AgentRow, ChatEvent, ChatMessage, DataClass, ModelRow, Provider, ModelReply } from './types.ts'

export const DEFAULT_CAPS: Caps = { request: 4000, userDay: 200_000, storeMonth: 5_000_000, globalMonth: 50_000_000 }
// Admins have no daily limit per person (they test and run the business); the store and business monthly limits still apply to everyone.
export const capsFor = (base: Caps, s: { admin: boolean }): Caps => (s.admin ? { ...base, userDay: Number.POSITIVE_INFINITY } : base)

export interface HandlerDeps {
  /** Force a planning mode (A rules, B model-assisted reading, C structured semantic planning). Absent: the ai_settings switches decide. */
  planner?: 'A' | 'B' | 'C'
  getUser(token: string): Promise<{ id: string; email: string } | null>
  /** A database client that sends the CALLER's token, so Row Level Security applies to everything the AI does. */
  dbFor(token: string): Db
  env: { /** Requests a person may make a minute (counted in the database). Default 20; a test run raises it. */ ratePerMinute?: number; nvidiaKey?: string; openrouterKey?: string; /** A secret only this function holds. Token usage for the caps is recorded with a token derived from it, so a person cannot write or forge usage themselves. */ usageSecret?: string; ollamaUrl?: string; dataClass: DataClass; caps?: Caps; timeoutMs?: number; /** OpenTelemetry collector (optional): Phoenix, Langfuse, Grafana Tempo... */ otlpEndpoint?: string; otlpHeaders?: Record<string, string> }
  rate: RateLimiter
  breaker: Breaker
  cache?: Cache
  /** Share of model-written answers queued for the judge (default 5%). */
  judgeRate?: number
  /** Called with every finished trace (tokens, cost, latency, path, tier). Used by the benchmark; nothing in production needs it. */
  onTrace?: (t: import('./trace.ts').TraceRecord) => void
  analytics?: AnalyticsFns
  /**
   * Evaluating a candidate agent version before it is published: that exact version (draft or not) stands in for the live one, in memory only.
   * Set only by the evaluation harness, never from a request, and the edge function does not set it.
   */
  useVersions?: Record<string, number>
  fetchImpl?: typeof fetch
  onFallback?: (m: string) => void
}

// The token the database checks usage writes against: a hash of the secret, so the secret itself is never sent anywhere.
const sha256Hex = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('')
const reportedConfig = new Set<string>() // settings problems already written to the audit log by this instance
const usageReady = new Set<string>() // tokens the database has already accepted, so the first admin request is the only one that has to set it up

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const MAX_BODY = 4000
export const RATE_PER_MINUTE = 20

export async function handleChat(req: Request, d: HandlerDeps): Promise<Response> {
  try { return await handleChatInner(req, d) } catch (e) {
    console.error('[ai] unexpected', e instanceof Error ? e.message : 'error') // the person gets a plain message, never the error text
    return reply(500, { error: 'George could not answer. Please try again.' })
  }
}

async function handleChatInner(req: Request, d: HandlerDeps): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  // Refuse a huge body before reading any of it into memory.
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_IMAGE_CHARS + MAX_BODY) return reply(413, { error: 'Too large' })
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
  const user = token ? await d.getUser(token) : null
  if (!user) return reply(401, { error: 'Not signed in' })

  const raw = await req.text()
  if (raw.length > MAX_IMAGE_CHARS + MAX_BODY) return reply(413, { error: 'Too large' })
  let body: { request_id?: unknown; revision?: unknown; cancel_request?: unknown; message?: unknown; store_id?: unknown; suggestions?: unknown; image?: unknown; chat_id?: unknown; page?: unknown; screen_changed?: unknown; vendor_no?: unknown; measure?: unknown; audio?: unknown; speech?: unknown; speak?: unknown }
  try { body = JSON.parse(raw) } catch { return reply(raw.length > MAX_BODY ? 413 : 400, { error: raw.length > MAX_BODY ? 'Too large' : 'Bad request' }) }
  const wantsChips = body.suggestions === true
  const wantsMeasure = body.measure === true // a camera photo to measure: no question, one photo
  const wantsVoice = body.audio !== undefined // a recording to turn into words: no question yet
  const wantsCancel = body.cancel_request !== undefined // stop a request the server is still working on (migration 132)
  const wantsSpeech = body.speech !== undefined // words to be spoken aloud: an answer already on the person's screen
  // Talk mode: say this question's answer aloud in the same request, so the phone does not make a second one for the recording. Anything else is ignored.
  const speak = validSpeak(body.speak) ? body.speak : null
  if (wantsSpeech && !validSpeech(body.speech)) return reply(400, { error: 'That cannot be spoken.' })
  // Which screen the person is on, as the name of that screen's agent. It is a hint only; anything that is not a real agent name is ignored.
  const pageAgent = isAgentName(body.page) ? body.page : undefined
  // The vendor chosen on the screen, used only when the question needs one and names none. Anything that is not a vendor number is ignored.
  const screenVendor = typeof body.vendor_no === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(body.vendor_no) ? body.vendor_no : undefined
  if (wantsVoice && !validAudio(body.audio)) return reply(400, { error: 'That recording cannot be used. Try again, a little shorter.' })
  if (!wantsChips && !wantsMeasure && !wantsVoice && !wantsSpeech && !wantsCancel && typeof body.message !== 'string') return reply(400, { error: 'Bad request' })
  if (wantsMeasure && typeof body.image !== 'string') return reply(400, { error: 'Take a photo to measure.' })
  // Only a photo may make the request big: the words are always short.
  if (!wantsChips && !wantsMeasure && !wantsVoice && !wantsSpeech && !wantsCancel && (body.message as string).length > MAX_BODY) return reply(413, { error: 'Too large' })
  if (body.image !== undefined && !validImage(body.image)) return reply(400, { error: 'That photo cannot be used. Send a JPEG, PNG or WebP photo.' })
  if (body.image === undefined && !wantsVoice && raw.length > MAX_BODY) return reply(413, { error: 'Too large' }) // only a photo or a recording may make the request big

  const db = d.dbFor(token)
  // Every row of the registry is checked before it is used (config.ts): a bad one is left out and reported, never run as it is.
  const configProblems: ConfigProblem[] = []
  const checked = <T>(c: { rows: T[]; problems: ConfigProblem[] }): T[] => { configProblems.push(...c.problems); return c.rows }
  const loadModels = async (): Promise<ModelRow[]> => checked(checkModels(await db.from('ai_models').select('*').then((r: { data: unknown[] | null }) => r.data ?? [])))
  const activeAgents = async (): Promise<AgentRow[]> => checked(checkAgents(await agentRows()))
  const agentRows = async (): Promise<AgentRow[]> => {
    const live = await db.from('ai_agents').select('*').eq('status', 'active').then((r: { data: AgentRow[] | null }) => r.data ?? [])
    if (!d.useVersions) return live
    const out = [...live]
    for (const [agent, version] of Object.entries(d.useVersions)) {
      const row = await db.from('ai_agents').select('*').eq('agent', agent).eq('version', version).then((r: { data: AgentRow[] | null }) => r.data?.[0] ?? null)
      if (!row) continue
      const at = out.findIndex((a) => a.agent === agent)
      if (at >= 0) out[at] = { ...row, status: 'active' }; else out.push({ ...row, status: 'active' })
    }
    return out
  }
  // Who they are comes from the database, never from the request body.
  const enabled = await db.rpc('ai_ok')
  if (enabled.error || enabled.data !== true) return reply(403, { error: 'The assistant is not switched on for you' })
  // Cancelling: only the person who made the request (or an administrator) can; the database does the check and the withdrawal in one step. What it says is what really happened.
  if (wantsCancel) {
    if (!isUuid(body.cancel_request)) return reply(400, { error: 'Bad request' })
    const c = await db.rpc('ai_request_cancel', { p_request: body.cancel_request })
    const row = (Array.isArray(c.data) ? c.data[0] : c.data) as { state: string; withdrawn: number; acted: number } | null
    if (c.error || !row) return reply(503, { error: 'Cancelling is not available right now.' })
    return reply(200, { state: row.state, withdrawn: Number(row.withdrawn), acted: Number(row.acted) })
  }
  const session = await sessionFor(db, user.id, user.email, typeof body.store_id === 'string' ? body.store_id : null)
  if (!session || (!session.storeId && !session.stores?.length)) return reply(403, { error: 'No store to answer for' })

  if (wantsChips) {
    const active = await activeAgents()
    const models = await loadModels()
    const embed = embedFor(models, d.env.ollamaUrl, d.fetchImpl)
    // photo: whether a vision model is usable for this data class, so the screen only sends a photo when it can be read.
    return reply(200, { ...(session.stores?.length ? { many: true } : {}), suggestions: suggestionsFor(active.filter((a: AgentRow) => (a.agent !== 'ops' || embed) && (a.agent !== 'analytics' || d.analytics)), session, 10, pageAgent), photo: chainFor('vision', models, d.env.dataClass).length > 0, voice: !!d.env.openrouterKey && chainFor('transcribe', models, d.env.dataClass).length > 0 })
  }

  // The earlier questions of this chat, read from the person's own stored chat (Row Level Security: only theirs) and only when it is for this store.
  // The request never carries history, so nobody can plant earlier turns.
  let history: string[] = []
  let lastAgent = ''
  let past: ChatMessage[] = []
  // A person who sees many stores keeps one chat across them; which store each question is about is worked out from their words (scope.ts).
  const many = !!session.stores?.length
  let keptStore: string | undefined
  let workState: WorkingState | undefined
  let lastTurn: { q: string; a: string } | undefined
  let lastReport: ReturnType<typeof reportFrom>
  if (isUuid(body.chat_id)) {
    const row = await db.from('ai_sessions').select('id,store_id,turns').eq('id', body.chat_id).then((r: { data: { store_id: string | null; turns: unknown }[] | null }) => r.data?.[0] ?? null)
    if (row && row.store_id === (many ? null : session.storeId)) { history = memoryFrom(row.turns); lastAgent = lastAgentFrom(row.turns); past = conversationFrom(row.turns); keptStore = storeFrom(row.turns); workState = stateFrom(row.turns); lastTurn = lastTurnFrom(row.turns); lastReport = reportFrom(row.turns) }
  }
  let askFirst: string | undefined
  let askedBefore: string | undefined // the question a "Did you mean…?" reply belongs to
  let turnStore: string | undefined
  // Memory (memory.ts), all in code: "remember…", "forget…" and "what do you remember" are answered here, as the caller, with their own rows only.
  const memory = typeof body.message === 'string' ? parseMemory(body.message) : null
  const prefs = async (): Promise<Prefs> => Object.fromEntries(((await db.from('ai_memory').select('key,value').eq('user_id', user.id)).data ?? []).map((r: { key: string; value: string }) => [r.key, r.value]))
  // Their notes, oldest first (ai_notes, their own rows only): background for the models, and listed when they ask what is remembered.
  let notes: string[] = []
  try { notes = (((await db.from('ai_notes').select('text').eq('user_id', user.id).order('created_at', { ascending: true }).limit(20)).data ?? []) as { text: unknown }[]).map((n) => n.text).filter((t): t is string => typeof t === 'string') } catch { /* no notes: George answers without them */ }
  if (memory) {
    let saved: { error: unknown } = { error: null }
    let refused = ''
    if (memory.kind === 'note') {
      const others: string[] = await Promise.resolve(db.rpc('ai_other_store_names')).then((r: { data: string[] | null }) => r.data ?? [], () => [])
      refused = notes.includes(memory.text) ? '' : noteProblem(memory.text, notes.length, (t) => mentionsOtherStore(t, others))
      if (!refused && !notes.includes(memory.text)) saved = await db.from('ai_notes').insert({ user_id: user.id, text: memory.text })
    }
    if (memory.kind === 'forget' && !memory.key) await db.from('ai_notes').delete().eq('user_id', user.id)
    if (memory.kind === 'set') saved = await db.from('ai_memory').upsert(memory.items.map((i) => ({ user_id: user.id, key: i.key, value: i.value, updated_at: new Date().toISOString() })), { onConflict: 'user_id,key' })
    if (memory.kind === 'forget') { const del = db.from('ai_memory').delete().eq('user_id', user.id); saved = await (memory.key ? del.eq('key', memory.key) : del) }
    askFirst = refused || (saved.error ? 'I could not save that just now. Please try again.' : memoryReply(memory, memory.kind === 'list' ? await prefs() : {}, notes))
    turnStore = keptStore
  }
  if (many && typeof body.message === 'string' && !memory) {
    const whole = session.admin ? 'all' as const : session.roles.includes('area') ? 'sales' as const : undefined
    // A store's name sent in reply to "Did you mean…?" answers the question that was asked about.
    const replied = answersAsk(body.message, lastTurn, session.stores!)
    if (replied) askedBefore = replied.question
    // The store chosen on the screen (only one this person may see) stands in when the words name none. It outranks the chat's store when it has
    // just been chosen, or when the chat has none; otherwise a store named earlier is kept for the follow-up.
    const onScreen = session.stores!.some((x) => x.id === body.store_id) ? body.store_id as string : undefined
    const scope = replied?.scope ?? resolveScope(body.message, session.stores!, onScreen && (body.screen_changed === true || !keptStore) ? onScreen : keptStore)
    if (scope.kind === 'ask') { askFirst = scope.text; turnStore = keptStore }
    else if (scope.kind === 'store') { session.storeId = scope.id; session.scopeLabel = scope.name; turnStore = scope.id }
    else if (whole) { session.storeId = null; session.whole = whole; session.compare = scope.compare; session.scopeLabel = scope.compare ? undefined : 'the whole business'; turnStore = '' }
    // Someone who cannot total the business (operations) starts on their own store if they have one; otherwise a lookup that needs a store asks for it.
    else { session.storeId = session.ownStoreId ?? null; session.scopeLabel = session.stores!.find((x) => x.id === session.storeId)?.name }
  }

  // One shared per-minute count across every function instance. If the database cannot answer, the in-memory limit still applies.
  const turn = await db.rpc('ai_rate_take', { p_max: d.env.ratePerMinute ?? RATE_PER_MINUTE })
  if (turn.error) console.error('[ai] rate check failed; using the in-memory limit only')
  else if (turn.data === false) return reply(429, { error: 'Too many requests. Wait a moment and try again.' })

  const [models, agents, usage, others, dataVersion, tone, understandOn, typedPlanOn, plannerSetting] = await Promise.all([
    loadModels(),
    activeAgents(),
    db.rpc('ai_usage', { p_store: session.storeId }).then((r) => (r.data?.[0] ?? { user_day: 0, store_month: 0, global_month: 0 }) as { user_day: number; store_month: number; global_month: number }),
    db.rpc('ai_other_store_names').then((r) => (r.data ?? []) as string[]),
    db.rpc('ai_data_version', { p_store: session.storeId }).then((r) => (typeof r.data === 'string' ? r.data : '0')),
    // the admin's style note: read as this person, checked again by toneBlock, and used only in the prompt of a model-written answer
    Promise.resolve(db.from('ai_settings').select('value').eq('key', 'tone').limit(1)).then((r: { data: { value: string }[] | null }) => r.data?.[0]?.value ?? '').catch(() => ''),
    // the switch for reading each message with the conversation before choosing a lookup
    Promise.resolve(db.from('ai_settings').select('value').eq('key', 'understand').limit(1)).then((r: { data: { value: string }[] | null }) => r.data?.[0]?.value === 'on').catch(() => false),
    // the kill switch for typed planning of restricted item questions: anything but 'off' keeps it on. Off, the restriction is still checked against every plan (nothing is answered broader).
    Promise.resolve(db.from('ai_settings').select('value').eq('key', 'typed_plan').limit(1)).then((r: { data: { value: string }[] | null }) => r.data?.[0]?.value !== 'off').catch(() => true),
    // the planning mode: A (rules), B (model-assisted reading, the 'understand' switch) or C (structured semantic planning). Anything else keeps the older switches.
    Promise.resolve(db.from('ai_settings').select('value').eq('key', 'planner').limit(1)).then((r: { data: { value: string }[] | null }) => r.data?.[0]?.value ?? '').catch(() => ''),
  ])
  const planner: 'A' | 'B' | 'C' = d.planner ?? (plannerSetting === 'A' || plannerSetting === 'B' || plannerSetting === 'C' ? plannerSetting : understandOn ? 'B' : 'A')

  // Ops needs an embedding model to search the manuals. Without one the agent is hidden rather than left to answer from memory.
  const embed = embedFor(models, d.env.ollamaUrl, d.fetchImpl)
  // Likewise Analytics needs its module wired in: no module, no agent.
  const usable = agents.filter((a: AgentRow) => (a.agent !== 'ops' || embed) && (a.agent !== 'analytics' || d.analytics))

  const providers: Record<string, Provider> = { ollama: ollamaProvider(d.env.ollamaUrl, d.fetchImpl) }
  if (d.env.nvidiaKey) providers.nvidia = nvidiaProvider(d.env.nvidiaKey, d.fetchImpl)
  if (d.env.openrouterKey) providers.openrouter = openrouterProvider(d.env.openrouterKey, d.fetchImpl)

  const usageToken = d.env.usageSecret ? await sha256Hex(`usage:${d.env.usageSecret}`) : ''
  // The first request an admin makes records the token with the database (it refuses everyone else, and never replaces one it has).
  if (usageToken && session.admin && !usageReady.has(usageToken)) { const r = await db.rpc('ai_usage_init', { p_token: usageToken }); if (r.data === true) usageReady.add(usageToken) }
  const auditRows: Promise<unknown>[] = []
  const audit = (r: AuditRow) => {
    const tokens = (r.tokensIn ?? 0) + (r.tokensOut ?? 0)
    if (usageToken && tokens > 0) auditRows.push(Promise.resolve(db.rpc('ai_usage_write', { p_token: usageToken, p_store: session.storeId, p_tokens: tokens, p_cost: r.costUsd ?? 0 })).catch(() => {})) // what the caps count
    auditRows.push(Promise.resolve(db.from('ai_audit').insert({
      store_id: session.storeId, trace_id: r.traceId, agent: r.agent, tool: r.tool, outcome: r.outcome, row_count: r.rowCount ?? null,
      tokens_in: r.tokensIn ?? null, tokens_out: r.tokensOut ?? null, cost_usd: r.costUsd ?? null, detail: r.detail ?? {},
    })).catch(() => {})) // an audit failure must not leak into the answer; it is retried by the platform's own logs
  }

  // A bad setting is written to the audit log once per instance (not on every question), as a `config` error naming the row and the field.
  const unreported = configProblems.filter((p) => !reportedConfig.has(`${p.kind} ${p.id} ${p.field} ${p.reason}`))
  if (unreported.length) {
    for (const p of unreported) reportedConfig.add(`${p.kind} ${p.id} ${p.field} ${p.reason}`)
    audit({ traceId: '', agent: '', tool: 'config', outcome: 'error', detail: errorDetail(aiError('bad_config', { problems: unreported.slice(0, 20) })) })
  }

  // A spoken question: turned into words once (never stored) and handed back for the person to check. It counts against the same limits as a typed question.
  if (wantsVoice) {
    const cap = checkCaps({ userDay: Number(usage.user_day), storeMonth: Number(usage.store_month), globalMonth: Number(usage.global_month), request: 0 }, capsFor(d.env.caps ?? DEFAULT_CAPS, session))
    if (!cap.ok) return reply(429, { error: 'The usage limit has been reached. Type your question tomorrow, or ask your admin.' })
    const began = Date.now()
    const heard = await transcribe(body.audio as { data: string; format: string }, { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 30_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) })
    audit({ traceId: '', agent: '', tool: 'voice', outcome: heard.ok ? 'ok' : 'error', tokensIn: heard.ok ? heard.tokensIn : undefined, costUsd: heard.ok ? heard.costUsd : undefined, detail: { ms: Date.now() - began, model: heard.ok ? heard.model : '', ...(!heard.ok && heard.errors ? { error: heard.errors } : {}) } })
    await Promise.allSettled(auditRows)
    return heard.ok ? reply(200, { text: heard.text }) : reply(503, { error: heard.why })
  }

  // An answer spoken aloud: the words go to the chosen voice model once and the recording comes straight back. Neither is stored. Same limits as a typed question.
  if (wantsSpeech) {
    const cap = checkCaps({ userDay: Number(usage.user_day), storeMonth: Number(usage.store_month), globalMonth: Number(usage.global_month), request: 0 }, capsFor(d.env.caps ?? DEFAULT_CAPS, session))
    if (!cap.ok) return reply(429, { error: 'The usage limit has been reached.' })
    const started = Date.now()
    const said = await synthesize(body.speech as { text: string; voice: string }, { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 15_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) })
    audit({ traceId: '', agent: '', tool: 'speech', outcome: said.ok ? 'ok' : 'error', tokensIn: said.ok ? said.tokensIn : undefined, costUsd: said.ok ? said.costUsd : undefined, detail: { ms: Date.now() - started, ...(said.ok ? { model: said.model } : { error: said.why }) } })
    await Promise.allSettled(auditRows)
    return said.ok ? reply(200, { audio: said.audio }) : reply(503, { error: 'The voice is not available right now.' })
  }

  // Measuring from the camera: the photo goes to the spatial model once (never stored); what comes back is checked and rounded by code (measure.ts).
  if (wantsMeasure) {
    const m = await measureFromPhoto(body.image as string, { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 30_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) })
    audit({ traceId: '', agent: '', tool: 'measure', outcome: m.ok ? 'ok' : 'error', tokensIn: m.ok ? m.tokensIn : undefined, tokensOut: m.ok ? m.tokensOut : undefined, detail: { model: m.ok ? m.result.model : '' } })
    await Promise.allSettled(auditRows)
    return m.ok ? reply(200, { measure: m.result }) : reply(503, { error: m.why })
  }

  // A photo is described once by the vision model (never stored), cleaned, and then handled as ordinary text by the guards and agents.
  let question = askedBefore ?? (body.message as string)
  if (!memory && typeof body.message === 'string') {
    // A short reply to a sales report ("by item", "just Crates", "and last month?") carries it on; a report with no grouping or period gets the person's own.
    const carried = lastReport ? continueReport(question, lastReport) : null
    question = carried ?? applyPrefs(question, /report|break ?down/i.test(question) ? await prefs().catch(() => ({})) : {})
  }
  if (typeof body.image === 'string') {
    const seeing = await describePhoto(body.image, { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 20_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) })
    audit({ traceId: '', agent: '', tool: 'vision', outcome: seeing.ok ? 'ok' : 'error', tokensIn: seeing.ok ? seeing.tokensIn : undefined, tokensOut: seeing.ok ? seeing.tokensOut : undefined, detail: { model: seeing.ok ? seeing.model : '' } })
    if (!seeing.ok) { await Promise.allSettled(auditRows); return reply(503, { error: seeing.why }) }
    question = withPhoto(question, seeing.text)
  }

  // A request with an id is known to the server from here: the same id again is refused, and a later request in the chat replaces it. A server without migration 132 runs it as before.
  let reqId: string | undefined
  if (isUuid(body.request_id)) {
    const b = await db.rpc('ai_request_begin', { p_request: body.request_id, p_chat: isUuid(body.chat_id) ? body.chat_id : null, p_revision: Number.isInteger(body.revision) ? body.revision : 0 })
    if (!b.error && b.data === 'duplicate') return reply(409, { error: 'That request is already being handled.' })
    if (!b.error && b.data === 'running') reqId = body.request_id
  }
  /** What the server knows about this request now. Asked before each expensive step and before anything is saved or spoken. */
  const stillWanted = async (): Promise<string | null> => {
    if (!reqId) return null
    try { const r = await db.rpc('ai_request_state', { p_request: reqId }); return r.error || r.data === 'running' || r.data == null ? null : String(r.data) } catch { return null }
  }

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder()
      const send = (e: ChatEvent) => controller.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`))
      const recorder = new TurnRecorder()
      recorder.store = turnStore
      if (!memory && typeof body.message === 'string' && question !== body.message && typeof body.image !== 'string') recorder.understood = question
      // Talk mode: what the answer says, gathered the way the screen gathers it, and the clips being made for it.
      let words = '', instead = '', held = false, check = false
      const hear = (e: ChatEvent) => {
        if (e.type === 'token') words = words ? `${words} ${e.text}` : e.text
        else if (e.type === 'no_answer') { held = true; check = false }
        else if (e.type === 'breakpoint') { instead = e.reason; held = true }
        else if (e.type === 'guardrail_block') { if (e.layer !== 'output') instead = e.reason; held = true }
        else if (e.type === 'error') { instead = e.message; held = true }
        else if (e.type === 'tool_end' && (e.result.draft != null || e.result.reminder != null)) check = true
      }
      let clips: { line: string; check: boolean; parts: string[]; made: Promise<Said>[] } | null = null
      // Started the moment the answer is complete, before the chat is saved, so the voice is being made while the rest of the turn is tidied up.
      const startSpeech = () => {
        if (!speak || clips) return
        const line = aussie(words.trim() || instead, !held, speak.turn)
        const parts = pieces(check ? `${line} ${CHECK_THE_CHAT}` : line)
        if (!parts.length) return
        if (!checkCaps({ userDay: Number(usage.user_day), storeMonth: Number(usage.store_month), globalMonth: Number(usage.global_month), request: 0 }, capsFor(d.env.caps ?? DEFAULT_CAPS, session)).ok) return
        const gw: GatewayOpts = { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 15_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) }
        clips = { line, check, parts, made: parts.map((text) => {
          const started = Date.now()
          return synthesize({ text, voice: speak.voice }, gw).catch((): Said => ({ ok: false, why: 'failed' })).then((said) => {
            audit({ traceId: '', agent: '', tool: 'speech', outcome: said.ok ? 'ok' : 'error', tokensIn: said.ok ? said.tokensIn : undefined, costUsd: said.ok ? said.costUsd : undefined, detail: { ms: Date.now() - started, inline: true, ...(said.ok ? { model: said.model } : { error: said.why }) } })
            return said
          })
        }) }
      }
      let saved = false, gone = ''
      const saveTurn = async () => {
        if (reqId) { const st = await stillWanted(); if (st) { gone = st; return } } // a cancelled request does not become the latest state of the chat
        saved = true
        const t = recorder.turn(body.message as string, typeof body.image === 'string')
        if (!t) return
        try {
          const r = await db.rpc('ai_session_append', { p_id: isUuid(body.chat_id) ? body.chat_id : null, p_store: many ? null : session.storeId, p_title: (body.message as string).trim().slice(0, 80), p_turn: t })
          if (!r.error && isUuid(r.data)) send({ type: 'chat', chatId: r.data })
          else console.error('[ai] chat not saved')
        } catch { console.error('[ai] chat not saved') } // saving history must never reach the answer
      }
      try {
        const caps = capsFor(d.env.caps ?? DEFAULT_CAPS, session)
        // The small model call a manual search may make (reorder): same privacy rules, and counted against the usage limits.
        const searchModels = { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 20_000, breaker: d.breaker }
        const searchUsed = (tool: string) => (r: ModelReply, m: ModelRow) => audit({ traceId: '', agent: 'ops', tool, outcome: 'ok', tokensIn: r.tokensIn, tokensOut: r.tokensOut, costUsd: costUsd(r.tokensIn, r.tokensOut, m.cost_in_per_m, m.cost_out_per_m), detail: { model: `${m.provider}:${m.model_id}` } })
        const tools = { ...buildTools(db, d.analytics, reqId), ...(embed ? ragTools(db, embed, undefined, modelRerank(searchModels, searchUsed('rerank'))) : {}), ...spaceTools(db) }
        for await (const e of runChat(question, session, {
          gateway: { models, providers, dataClass: d.env.dataClass, timeoutMs: d.env.timeoutMs ?? 20_000, breaker: d.breaker, onFallback: (f) => d.onFallback?.(`${f.alias}: ${f.from} -> ${f.to ?? 'none'} (${f.reason})`) },
          // A saved agent row may still name a tool the app no longer has: it is never offered to a model.
          agents: checkAgents(usable, Object.keys(tools)).rows, tools, prompt: (a) => (PROMPTS[`${a.agent}@${a.prompt_version}`] ?? '') + toneBlock(tone),
          audit, usage: () => ({ request: 0, userDay: Number(usage.user_day), storeMonth: Number(usage.store_month), globalMonth: Number(usage.global_month) }), caps,
          rate: d.rate, cache: d.cache, dataVersion, otherStores: others, history, past, pageAgent, screenVendor, rewrite: true, understand: planner === 'B', planner, channel: body.speak !== undefined ? 'voice' : 'text', typedPlan: typedPlanOn, notes,
          // What a typed word means in this person's own authorised stock (counts only, as the caller): see entities.ts.
          resolve: async (term) => { const stores = session.storeIds?.length ? session.storeIds : session.storeId ? [session.storeId] : []; if (!stores.length) return null; const r = await db.rpc('ai_resolve_term', { p_stores: stores, p_term: term }); const row = Array.isArray(r.data) ? r.data[0] : null; return r.error || !row ? null : (row as TermCounts) },
          conversationId: isUuid(body.chat_id) ? body.chat_id : undefined, lastAgent: isAgentName(lastAgent) ? lastAgent : null, askFirst, onUnderstood: (q) => { recorder.understood = q }, state: workState, onState: (w) => { recorder.state = w },
          // One trace per request, however it ended: written as the caller (row-level security ties it to them) and optionally sent on as OpenTelemetry.
          trace: (t, startedAt) => {
            try { d.onTrace?.(t) } catch { /* a reporting hook must never affect an answer */ }
            auditRows.push((async () => {
              const { spans, ...row } = t
              let res = await db.from('ai_traces').insert({ ...row, store_id: session.storeId })
              // The function can be deployed before migration 129 adds the newer columns: the trace is then still written, with the original fields only.
              if (res.error) { const { conversation_id: _a, agent_version: _b, prompt_version: _c, filters: _d, constraints_ok: _e, first_answer_ms: _f, tool_ms: _g, model_ms: _h, failure: _i, retries: _j, action_outcome: _k, ...legacy } = row; res = await db.from('ai_traces').insert({ ...legacy, store_id: session.storeId }) }
              if (!res.error && spans.length) await db.from('ai_spans').insert(spans.map((sp) => ({ trace_id: t.trace_id, ...sp })))
              await exportOtlp(d.env.otlpEndpoint, t, startedAt, d.env.otlpHeaders, d.fetchImpl)
            })().catch(() => {})) // observability must never reach the answer
          },
          // Judging happens later in a background job, so the person never waits for it. Only minimised evidence is queued, and it is cleared when done.
          onAnswer: (a) => { if (shouldSample(a.traceId, d.judgeRate ?? 0.05)) auditRows.push(Promise.resolve(db.from('ai_jobs').insert({ kind: 'judge', payload: { trace_id: a.traceId, agent: a.agent, question: a.question, answer: a.answer, evidence: a.evidence, judged: a.model } })).catch(() => {})) },
        })) {
          // A request the person has cancelled or replaced is dropped here: nothing more of it is shown, spoken, saved or remembered.
          if (reqId && (e.type === 'tool_end' || e.type === 'end' || e.type === 'token')) { const st = await stillWanted(); if (st) { gone = st; break } }
          recorder.feed(e); hear(e); if (e.type === 'end') { startSpeech(); await saveTurn() } send(e)
        }
        if (gone) { send({ type: 'cancelled', state: gone }); return }
        if (reqId) { const st = await stillWanted(); if (st) { send({ type: 'cancelled', state: st }); return } }
        if (!saved) await saveTurn() // a lookup that could not be run ends without 'end': the question is still part of the chat
        // The clips, in order, each as soon as it is ready. One that could not be made is sent without audio: the app has its own ways to say it.
        const c = clips as { line: string; check: boolean; parts: string[]; made: Promise<Said>[] } | null
        if (c) for (let i = 0; i < c.parts.length; i++) { const said = await c.made[i]; if (reqId && await stillWanted()) { send({ type: 'cancelled', state: 'cancelled' }); break } send({ type: 'speech', index: i, of: c.parts.length, line: c.line, piece: c.parts[i], check: c.check, ...(said.ok ? { audio: said.audio } : {}) }) }
      } catch {
        send(errorEvent(aiError('internal')))
      } finally {
        if (reqId) { try { await db.rpc('ai_request_finish', { p_request: reqId }) } catch { /* the state stays running until it is superseded or cancelled */ } }
        await Promise.allSettled(auditRows)
        controller.close()
      }
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}
