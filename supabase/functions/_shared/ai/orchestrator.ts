// The nine-step request path. Security checks (input, policy, tool, output) run in code, never in the model.
// One agent per request. Agents never call each other. v1 is read-only: no tool here writes.
import { callModel } from './gateway.ts'
import { aiError, errorDetail, errorEvent, providerError } from './errors.ts'
import { CONVERSATION_RULE, STYLE_RULE } from './chats.ts'
import { notesBlock } from './memory.ts'
import type { GatewayOpts } from './gateway.ts'
import { looksLikeFollowUp, resolveFollowUp } from './followup.ts'
import { cautionFor } from './quotes.ts'
import { NOT_ALLOWED, SAFE_FALLBACK, checkInput, checkOutput, checkToolArgs, cleanAnswer, mentionsOtherStore, stripCosts } from './guards.ts'
import type { ToolDef } from './guards.ts'
import { MAX_AGE_MS, breakpoint, canUseAgent, canUseTool, checkCaps, costUsd, isFresh } from './policy.ts'
import type { Caps, RateLimiter, Usage } from './policy.ts'
import { UNCLEAR, route, splitQuestion } from './router.ts'
import { CANNOT_ANSWER, USE_CASES, forItem, saysItCannot, structure } from './catalogue.ts'
import type { AgentName, AgentRow, ChatEvent, ChatMessage, Session, ToolResult, ToolSpec } from './types.ts'
import { activeAgent } from './control.ts'
import { forModel } from './minimise.ts'
import { understand } from './understand.ts'
import type { Step } from './understand.ts'
import { modelPlan, rulePlan } from './plan.ts'
import type { Plan } from './plan.ts'
import { ABSTAIN_TEXT, DEFAULT_MIN_CONFIDENCE, abstains, score } from './confidence.ts'
import type { Signals } from './confidence.ts'
import { Recorder, summarise } from './trace.ts'
import type { TraceRecord } from './trace.ts'
import { TOOL_TTL_S, parseResult, planKey, storeVersion, toolKey } from './cache.ts'
import type { Cache } from './cache.ts'
import { pickTier } from './tier.ts'
import { buildSources } from './sources.ts'
import type { Used } from './sources.ts'

export interface Tool {
  def: ToolDef
  spec: ToolSpec
  freshness: keyof typeof MAX_AGE_MS
  /** Runs as the caller (their JWT), so row-level security applies again here. */
  run: (args: Record<string, unknown>, s: Session) => Promise<ToolResult>
  /** Plain-language answer built by code from the data. A tool with one means simple lookups need no cloud model at all. */
  template?: (r: ToolResult, question: string) => string
  /** Always narrate from the template, even when a small model chose the tool: the answer is fully worked out by code. */
  templateOnly?: boolean
  /** What to say, with no model call, when the tool finds nothing. Stops a model answering from memory when there is no evidence. */
  whenEmpty?: string
  /** Never served from or stored in the cache: the tool does something each time (a draft is saved), or must always be live. */
  noCache?: boolean
  /** What it can do with no store: 'sales' totals sales the person may read, 'all' totals the business for an admin, 'none' never needed a store. Unset: needs one store. */
  whole?: 'sales' | 'all' | 'none'
  /** True when these arguments need one store even though the tool can total (one item's stock can be added up; a lowest-stock list cannot). */
  needsStore?: (args: Record<string, unknown>) => boolean
}

export const WHICH_STORE = 'Which store? That one is worked out one store at a time, so ask again with the store’s name.'

export interface AuditRow { traceId: string; agent: string; tool: string; outcome: 'ok' | 'denied' | 'blocked' | 'error'; rowCount?: number; tokensIn?: number; tokensOut?: number; costUsd?: number; detail?: Record<string, unknown> }

