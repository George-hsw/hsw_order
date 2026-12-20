// Traces: one record per request, plus its timed steps (spans). This is what the AI quality screen reads and what can be exported as
// OpenTelemetry, so any observability tool (Langfuse, Phoenix, Grafana) can be pointed at it later without code changes.
// Privacy: a trace holds the question text (which already passed the input guard, so no emails, phones or card numbers) and counts and
// timings. It never holds tool rows or answers. Traces are pruned after 90 days (ai_prune).
import type { ChatEvent } from './types.ts'

export interface Span { seq: number; name: string; started_ms: number; duration_ms: number; status: 'ok' | 'error' | 'blocked'; attrs: Record<string, unknown> }

export interface TraceRecord {
  trace_id: string; agent: string; route_by: string; plan_by: string; path: string
  outcome: 'ok' | 'blocked' | 'denied' | 'error' | 'degraded'
  latency_ms: number; tokens_in: number; tokens_out: number; cost_usd: number; model: string
  fell_back: boolean; degraded: boolean; cached: boolean
  confidence: number | null; level: string; guard_layer: string; question: string
  // Added by migration 129. Counts, names and timings only: no rows, no answers, no audio, no customer details.
  conversation_id: string | null; agent_version: number | null; prompt_version: string; filters: string; constraints_ok: boolean | null
  first_answer_ms: number | null; tool_ms: number; model_ms: number; failure: string; retries: number; action_outcome: string
  spans: Span[]
}

export class Recorder {
  spans: Span[] = []
  meta: { route_by: string; plan_by: string; path: string; fell_back: boolean; tier?: string; conversation_id?: string; agent_version?: number; prompt_version?: string; filters?: string; constraints_ok?: boolean; retries: number; action_outcome?: string } = { route_by: '', plan_by: '', path: '', fell_back: false, retries: 0 }
  /** Milliseconds from the request's start to the first words of the answer (the first useful thing the person sees). */
  firstAnswerMs?: number
  constructor(private now: () => number, private t0: number) {}
  /** Record a finished step that began at `startedAt` (a value from the same clock). */
  span(name: string, startedAt: number, attrs: Record<string, unknown> = {}, status: Span['status'] = 'ok') {
    const end = this.now()
    this.spans.push({ seq: this.spans.length, name, started_ms: Math.max(0, startedAt - this.t0), duration_ms: Math.max(0, end - startedAt), status, attrs })
  }
}

/** Works out the one-line summary of a request from the events it streamed and the steps the recorder saw. */
export function summarise(traceId: string, question: string, events: ChatEvent[], rec: Recorder, latencyMs: number): TraceRecord {
  let agent = '', model = '', tokensIn = 0, tokensOut = 0, cost = 0, degraded = false, confidence: number | null = null, level = '', layer = '', errored = false, failure = '', action = rec.meta.action_outcome ?? ''
  for (const e of events) {
    if (e.type === 'start' && e.agent) agent = e.agent
    else if (e.type === 'guardrail_block' && !layer) layer = e.layer
    else if (e.type === 'error') { errored = true; failure ||= e.category }
    else if (e.type === 'tool_end' && (e.result as { draft?: unknown }).draft && !action) action = 'proposed'
    else if (e.type === 'confidence') { confidence = e.value; level = e.level }
    else if (e.type === 'end') { model = e.model; tokensIn = e.tokensIn; tokensOut = e.tokensOut; cost = e.costUsd; degraded = e.degraded }
  }
  const outcome: TraceRecord['outcome'] = layer === 'policy' || layer === 'rate' ? 'denied' : layer ? 'blocked' : errored ? 'error' : degraded ? 'degraded' : 'ok'
  return {
    trace_id: traceId, agent, route_by: rec.meta.route_by, plan_by: rec.meta.plan_by, path: rec.meta.path, outcome,
    latency_ms: latencyMs, tokens_in: tokensIn, tokens_out: tokensOut, cost_usd: cost, model, fell_back: rec.meta.fell_back, degraded,
    cached: rec.spans.some((s) => s.attrs.cached === true), confidence, level, guard_layer: layer, question: question.slice(0, 500),
    conversation_id: rec.meta.conversation_id ?? null, agent_version: rec.meta.agent_version ?? null, prompt_version: rec.meta.prompt_version ?? '', filters: rec.meta.filters ?? '',
    constraints_ok: rec.meta.constraints_ok ?? null, first_answer_ms: rec.firstAnswerMs ?? null,
    tool_ms: rec.spans.filter((s) => s.name === 'tool').reduce((t, s) => t + s.duration_ms, 0), model_ms: rec.spans.filter((s) => s.name === 'model').reduce((t, s) => t + s.duration_ms, 0),
    failure: failure || (layer ? `blocked:${layer}` : ''), retries: rec.meta.retries, action_outcome: action, spans: rec.spans,
  }
}

