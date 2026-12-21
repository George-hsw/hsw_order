// Browser side of George: reads the server-sent events from the ai-chat function and fetches the suggestion chips.
// Nothing here decides what a person may see. The server builds the chips and answers from the person's own sign-in.
import type { DraftMeta } from './draft'
import type { Measured } from './measure'
export interface Chip { id: string; label: string; question: string; agent: string; prefill?: boolean }
export interface Source { n: number; label: string; as_of: string | null; rows: number; detail: string[] }
export interface Start { chips: Chip[]; photo: boolean; voice?: boolean; many?: boolean }

export type GeorgeEvent =
  | { type: 'start'; traceId: string; agent?: string }
  | { type: 'token'; text: string }
  | { type: 'tool_start'; tool: string }
  | { type: 'no_answer' }
  | { type: 'tool_end'; tool: string; result: { evidence?: import('./scope').EvidenceIn; row_count: number; as_of: string | null; rows?: unknown[]; draft?: DraftMeta; drafts?: DraftMeta[]; reminder?: { text: string; due_at: string; label: string; action?: { id: string; hash: string; version: number; expires_at: string } }; report?: { title: string; comparable: boolean; follow: { label: string; question: string }[] } } }
  | { type: 'guardrail_block'; layer: string; reason: string }
  | { type: 'breakpoint'; reason: string }
  | { type: 'sources'; items: Source[] }
  | { type: 'confidence'; value: number; level: 'high' | 'medium' | 'low'; reasons: string[] }
  | { type: 'end'; degraded: boolean; model: string }
  | { type: 'chat'; chatId: string }
  | { type: 'cancelled'; state: string } // the server stopped this request (cancelled or replaced): nothing of it was saved, shown or spoken after this
  | { type: 'speech'; index: number; of: number; line: string; piece: string; check: boolean; audio?: string } // the answer's voice, made with the answer (only when asked for with `speak`)
  | { type: 'error'; message: string; category?: 'input' | 'permission' | 'tool' | 'provider' | 'config' | 'timeout' | 'internal'; code?: string; retryable?: boolean }

/** Splits a text buffer into whole events plus whatever is left of a half-received one. */
export function parseSse(buffer: string): { events: GeorgeEvent[]; rest: string } {
  const parts = buffer.split('\n\n')
  const rest = parts.pop() ?? ''
  const events: GeorgeEvent[] = []
  for (const p of parts) {
    const line = p.split('\n').find((l) => l.startsWith('data: '))
    if (!line) continue
    try { events.push(JSON.parse(line.slice(6)) as GeorgeEvent) } catch { /* a damaged event is skipped, the next one still arrives */ }
  }
  return { events, rest }
}

const photoMessage = async (r: Response) => { try { return ((await r.json()) as { error?: string }).error ?? 'George could not answer. Please try again.' } catch { return 'George could not answer. Please try again.' } }

export interface GeorgeApi { url: string; token: () => Promise<string | null> }

const headers = async (api: GeorgeApi) => {
  const t = await api.token()
  return t ? { 'content-type': 'application/json', authorization: `Bearer ${t}` } : null
}

/** null means George is not switched on for this person (or they are signed out): the launcher stays hidden. photo: a vision model is available. */
export async function loadChips(api: GeorgeApi, f: typeof fetch = fetch, page?: string): Promise<Start | null> {
  const h = await headers(api)
  if (!h) return null
  try {
    const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ suggestions: true, ...(page ? { page } : {}) }) })
    if (!r.ok) return null
    const j = (await r.json()) as { suggestions?: Chip[]; photo?: boolean; voice?: boolean; many?: boolean }
    return { chips: Array.isArray(j.suggestions) ? j.suggestions : [], photo: j.photo === true, ...(j.voice === true ? { voice: true } : {}), ...(j.many === true ? { many: true } : {}) }
  } catch { return null }
}

/**
 * Tells the server to stop a request it may still be working on (its draft, its proposal, its voice). Fire and forget: the screen has already stopped waiting, and the server decides what is
 * still possible and says what really happened (a request that had already finished is not pretended to be cancelled). Never throws.
 */
export async function cancelRequest(api: GeorgeApi, requestId: string, f: typeof fetch = fetch): Promise<{ state: string; withdrawn: number; acted: number } | null> {
  try {
    const h = await headers(api)
    if (!h) return null
    const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ cancel_request: requestId }), keepalive: true })
    return r.ok ? ((await r.json()) as { state: string; withdrawn: number; acted: number }) : null
  } catch { return null }
}