export interface Deps {
  gateway: GatewayOpts
  agents: AgentRow[]
  tools: Record<string, Tool>
  prompt: (agent: AgentRow) => string
  audit: (row: AuditRow) => Promise<void> | void
  usage: () => Promise<Usage> | Usage
  caps: Caps
  rate: RateLimiter
  /** Optional. Repeated lookups and plan decisions are reused; see cache.ts for why this is safe. */
  cache?: Cache
  /** The store's data version from the database (newest sync or upload). Part of every cache key, so new data is never hidden by old entries. */
  dataVersion?: string
  /** Called for every answer that passed the output check and was written by a model (template answers are code, nothing to judge). */
  onAnswer?: (a: { traceId: string; agent: string; question: string; answer: string; evidence: ToolResult[]; model: string }) => void
  otherStores: string[]
  /** Earlier questions of this chat (oldest first), read from the person's own stored chat by the handler. Never from the request. */
  history?: string[]
  /** The recent turns of this chat (questions and the answers given), oldest first, for the model that writes the answer. */
  past?: ChatMessage[]
  /** The agent that answered last in this chat: a follow-up the words cannot place stays with it. */
  lastAgent?: AgentName | null
  /** Every request is first rewritten as a clear question (a small-model call), not only follow-ups. The handler turns this on. */
  rewrite?: boolean
  /** A model reads the message with the conversation first and chooses the lookup (understand.ts). Off, or on any problem, the question is matched by rules. */
  understand?: boolean
  /** What the person asked George to keep in mind across chats (memory.ts): background for the models, never a source of a figure. */
  notes?: string[]
  /** A step already understood (the second half of a two-part message). */
  preset?: Step
  /** A question to send back before anything runs (the store meant is unclear). */
  askFirst?: string
  /** Told the fuller question a follow-up was understood as, so the chat can remember it. */
  onUnderstood?: (question: string) => void
  /** The agent for the screen the person is on (a hint for routing only). Checked by the handler against the real agent names. */
  pageAgent?: AgentName
  /** The vendor chosen on that screen, checked by the handler. A draft order that names no vendor is for this one. */
  screenVendor?: string
  rowThreshold?: number
  stepThrough?: boolean
  now?: () => number
  traceId?: () => string
  /** Called once per request, whatever happened, with the summary and timed steps. Best effort: never affects the answer. */
  trace?: (t: TraceRecord, startedAt: number) => void | Promise<void>
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('tool timeout')), ms) })]).finally(() => clearTimeout(t))
}

type Left = { part?: string; step?: Step }

export async function* runChat(message: string, s: Session, d: Deps): AsyncGenerator<ChatEvent> {
  const now = d.now ?? Date.now
  const t0 = now()
  const traceId = (d.traceId ?? (() => crypto.randomUUID()))()
  const rec = new Recorder(now, t0)
  const events: ChatEvent[] = []
  try {
    const left: Left = {} // the second half of a two-part question, said after the first is answered
    let first: Extract<ChatEvent, { type: 'end' }> | undefined
    for await (const e of runChatInner(message, s, d, now, t0, traceId, rec, left)) {
      if (e.type === 'end' && left.part) { first = e; continue } // the answer is not over: the second part follows
      events.push(e); yield e
    }
    if (first && left.part) for await (const e of secondPart(left.part, first, left.step)) { events.push(e); yield e }
  } finally {
    // The summary is written however the request ended (answer, refusal, error, or the client going away).
    try { await d.trace?.(summarise(traceId, message, events, rec, now() - t0), t0) } catch { /* observability must never break an answer */ }
  }

  /**
   * The second half of a two-part question, answered as its own question with every check a question gets. Its words, and anything it prepared, join the first
   * answer. Its sources and confidence are left off, so the ones shown stay true to what they sit under. If it cannot be answered, the person is told which part.
   */
  async function* secondPart(part: string, first: Extract<ChatEvent, { type: 'end' }>, step?: Step): AsyncGenerator<ChatEvent> {
    let said = false, end = first
    yield { type: 'token', text: '\n\n' }
    for await (const e of runChatInner(part, s, { ...d, history: [], past: [], rewrite: false, understand: false, preset: step, askFirst: undefined, onUnderstood: undefined }, now, now(), traceId, rec, {})) {
      if (e.type === 'token') said = true
      if (e.type === 'end') end = { ...e, tokensIn: first.tokensIn + e.tokensIn, tokensOut: first.tokensOut + e.tokensOut, costUsd: first.costUsd + e.costUsd, latencyMs: now() - t0, degraded: first.degraded || e.degraded }
      else if (e.type === 'token' || e.type === 'tool_start' || e.type === 'tool_end') yield e
    }
    if (!said) yield { type: 'token', text: `I could not answer “${part}” here. Send it on its own.` }
    yield end
  }
}