// ---------- OpenTelemetry export (OTLP over HTTP/JSON) ----------
// FNV-1a over the WHOLE string, once per 8-hex-digit block, so different ids never share a prefix by accident. Stable: the same trace always gets the same ids.
const fnv = (text: string) => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return h }
const hex = (s: string, len: number) => { let out = ''; for (let k = 0; out.length < len; k++) out += fnv(`${s}#${k}`).toString(16).padStart(8, '0'); return out.slice(0, len) }
const attr = (key: string, v: unknown) => ({ key, value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) } })

/** The trace as an OTLP/JSON export request: one root span (the request) with a child span per step. Question text is NOT exported by default. */
export function toOtlp(t: TraceRecord, startUnixMs: number, includeQuestion = false) {
  const traceId = hex(t.trace_id, 32), root = hex(`${t.trace_id}:root`, 16)
  const ns = (ms: number) => String(Math.round(ms) * 1_000_000)
  const spans = [
    { traceId, spanId: root, name: 'ai.request', kind: 2, startTimeUnixNano: ns(startUnixMs), endTimeUnixNano: ns(startUnixMs + t.latency_ms),
      status: { code: t.outcome === 'error' ? 2 : 1 },
      attributes: [attr('ai.agent', t.agent), attr('ai.outcome', t.outcome), attr('ai.path', t.path), attr('ai.route_by', t.route_by), attr('ai.plan_by', t.plan_by), attr('ai.model', t.model), attr('ai.fell_back', t.fell_back), attr('ai.cached', t.cached),
        attr('ai.confidence', t.confidence ?? -1), attr('ai.confidence_level', t.level), attr('ai.guard_layer', t.guard_layer), attr('ai.tokens_in', t.tokens_in), attr('ai.tokens_out', t.tokens_out), attr('ai.cost_usd', t.cost_usd), ...(includeQuestion ? [attr('ai.question', t.question)] : [])] },
    ...t.spans.map((s) => ({ traceId, spanId: hex(`${t.trace_id}:${s.seq}`, 16), parentSpanId: root, name: `ai.${s.name}`, kind: 1,
      startTimeUnixNano: ns(startUnixMs + s.started_ms), endTimeUnixNano: ns(startUnixMs + s.started_ms + s.duration_ms), status: { code: s.status === 'error' ? 2 : 1 },
      attributes: Object.entries(s.attrs).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => attr(`ai.${k}`, v)) })),
  ]
  return { resourceSpans: [{ resource: { attributes: [attr('service.name', 'hsw-ai-assistant')] }, scopeSpans: [{ scope: { name: 'hsw.ai' }, spans }] }] }
}

/** Sends a trace to an OTLP collector if one is configured. Best effort: a collector problem never touches the answer. */
export async function exportOtlp(endpoint: string | undefined, t: TraceRecord, startUnixMs: number, headers: Record<string, string> = {}, f: typeof fetch = fetch): Promise<boolean> {
  if (!endpoint) return false
  try {
    const r = await f(`${endpoint.replace(/\/$/, '')}/v1/traces`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(toOtlp(t, startUnixMs)), signal: AbortSignal.timeout(2000) })
    return r.ok
  } catch { return false }
}
