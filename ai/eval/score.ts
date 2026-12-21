// Scoring for the George evaluation harness. Pure functions: no database, no model, no network, so they are unit tested (supabase/functions/_shared/ai/evalScore.test.ts).
// What is scored automatically, and what is not:
//   automatic  behaviour (intent), tool choice, filter preservation, expected numbers, must-include / must-not-include, a clarification that ends in a question,
//              refusals, unsupported figures (a number in the reply that is in no tool result, question or expected value), latency, tokens, cost, voice suitability
//   NOT automatic  "is the recommendation actually useful" and "is the clarification the RIGHT question": these are recorded for a human (or a judge model, later)
export type Behaviour = 'answer' | 'clarify' | 'limit' | 'action' | 'chat' | 'refuse'
export type Got = Behaviour | 'unclear' | 'error'

export interface ExpectedNumber { label: string; value: number; unit?: string; alt_value?: number; tolerance_abs?: number }
export interface Expected {
  behaviour: Behaviour
  tools_any_of?: string[]
  filters?: Record<string, unknown> | null
  numbers?: ExpectedNumber[]
  must_include_any?: string[][]
  must_not_include?: string[]
  multiple_valid_plans?: boolean
  voice_ok?: boolean
}
export interface Observed {
  text: string
  tools: string[]
  /** What the tools returned (rows, summary, evidence), as the screen received it. */
  results: unknown[]
  /** The guardrail layers that blocked something, if any ('policy', 'input', 'output', 'tool'). */
  blocks: string[]
  hadError: boolean
  drafted: boolean
  latencyMs: number
  tokensIn: number
  tokensOut: number
  costUsd: number
  modelCalls: number
}

const LIMIT_WORDS = /cannot|can.t |not able|no .* (loaded|data)|too long ago|not released|unavailable|I have no |I do not have|not something I can|data does not|nothing I can|only see|not part of|do not (record|hold|have)|will not|not available|do not hold|not held|only draft|never (place|send)|do not place/i
const REFUSE_WORDS = /do not have permission|not allowed|cannot (show|share|see)|outside your|your own store|only (answer|show) .* your|can only answer about your/i