async function* runChatInner(message: string, s: Session, d: Deps, now: () => number, t0: number, traceId: string, rec: Recorder, left: Left): AsyncGenerator<ChatEvent> {
  let tokensIn = 0, tokensOut = 0, cost = 0, modelUsed = ''
  // The audit keeps the exact technical reason. The person is only ever shown plain words: a permission message for anything outside their access,
  // and nothing about how a check works.
  const shownReason = (layer: string, reason: string) =>
    layer === 'policy' || reason === 'store not allowed' ? NOT_ALLOWED
      : layer === 'output' ? 'I could not check that answer against your data, so I am not showing it.'
      : layer === 'tool' && !/^(That data is out of date|Too many tool calls)/.test(reason) ? 'I could not run that lookup. Try asking in a different way.'
      : reason
  const block = async (layer: 'input' | 'policy' | 'tool' | 'output' | 'rate', reason: string, agent = '', tool = '') => {
    await d.audit({ traceId, agent, tool, outcome: layer === 'policy' || layer === 'rate' ? 'denied' : 'blocked', detail: { layer, reason } })
    return { type: 'guardrail_block', layer, reason: shownReason(layer, reason) } as ChatEvent
  }

  // 2 start
  yield { type: 'start', traceId }
  // rate + caps
  if (!d.rate.allow(s.userId)) { yield await block('rate', 'Too many requests. Wait a moment and try again.'); return }
  const cap = checkCaps({ ...(await d.usage()), request: 0 }, d.caps)
  if (!cap.ok) { yield await block('rate', cap.reason!); return }
  // 3 input guardrails
  const inV = checkInput(message)
  if (!inV.ok) { yield await block('input', inV.reason); return }
  // A store this person cannot see: say so plainly, before any agent, tool or model is involved.
  if (mentionsOtherStore(message, d.otherStores)) { yield await block('policy', 'the question names a store outside their access'); return }
  if (d.askFirst) { yield { type: 'token', text: d.askFirst }; yield end(); return }
  // Step one: the request is rewritten as a clear question (spelling fixed; a short follow-up made standalone from this chat's earlier questions).
  // Anything that looks wrong in the rewrite falls back to the words as typed.
  let asked = message
  let preset = d.preset
  if (d.understand && !preset && !s.compare) {
    const tRead = now()
    const read = await understand(message, {
      history: d.history ?? [], past: d.past ?? [], notes: d.notes ?? [], otherStores: d.otherStores, gateway: d.gateway,
      agents: d.agents.map((a) => activeAgent(d.agents, a.agent)).filter((a, i, all): a is AgentRow => !!a && all.indexOf(a) === i && canUseAgent(a, s)),
      paramsOf: (t) => d.tools[t]?.def.params ?? {}, specOf: (t) => d.tools[t]?.spec,
      screen: [`Today is ${new Date(now()).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`, d.pageAgent ? `Screen open: ${d.pageAgent}.` : '', s.scopeLabel ? `Asking about: ${s.scopeLabel}.` : '', d.screenVendor ? `Vendor chosen on screen: ${d.screenVendor}.` : ''].filter(Boolean).join(' '),
      findItems: async (words) => (d.tools.find_items ? ((await d.tools.find_items.run({ query: words, limit: 10 }, s)).rows as { code: string; description: string }[]) : []),
      used: (r, m) => { tokensIn += r.tokensIn; tokensOut += r.tokensOut; cost += costUsd(r.tokensIn, r.tokensOut, m.cost_in_per_m, m.cost_out_per_m) },
    }).catch(() => null)
    // What it made of the message, for the AI screen: which lookups, a question back, a reply, or nothing (the older matching then takes over).
    rec.span('model', tRead, { step: 'understand', understood: !!read, chose: !read ? 'nothing' : 'ask' in read ? 'asked' : 'say' in read ? 'replied' : read.steps.map((x) => x.tool).join(', ') })
    if (read && ('ask' in read || 'say' in read)) { d.onUnderstood?.(message); yield { type: 'token', text: 'ask' in read ? read.ask : cleanAnswer(read.say) }; yield end(); return }
    if (read && 'steps' in read) { preset = read.steps[0]; if (read.steps[1]) { left.part = read.steps[1].question; left.step = read.steps[1] } }
  }
  const tFollow = now()
  const fu = preset
    ? { text: preset.question, changed: preset.question !== message, tried: false, tokensIn: 0, tokensOut: 0, model: undefined }
    : await resolveFollowUp(message, d.history ?? [], d.otherStores, d.gateway, d.past, d.rewrite)
  if (fu.model) { tokensIn += fu.tokensIn; tokensOut += fu.tokensOut; cost += costUsd(fu.tokensIn, fu.tokensOut, fu.model.cost_in_per_m, fu.model.cost_out_per_m) }
  if (fu.tried) rec.span('model', tFollow, { step: 'rewrite', changed: fu.changed, tokens_in: fu.tokensIn, tokens_out: fu.tokensOut }) // the database allows only its known step names
  if (fu.changed) { asked = fu.text; d.onUnderstood?.(asked) }
  const two = preset ? null : splitQuestion(asked)
  if (two) { asked = two[0]; left.part = `${two[1].charAt(0).toUpperCase()}${two[1].slice(1).replace(/[?.!\s]+$/, '')}?` }
  // 4 pick an agent
  const tRoute = now()
  const hint = d.pageAgent && activeAgent(d.agents, d.pageAgent) && canUseAgent(activeAgent(d.agents, d.pageAgent)!, s) ? d.pageAgent : null
  // The conversation stays on its topic: a follow-up whose words name no topic goes to whoever answered last (and only if this person may still use it).
  const last = d.lastAgent && looksLikeFollowUp(message) && activeAgent(d.agents, d.lastAgent) && canUseAgent(activeAgent(d.agents, d.lastAgent)!, s) ? d.lastAgent : null
  // Stores put side by side are a sales report, whatever other words the question uses.
  const r = s.compare ? { agent: 'sales' as const, by: 'keyword' as const } : preset ? { agent: preset.agent.agent, by: 'model' as const } : await route(asked, d.gateway, hint, last)
  rec.span('route', tRoute, { by: 'by' in r ? r.by : 'clarify', agent: r.agent ?? '' })
  if ('by' in r) rec.meta.route_by = r.by
  if (!r.agent) { yield { type: 'token', text: r.clarify }; yield end(); return }
  const agent = activeAgent(d.agents, r.agent)
  // 5 policy, in code
  if (!agent || !canUseAgent(agent, s)) { yield await block('policy', 'You do not have access to that.', r.agent); return }
  yield { type: 'start', traceId, agent: agent.agent }

  // The conversation goes the usual way a chat API takes it: instructions, the earlier turns, then this question. The answer check still accepts figures only from this question's data.
  const past = d.past ?? []
  const messages: ChatMessage[] = [{ role: 'system', content: d.prompt(agent) + STYLE_RULE + (past.length ? CONVERSATION_RULE : '') + notesBlock(d.notes ?? []) }, ...past, { role: 'user', content: asked }]
  const specs = agent.allowed_tools.map((n) => d.tools[n]?.spec).filter((x): x is ToolSpec => !!x)
  const used: Used[] = [] // every tool that ran, for the sources shown under the answer
  const seen: ToolResult[] = [] // exactly what the model was shown: the output check holds it to this and nothing else
  const deadline = t0 + agent.limits.deadline_s * 1000
  let calls = 0
  const sig: Partial<Signals> = { planBy: 'loop' } // what the confidence score is worked out from

  /** Policy, tool guard, run (one retry), freshness, cost stripping, breakpoints, audit. Returns the full result, or null when stopped. */
  async function* execTool(name: string, rawArgs: Record<string, unknown>): AsyncGenerator<ChatEvent, ToolResult | null> {
    if (++calls > agent!.limits.max_tool_calls) { yield await block('tool', 'Too many tool calls for one question.', agent!.agent, name); return null }
    const tool = d.tools[name]
    if (!tool || !canUseTool(agent!, name)) { yield await block('policy', `tool ${name} not allowed`, agent!.agent, name); return null }
    const a = checkToolArgs(tool.def, rawArgs, s)
    if (!a.ok) { yield await block('tool', a.reason, agent!.agent, name); return null }
    const totals = tool.whole === 'none' || (!!s.whole && (tool.whole === 'sales' || (tool.whole === 'all' && s.whole === 'all')) && !tool.needsStore?.(a.args))
    if (!s.storeId && !totals) { yield { type: 'token', text: WHICH_STORE }; yield end(); return null }
    yield { type: 'tool_start', tool: name }
    let out: ToolResult
    const tTool = now()
    const key = d.cache && !tool.noCache && s.storeId ? toolKey(s, name, a.args, `${d.dataVersion ?? '0'}.${await storeVersion(d.cache, s.storeId ?? '')}`) : ''
    const hit = key && d.cache ? parseResult(await d.cache.get(key)) : null
    if (hit) out = hit
    else {
      try {
        const run = () => withTimeout(tool.run(a.args, s), agent!.limits.tool_timeout_s * 1000)
        try { out = await run() } catch { out = await run() } // one retry, reads only
      } catch (e) {
        const err = aiError('tool_failed', { tool: name })
        // why: the lookup's own error (a timeout, or the database's message), kept in the audit log so a failure can be traced. Never shown to the person.
        await d.audit({ traceId, agent: agent!.agent, tool: name, outcome: 'error', detail: { ...errorDetail(err), why: String((e as Error)?.message ?? e).slice(0, 200) } })
        yield errorEvent(err)
        return null
      }
      // Stored only when fresh, so the cache never holds a result that would be refused anyway.
      if (key && d.cache && isFresh(out, MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default, now())) await d.cache.set(key, JSON.stringify(out), TOOL_TTL_S[tool.freshness] ?? TOOL_TTL_S.default)
    }
    const limit = MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default
    rec.span('tool', tTool, { tool: name, rows: out.row_count, cached: !!hit, fresh_ratio: out.as_of && limit ? Math.round(((now() - Date.parse(out.as_of)) / limit) * 100) / 100 : 0 })
    if (out.as_of && limit) sig.freshness = Math.max(sig.freshness ?? 0, (now() - Date.parse(out.as_of)) / limit)
    const sims = (out.rows as { similarity?: unknown }[]).map((r) => r.similarity).filter((x): x is number => typeof x === 'number')
    if (sims.length) sig.retrieval = { top: Math.max(...sims), passages: sims.length }
    if (typeof out.summary?.uncertainty_pct === 'number') sig.uncertaintyPct = out.summary.uncertainty_pct
    if (!isFresh(out, MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default, now())) {
      yield await block('tool', 'That data is out of date, so I will not guess.', agent!.agent, name)
      return null
    }
    out = { ...out, rows: stripCosts(out.rows, tool.def, s) }
    const bp = breakpoint({ isWrite: false, storesSpanned: 1, rowCount: out.row_count, rowThreshold: d.rowThreshold ?? 200, outputFlagged: false, stepThrough: !!d.stepThrough })
    if (bp) { yield { type: 'breakpoint', reason: bp }; if (bp !== 'step-through mode') return null }
    await d.audit({ traceId, agent: agent!.agent, tool: name, outcome: 'ok', rowCount: out.row_count, detail: { params: a.args, cached: !!hit } })
    used.push({ tool: name, result: out })
    yield { type: 'tool_end', tool: name, result: out } // the screen gets the full rows
    return out
  }

  async function* finish(text: string, question: string, fixed = false): AsyncGenerator<ChatEvent> {
    // "I cannot answer that" is said once, in plain words, and whatever was fetched on the way is taken off the screen.
    if (!fixed && saysItCannot(text)) {
      await d.audit({ traceId, agent: agent!.agent, tool: '', outcome: 'ok', tokensIn, tokensOut, costUsd: cost, detail: { model: modelUsed, path: sig.path ?? 'model', noAnswer: true } })
      yield { type: 'no_answer' }; yield { type: 'token', text: CANNOT_ANSWER }; yield end(); return
    }
    const tGuard = now()
    rec.meta.path = fixed ? 'fixed' : sig.path ?? 'model'
    // fixed: a sentence written in code (such as "not in the manuals"), which has nothing to cite.
    const ov = checkOutput(text, { results: seen, question, otherStores: d.otherStores, session: s, relevance: !fixed && sig.path !== 'template', caution: agent!.agent === 'quotes', citations: agent!.agent === 'ops' && !fixed ? seen.reduce((n, r) => n + r.rows.length, 0) : undefined })
    let conf = { value: 0, level: 'low' as 'high' | 'medium' | 'low', reasons: ['The answer was replaced because a check failed.'] }
    let held = false
    if (!ov.ok) { yield await block('output', ov.reason, agent!.agent); yield { type: 'token', text: SAFE_FALLBACK } }
    else {
      conf = score({ ...sig, path: fixed ? 'fixed' : sig.path ?? 'model', planBy: sig.planBy ?? 'loop', support: ov.support } as Signals)
      // Held back, not guessed: below the agent's minimum a model-written answer is not shown (a template or fixed reply is code, so it is).
      if (!fixed && abstains(conf, agent!.limits.min_confidence ?? DEFAULT_MIN_CONFIDENCE)) { held = true; yield await block('output', `confidence too low (${conf.value})`, agent!.agent); yield { type: 'token', text: ABSTAIN_TEXT } }
      else { const tail = agent!.agent === 'quotes' && !fixed ? cautionFor(used.map((u) => u.tool)) : ''; const about = s.scopeLabel && used.some((u) => d.tools[u.tool]?.whole !== 'none') ? `For ${s.scopeLabel}: ` : ''; yield { type: 'token', text: `${about}${tail ? `${cleanAnswer(text)} ${tail}` : cleanAnswer(text)}` }; if (modelUsed) d.onAnswer?.({ traceId, agent: agent!.agent, question, answer: text, evidence: seen, model: modelUsed }) }
    }
    rec.span('guard', tGuard, { ok: ov.ok && !held, level: conf.level, confidence: conf.value, ...(ov.ok ? {} : { reason: ov.reason }) }, ov.ok && !held ? 'ok' : 'blocked')
    if (!fixed && ov.ok && !held) { const items = buildSources(used); if (items.length) yield { type: 'sources', items } }
    yield { type: 'confidence', ...conf }
    await d.audit({ traceId, agent: agent!.agent, tool: '', outcome: ov.ok && !held ? 'ok' : 'blocked', tokensIn, tokensOut, costUsd: cost, detail: { model: modelUsed, confidence: conf.value, level: conf.level, path: fixed ? 'fixed' : sig.path ?? 'model', planBy: sig.planBy ?? 'loop' } })
    yield end()
  }

  // The decision step: a plan from the question alone (rules, then the small model). No data has been fetched or sent anywhere yet.
  const hasTemplate = (t: string) => !!d.tools[t]?.template
  const tPlan = now()
  let plan: Plan | null = s.compare && agent.allowed_tools.includes('get_sales_report') ? { tool: 'get_sales_report', args: {}, narrate: 'template', by: 'rule' }
    : preset && agent.allowed_tools.includes(preset.tool) ? { tool: preset.tool, args: preset.args, narrate: hasTemplate(preset.tool) ? 'template' : 'model', by: 'model' }
    : rulePlan(asked, agent, hasTemplate)
  if (!plan) {
    const pk = d.cache ? await planKey(agent.agent, agent.version, asked) : ''
    const cached = d.cache ? await d.cache.get(pk) : null
    if (cached) { try { const c = JSON.parse(cached) as { tool: string; args: Record<string, unknown> }; if (agent.allowed_tools.includes(c.tool)) plan = { tool: c.tool, args: c.args, narrate: 'model', by: 'model' } } catch { /* a damaged entry is a miss */ } }
    if (!plan) {
      plan = await modelPlan(asked, agent, d.gateway, hasTemplate, (t) => d.tools[t]?.def.params ?? {})
      if (plan && d.cache) await d.cache.set(pk, JSON.stringify({ tool: plan.tool, args: plan.args }), 6 * 3600)
    }
  }
  rec.span('plan', tPlan, { by: plan?.by ?? 'none', tool: plan?.tool ?? '' })
  rec.meta.plan_by = plan ? plan.by : 'loop'
  if (plan?.tool === 'none') { yield { type: 'token', text: UNCLEAR }; yield end(); return } // no lookup answers this: ask, rather than answer something else
  // Step two: the plan gets its final shape (period and measure, read by code). Step three runs it.
  if (plan) {
    const item = forItem(plan.tool, plan.args, asked, agent.allowed_tools, !!s.compare)
    if ('refuse' in item) { yield { type: 'token', text: item.refuse }; yield end(); return }
    if (item.tool !== plan.tool) plan = { ...plan, tool: item.tool, narrate: hasTemplate(item.tool) ? 'template' : 'model' }
    plan = { ...plan, args: item.args }
    const shaped = structure(plan.tool, plan.args, asked)
    if ('refuse' in shaped) { yield { type: 'token', text: shaped.refuse }; yield end(); return }
    plan = { ...plan, args: shaped.args }
    if ((plan.tool === 'draft_order' || plan.tool === 'promo_buys') && !plan.args.vendor_no && d.screenVendor) plan = { ...plan, args: { ...plan.args, vendor_no: d.screenVendor } }
    // A tool that reads a report's grouping and filters from the words is given the question itself, never a model's version of it.
    if (d.tools[plan.tool]?.def.params.words) plan = { ...plan, args: { ...plan.args, words: asked.slice(0, 500) } }
  }
  const need = plan ? USE_CASES[plan.tool]?.needs : undefined
  if (need && !plan!.args[need.arg]) { yield { type: 'token', text: need.ask }; yield end(); return } // ask for the missing detail rather than run a lookup that must fail
  if (plan && d.tools[plan.tool]) {
    const full = yield* execTool(plan.tool, plan.args)
    if (!full) return
    const shown = forModel(full, d.tools[plan.tool].def)
    seen.push(shown)
    if (full.row_count === 0 && d.tools[plan.tool].whenEmpty) { yield* finish(d.tools[plan.tool].whenEmpty!, asked, true); return }
    sig.planBy = plan.by === 'rule' ? 'rule' : 'model'
    const templated = plan.narrate === 'template' || d.tools[plan.tool].templateOnly || shown.report || shown.exact ? d.tools[plan.tool].template?.(shown, asked) : ''
    if (templated) {
      sig.path = 'template' // a simple lookup: nothing leaves for a cloud model
      yield* finish(templated, asked)
      return
    }
    sig.path = 'model'
    const tModel = now()
    const choice = pickTier(asked, (a) => d.gateway.models.some((m) => m.alias === a && m.status === 'active')); rec.meta.tier = choice.tier
    const res = await callModel(choice.tier === 'think' ? choice.alias : agent.model_alias, { maxTokens: choice.maxTokens, messages: [...messages, { role: 'user', content: `Data returned by ${plan.tool}${s.scopeLabel ? ` for ${s.scopeLabel}` : ''} (use only this):
${JSON.stringify(shown)}` }] }, d.gateway) // not a tool-role message: there was no model tool call, and hosted APIs reject a tool message without a matching call id
    if (!res.reply) {
      const err = providerError(res.failures)
      await d.audit({ traceId, agent: agent.agent, tool: '', outcome: 'error', detail: { degraded: true, errors: res.errors, ...errorDetail(err) } })
      yield errorEvent(err)
      yield end(true)
      return
    }
    modelUsed = `${res.model!.provider}:${res.model!.model_id}`
    tokensIn += res.reply.tokensIn; tokensOut += res.reply.tokensOut
    cost += costUsd(res.reply.tokensIn, res.reply.tokensOut, res.model!.cost_in_per_m, res.model!.cost_out_per_m)
    rec.span('model', tModel, { alias: agent.model_alias, tier: choice.tier, model: modelUsed, tokens_in: res.reply.tokensIn, tokens_out: res.reply.tokensOut, fell_back: res.fellBack })
    if (res.fellBack) rec.meta.fell_back = true
    yield* finish(res.reply.content, asked)
    return
  }

  // No plan: let the model ask for tools itself, still seeing only minimised results.
  while (true) {
    if (now() > deadline) { yield errorEvent(aiError('question_timeout')); return }
    const tModel = now()
    const res = await callModel(agent.model_alias, { messages, tools: specs }, d.gateway)
    rec.span('model', tModel, { alias: agent.model_alias, model: res.model ? `${res.model.provider}:${res.model.model_id}` : '', fell_back: res.fellBack }, res.reply ? 'ok' : 'error')
    if (res.fellBack) rec.meta.fell_back = true
    if (res.model) modelUsed = `${res.model.provider}:${res.model.model_id}`
    if (!res.reply) {
      const err = providerError(res.failures)
      await d.audit({ traceId, agent: agent.agent, tool: '', outcome: 'error', detail: { degraded: true, errors: res.errors, ...errorDetail(err) } })
      yield errorEvent(err)
      yield end(true)
      return
    }
    tokensIn += res.reply.tokensIn; tokensOut += res.reply.tokensOut
    cost += costUsd(res.reply.tokensIn, res.reply.tokensOut, res.model!.cost_in_per_m, res.model!.cost_out_per_m)
    if (!res.reply.toolCalls.length) { yield* finish(res.reply.content, asked); return }
    messages.push({ role: 'assistant', content: res.reply.content, toolCalls: res.reply.toolCalls })
    for (const call of res.reply.toolCalls) {
      const item = forItem(call.name, call.args, asked, agent.allowed_tools, !!s.compare)
      if ('refuse' in item) { yield { type: 'token', text: item.refuse }; yield end(); return }
      const full = yield* execTool(item.tool, item.args)
      if (!full) return
      const shown = forModel(full, d.tools[item.tool].def)
      seen.push(shown)
      if (full.row_count === 0 && d.tools[item.tool].whenEmpty) { yield* finish(d.tools[item.tool].whenEmpty!, asked, true); return }
      messages.push({ role: 'tool', name: call.name, tool_call_id: call.id, content: JSON.stringify(shown) })
    }
  }

  function end(degraded = false): ChatEvent {
    return { type: 'end', traceId, tokensIn, tokensOut, costUsd: cost, latencyMs: now() - t0, model: modelUsed, degraded }
  }
}