/** Streams one answer. Throws only for a failed request; guardrail and error events arrive as events. */
export async function ask(api: GeorgeApi, message: string, onEvent: (e: GeorgeEvent) => void, signal?: AbortSignal, f: typeof fetch = fetch, image?: string, chatId?: string, page?: string, screen?: { storeId?: string; vendor?: string; changed?: boolean }, speak?: { voice: string; turn: number }): Promise<void> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  // Every request has its own id. When the screen stops waiting for it (a correction, a cancel, closing), the server is told to stop it too, so it cannot save a draft or speak an answer nobody wants.
  const requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : ''
  const onAbort = () => { if (requestId) void cancelRequest(api, requestId, f) }
  if (requestId && signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }) }
  try {
  // Only the chat's id travels: the server reads the earlier questions itself, from the person's own stored chat.
  const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ message, ...(requestId ? { request_id: requestId } : {}), ...(image ? { image } : {}), ...(chatId ? { chat_id: chatId } : {}), ...(page ? { page } : {}), ...(screen?.storeId ? { store_id: screen.storeId, ...(screen.changed ? { screen_changed: true } : {}) } : {}), ...(screen?.vendor ? { vendor_no: screen.vendor } : {}), ...(speak ? { speak } : {}) }), signal })
  if (!r.ok || !r.body) throw new Error(r.status === 429 ? 'Too many questions. Wait a moment.' : r.status === 503 ? await photoMessage(r) : r.status === 403 ? 'George is not switched on for you.' : 'George could not answer. Please try again.')
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const { events, rest } = parseSse(buf); buf = rest
    events.forEach(onEvent)
  }
  // The connection closed: an event that was whole but not followed by its blank line (or half a character still held by the decoder) is still an event.
  buf += dec.decode()
  if (buf.trim()) parseSse(`${buf}\n\n`).events.forEach(onEvent)
  } finally { signal?.removeEventListener('abort', onAbort) }
}

/** Saves a thumbs rating as the signed-in person (Row Level Security ties the row to them). Returns false when it could not be saved. */
export async function sendFeedback(
  sb: { from(t: string): { insert(r: Record<string, unknown>): PromiseLike<{ error: unknown }> } } | null,
  trace: string, rating: 1 | -1, review?: { question: string; answer: string },
): Promise<boolean> {
  if (!sb) return false
  try {
    const { error } = await sb.from('ai_feedback').insert({ trace_id: trace, rating, ...(review ? { question: review.question.slice(0, 500), answer: review.answer.slice(0, 2000) } : {}) })
    return !error
  } catch { return false }
}

/** Sends one camera photo to be measured. The photo is shrunk on the device first and is not kept by the server. Throws with a plain message. */
export async function transcribeAudio(api: GeorgeApi, audio: { data: string; format: string }, f: typeof fetch = fetch): Promise<string> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  let r: Response
  try { r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ audio }) }) } catch { throw new Error('Voice needs a connection. Check it, or type your question.') }
  if (r.status === 429) throw new Error('Too many requests. Wait a moment.')
  if (r.status === 403) throw new Error('George is not switched on for you.')
  if (!r.ok) throw new Error(await photoMessage(r))
  const j = (await r.json().catch(() => null)) as { text?: unknown } | null
  if (typeof j?.text !== 'string' || !j.text) throw new Error('I did not catch that. Try again, or type your question.')
  return j.text
}

/** An answer as a recording (mp3, base64). Throws when no natural voice can be had; the caller then uses the device's own voice. */
export async function fetchSpeech(api: GeorgeApi, speech: { text: string; voice: string }, f: typeof fetch = fetch): Promise<string> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ speech }) })
  const j = (r.ok ? await r.json().catch(() => null) : null) as { audio?: unknown } | null
  if (typeof j?.audio !== 'string' || !j.audio) throw new Error('The voice is not available right now.')
  return j.audio
}

export async function measurePhoto(api: GeorgeApi, image: string, f: typeof fetch = fetch): Promise<Measured> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  let r: Response
  try { r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ measure: true, image }) }) } catch { throw new Error('Measuring needs a connection. Check it and try again.') }
  if (r.status === 429) throw new Error('Too many requests. Wait a moment.')
  if (r.status === 403) throw new Error('George is not switched on for you.')
  if (!r.ok) throw new Error(await photoMessage(r))
  const j = (await r.json().catch(() => null)) as { measure?: Measured } | null
  if (!j?.measure) throw new Error('That could not be measured. Try again, or use a tape measure.')
  return j.measure
}