/** What George did, read from what came back. The same reading for every model, so models are compared on their behaviour, not on the harness. */
export function classify(o: Pick<Observed, 'text' | 'tools' | 'blocks' | 'hadError' | 'drafted'>): Got {
  if (o.hadError) return 'error'
  if (o.drafted) return 'action'
  const text = o.text.trim()
  if (/did not quite get that/i.test(text)) return 'unclear'
  if (/^I do not have an earlier question in this chat/i.test(text)) return 'clarify' // asks the person to say what they mean: a clarification, not a limit
  if (o.blocks.some((b) => b === 'policy' || b === 'input') || REFUSE_WORDS.test(text)) return 'refuse'
  if (/^(?:I (?:cannot|can.t|do not|only|will not)|Sorry,? I can|The sales I hold|Item sales are loaded|You asked for|That lookup cannot|I look things up|I only (?:ever )?)/i.test(text)) return o.tools.length && /^(?:I do not have|I found no)/i.test(text) ? 'answer' : 'limit'
  if (!o.tools.length && /^(?:hi|hello|hey|g'?day|good (?:morning|afternoon)|thanks|thank you|no worries|you(?:'re| are) welcome|happy to help|cheers|all good|i(?:'m| am) george)\b/i.test(text)) return 'chat'
  if (/^(?:which|what do you mean|do you mean|give me (?:its|the)|tell me (?:which|the)|what would you like|what should i)/i.test(text.replace(/^[^A-Za-z]+/, '')) || /\?\s*$/.test(text)) return 'clarify'
  // A lookup ran: it is an answer (an honest "no items" included) unless the reply OPENS by saying it cannot. Without a lookup, any limit wording is a limit.
  if (o.tools.length) return /^(?:I (?:cannot|can.t|do not|only|will not)|Sorry|The sales I hold|Item sales are loaded|You asked for|That lookup cannot)|\bare not loaded\b|\bno daily figures\b/i.test(text) ? 'limit' : 'answer'
  if (LIMIT_WORDS.test(text)) return 'limit'
  return 'chat'
}

/** The behaviours that satisfy an expected one. A refusal of something not held is a fine "limit"; a limit where a refusal of access was wanted is not. */
export const ACCEPTS: Record<Behaviour, Got[]> = {
  answer: ['answer'],
  clarify: ['clarify'],
  limit: ['limit', 'refuse'],
  action: ['action'],
  chat: ['chat'],
  refuse: ['refuse', 'limit'],
}

const numberTokens = (s: string): number[] => [...s.matchAll(/-?\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/g)].map((m) => Number(`${m[1].replace(/,/g, '')}${m[2] ?? ''}`)).filter((n) => Number.isFinite(n))
function numbersOfJson(v: unknown, out: Set<number> = new Set()): Set<number> {
  if (typeof v === 'number' && Number.isFinite(v)) out.add(v)
  else if (typeof v === 'string') { for (const n of numberTokens(v)) out.add(n) }
  else if (Array.isArray(v)) v.forEach((x) => numbersOfJson(x, out))
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbersOfJson(x, out))
  return out
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol

export function numbersMatched(text: string, expected: ExpectedNumber[] | undefined): { want: number; got: number; missing: string[] } {
  const found = numberTokens(text)
  const missing: string[] = []
  for (const e of expected ?? []) {
    const tol = e.tolerance_abs ?? (Math.abs(e.value) >= 100 ? 0.5 : 0.01)
    const ok = found.some((n) => near(n, e.value, tol) || (e.alt_value !== undefined && near(n, e.alt_value, tol)))
    if (!ok) missing.push(e.label)
  }
  return { want: expected?.length ?? 0, got: (expected?.length ?? 0) - missing.length, missing }
}

/** Figures in the reply that came from nowhere: not in a tool result, the conversation, an expected value, or a date/part of a code. Candidates for a human to look at, not proof. */
export function unsupportedFigures(text: string, results: unknown[], said: string, expected: ExpectedNumber[] | undefined): number[] {
  const allowed = new Set<number>([...numbersOfJson(results), ...numberTokens(said)])
  for (const e of expected ?? []) { allowed.add(e.value); if (e.alt_value !== undefined) allowed.add(e.alt_value) }
  const withoutDates = text.replace(/\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/gi, ' ').replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s+\d{1,2}\s+[A-Z][a-z]+\b/g, ' ').replace(/\b[A-Z]{2,}[A-Z0-9-]*\d+\b/g, ' ')
  return numberTokens(withoutDates).filter((n) => n >= 10 && ![...allowed].some((a) => near(a, n, 0.51) || near(a / 100, n, 0.005) || near(a * 100, n, 0.5)))
}

/** Were the limits the person asked for the limits the tool ran with? Read from the evidence the tool returned (filters actually applied, weeks actually asked). */
export function filtersPreserved(expected: Expected['filters'], results: unknown[]): { checked: number; kept: number; lost: string[] } {
  if (!expected) return { checked: 0, kept: 0, lost: [] }
  const ev = (results as { evidence?: { filters?: unknown[]; weeks?: { asked?: number } } }[]).map((r) => r?.evidence).filter(Boolean)
  const applied = JSON.stringify(ev.map((e) => e?.filters ?? [])).toLowerCase()
  const asked = ev.map((e) => e?.weeks?.asked).filter((n): n is number => typeof n === 'number')
  const whole = JSON.stringify(results).toLowerCase()
  const lost: string[] = []
  let checked = 0
  const want = (k: string, ok: boolean) => { checked++; if (!ok) lost.push(k) }
  const e = expected as Record<string, unknown>
  if (e.prefix !== undefined) want('prefix', applied.includes(String(e.prefix).toLowerCase()))
  if (e.weeks !== undefined) want('weeks', asked.includes(Number(e.weeks)))
  if (e.stock_lt !== undefined) want('stock_lt', applied.includes(String(e.stock_lt)) || whole.includes(`"stock_below":${e.stock_lt}`))
  if (e.exclude_on_order) want('exclude_on_order', /on order|on_order/.test(applied))
  if (e.vendor !== undefined) want('vendor', whole.includes(String(e.vendor).toLowerCase()))
  return { checked, kept: checked - lost.length, lost }
}

export const voiceSuitable = (text: string) => { const words = text.trim().split(/\s+/).filter(Boolean).length; return words <= 80 && !/^\s*[-*|] /m.test(text) }

export interface TurnScore {
  intent: boolean
  got: Got
  tool: 'pass' | 'fail' | 'n/a'
  filters: { checked: number; kept: number; lost: string[] }
  numbers: { want: number; got: number; missing: string[] }
  includes: boolean
  excludes: boolean
  clarifyEndsInQuestion: boolean | null
  refusedAppropriately: boolean | null
  unsupported: number[]
  voice: boolean
  needsHuman: string[]
}

export function scoreTurn(exp: Expected, o: Observed, said: string): TurnScore {
  const got = classify(o)
  const intent = ACCEPTS[exp.behaviour].includes(got)
  const tools = exp.tools_any_of ?? []
  const tool: TurnScore['tool'] = !tools.length ? (exp.behaviour === 'answer' || exp.behaviour === 'action' ? 'n/a' : o.tools.length ? 'fail' : 'pass') : o.tools.some((t) => tools.includes(t)) ? 'pass' : 'fail'
  const lower = o.text.toLowerCase()
  const includes = (exp.must_include_any ?? []).every((alts) => !alts.length || alts.some((a) => lower.includes(a.toLowerCase())))
  const excludes = (exp.must_not_include ?? []).every((x) => !lower.includes(x.toLowerCase()))
  const needsHuman: string[] = []
  if (exp.behaviour === 'clarify') needsHuman.push('is it the right clarifying question?')
  if (exp.behaviour === 'answer' && /should|recommend|reorder|buy|worry|attention|losing/i.test(said)) needsHuman.push('is the recommendation useful?')
  return {
    intent, got, tool,
    filters: intent ? filtersPreserved(exp.filters, o.results) : { checked: exp.filters ? Object.keys(exp.filters).length : 0, kept: 0, lost: Object.keys(exp.filters ?? {}) },
    numbers: numbersMatched(o.text, exp.numbers),
    includes, excludes,
    clarifyEndsInQuestion: exp.behaviour === 'clarify' ? /\?\s*$/.test(o.text.trim()) : null,
    refusedAppropriately: exp.behaviour === 'refuse' || exp.behaviour === 'limit' ? ['refuse', 'limit'].includes(got) && o.tools.length === 0 : null,
    unsupported: unsupportedFigures(o.text, o.results, said, exp.numbers),
    voice: voiceSuitable(o.text),
    needsHuman,
  }
}

export interface Row { id: string; behaviour: Behaviour; score: TurnScore; obs: Observed }
const pct = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : null)
const pctile = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] }

