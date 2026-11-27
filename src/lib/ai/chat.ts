// Browser side of George: reads the server-sent events from the ai-chat function and fetches the suggestion chips.
// Nothing here decides what a person may see. The server builds the chips and answers from the person's own sign-in.
import type { DraftMeta } from './draft'
import type { Measured } from './measure'
export interface Chip { id: string; label: string; question: string; agent: string; prefill?: boolean }
export interface Source { n: number; label: string; as_of: string | null; rows: number; detail: string[] }
export interface Store { id: string; name: string }
export interface Start { chips: Chip[]; photo: boolean; voice?: boolean; stores?: Store[]; storeId?: string }

export type GeorgeEvent =
  | { type: 'start'; traceId: string; agent?: string }
  | { type: 'token'; text: string }
  | { type: 'tool_start'; tool: string }
  | { type: 'tool_end'; tool: string; result: { row_count: number; as_of: string | null; rows?: unknown[]; draft?: DraftMeta; reminder?: { text: string; due_at: string; label: string }; label_type?: { store_id: string; name: string; base: 'shelf' | 'hook' | 'clearance' | 'strip'; w: number; h: number; cols: number; rows: number } } }
  | { type: 'guardrail_block'; layer: string; reason: string }
  | { type: 'breakpoint'; reason: string }
  | { type: 'sources'; items: Source[] }
  | { type: 'confidence'; value: number; level: 'high' | 'medium' | 'low'; reasons: string[] }
  | { type: 'end'; degraded: boolean; model: string }
  | { type: 'chat'; chatId: string }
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
export async function loadChips(api: GeorgeApi, f: typeof fetch = fetch, page?: string, storeId?: string): Promise<Start | null> {
  const h = await headers(api)
  if (!h) return null
  try {
    const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ suggestions: true, ...(page ? { page } : {}), ...(storeId ? { store_id: storeId } : {}) }) })
    if (!r.ok) return null
    const j = (await r.json()) as { suggestions?: Chip[]; photo?: boolean; voice?: boolean; stores?: Store[]; store_id?: string }
    return { chips: Array.isArray(j.suggestions) ? j.suggestions : [], photo: j.photo === true, ...(j.voice === true ? { voice: true } : {}), ...(Array.isArray(j.stores) && j.stores.length > 1 ? { stores: j.stores, storeId: j.store_id } : {}) }
  } catch { return null }
}

/** Streams one answer. Throws only for a failed request; guardrail and error events arrive as events. */
export async function ask(api: GeorgeApi, message: string, onEvent: (e: GeorgeEvent) => void, signal?: AbortSignal, f: typeof fetch = fetch, image?: string, chatId?: string, page?: string, storeId?: string): Promise<void> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  // Only the chat's id travels: the server reads the earlier questions itself, from the person's own stored chat.
  const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ message, ...(image ? { image } : {}), ...(chatId ? { chat_id: chatId } : {}), ...(page ? { page } : {}), ...(storeId ? { store_id: storeId } : {}) }), signal })
  if (!r.ok || !r.body) throw new Error(r.status === 429 ? 'Too many questions. Wait a moment.' : r.status === 503 ? await photoMessage(r) : r.status === 403 ? 'George is not switched on for you.' : 'George could not answer. Please try again.')
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const { events, rest } = parseSse(buf); buf = rest
    events.forEach(onEvent)
  }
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
export async function transcribeAudio(api: GeorgeApi, audio: { data: string; format: string }, storeId?: string, f: typeof fetch = fetch): Promise<string> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  let r: Response
  try { r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ audio, ...(storeId ? { store_id: storeId } : {}) }) }) } catch { throw new Error('Voice needs a connection. Check it, or type your question.') }
  if (r.status === 429) throw new Error('Too many requests. Wait a moment.')
  if (r.status === 403) throw new Error('George is not switched on for you.')
  if (!r.ok) throw new Error(await photoMessage(r))
  const j = (await r.json().catch(() => null)) as { text?: unknown } | null
  if (typeof j?.text !== 'string' || !j.text) throw new Error('I did not catch that. Try again, or type your question.')
  return j.text
}

/** An answer as a recording (mp3, base64). Throws when no natural voice can be had; the caller then uses the device's own voice. */
export async function fetchSpeech(api: GeorgeApi, speech: { text: string; voice: string }, storeId?: string, f: typeof fetch = fetch): Promise<string> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  const r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ speech, ...(storeId ? { store_id: storeId } : {}) }) })
  const j = (r.ok ? await r.json().catch(() => null) : null) as { audio?: unknown } | null
  if (typeof j?.audio !== 'string' || !j.audio) throw new Error('The voice is not available right now.')
  return j.audio
}

export async function measurePhoto(api: GeorgeApi, image: string, storeId?: string, f: typeof fetch = fetch): Promise<Measured> {
  const h = await headers(api)
  if (!h) throw new Error('Please sign in again.')
  let r: Response
  try { r = await f(api.url, { method: 'POST', headers: h, body: JSON.stringify({ measure: true, image, ...(storeId ? { store_id: storeId } : {}) }) }) } catch { throw new Error('Measuring needs a connection. Check it and try again.') }
  if (r.status === 429) throw new Error('Too many requests. Wait a moment.')
  if (r.status === 403) throw new Error('George is not switched on for you.')
  if (!r.ok) throw new Error(await photoMessage(r))
  const j = (await r.json().catch(() => null)) as { measure?: Measured } | null
  if (!j?.measure) throw new Error('That could not be measured. Try again, or use a tape measure.')
  return j.measure
}