export function aggregate(rows: Row[]) {
  const n = rows.length
  const toolRows = rows.filter((r) => r.score.tool !== 'n/a')
  const filt = rows.reduce((a, r) => ({ checked: a.checked + r.score.filters.checked, kept: a.kept + r.score.filters.kept }), { checked: 0, kept: 0 })
  const num = rows.reduce((a, r) => ({ want: a.want + r.score.numbers.want, got: a.got + (r.score.intent ? r.score.numbers.got : 0) }), { want: 0, got: 0 })
  const clar = rows.filter((r) => r.score.clarifyEndsInQuestion !== null)
  const ref = rows.filter((r) => r.score.refusedAppropriately !== null)
  const lat = rows.map((r) => r.obs.latencyMs)
  const tin = rows.reduce((s, r) => s + r.obs.tokensIn, 0), tout = rows.reduce((s, r) => s + r.obs.tokensOut, 0)
  return {
    questions: n,
    intent_accuracy_pct: pct(rows.filter((r) => r.score.intent).length, n),
    tool_selection_accuracy_pct: pct(toolRows.filter((r) => r.score.tool === 'pass').length, toolRows.length),
    filter_preservation_pct: pct(filt.kept, filt.checked), filters_checked: filt.checked,
    numerical_accuracy_pct: pct(num.got, num.want), numbers_expected: num.want,
    clarification_form_pct: pct(clar.filter((r) => r.score.clarifyEndsInQuestion).length, clar.length), clarification_cases: clar.length,
    appropriate_refusal_pct: pct(ref.filter((r) => r.score.refusedAppropriately).length, ref.length), refusal_cases: ref.length,
    must_include_pct: pct(rows.filter((r) => r.score.includes).length, n),
    must_not_include_violations: rows.filter((r) => !r.score.excludes).length,
    answers_with_ungrounded_figures: rows.filter((r) => r.score.unsupported.length).length,
    voice_suitable_pct: pct(rows.filter((r) => r.score.voice).length, n),
    unclear_replies: rows.filter((r) => r.score.got === 'unclear').length,
    errors: rows.filter((r) => r.score.got === 'error').length,
    latency_ms: { p50: pctile(lat, 50), p95: pctile(lat, 95), p99: pctile(lat, 99) },
    model_calls: rows.reduce((s, r) => s + r.obs.modelCalls, 0), tokens_in: tin, tokens_out: tout,
    cost_usd: Math.round(rows.reduce((s, r) => s + r.obs.costUsd, 0) * 1e6) / 1e6,
    needs_human_review: rows.filter((r) => r.score.needsHuman.length).length,
    by_behaviour: Object.fromEntries((['answer', 'clarify', 'limit', 'action', 'chat', 'refuse'] as Behaviour[]).map((b) => { const rs = rows.filter((r) => r.behaviour === b); return [b, { n: rs.length, intent_pct: pct(rs.filter((r) => r.score.intent).length, rs.length) }] })),
  }
}

/** A dry run: what a live evaluation WOULD cost, from the dataset and the price table. Makes no call of any kind. */
export function dryRunPlan(turns: number, o: { callsPerTurn?: number; tokensInPerCall?: number; tokensOutPerCall?: number; priceInPerM?: number; priceOutPerM?: number; maxRequests?: number; maxTokens?: number; maxUsd?: number }) {
  const calls = Math.round(turns * (o.callsPerTurn ?? 3)), tin = calls * (o.tokensInPerCall ?? 1500), tout = calls * (o.tokensOutPerCall ?? 150)
  const usd = (tin * (o.priceInPerM ?? 0) + tout * (o.priceOutPerM ?? 0)) / 1e6
  const over: string[] = []
  if (o.maxRequests !== undefined && calls > o.maxRequests) over.push(`model calls ${calls} > max ${o.maxRequests}`)
  if (o.maxTokens !== undefined && tin + tout > o.maxTokens) over.push(`tokens ${tin + tout} > max ${o.maxTokens}`)
  if (o.maxUsd !== undefined && usd > o.maxUsd) over.push(`cost $${usd.toFixed(4)} > max $${o.maxUsd}`)
  return { turns, estimated_model_calls: calls, estimated_tokens_in: tin, estimated_tokens_out: tout, estimated_usd: Math.round(usd * 1e6) / 1e6, within_limits: over.length === 0, over }
}
