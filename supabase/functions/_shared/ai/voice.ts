// A spoken question turned into text. The recording goes once to the speech-to-text model (`transcribe` alias), is never stored, and comes back as words the person
// sees in the message box and can correct before sending. From there it is an ordinary typed question, held to every check a typed one is.
import { callModel } from './gateway.ts'
import { redact } from './guards.ts'
import type { GatewayOpts } from './gateway.ts'
import type { ModelRow } from './types.ts'

export const AUDIO_FORMATS = ['webm', 'ogg', 'mp3', 'wav', 'm4a', 'aac'] as const
/** About a minute and a half of compressed speech: a question, not a meeting. */
export const MAX_AUDIO_CHARS = 1_400_000
/** What a second of speech counts as against the daily and monthly limits, when the provider reports no token figure. */
export const TOKENS_PER_SECOND = 25

export interface Audio { data: string; format: string }

/** Given to the speech model with every recording, so store words are heard as store words ("sales", not "skills"). No store, person or product is named. */
export const VOICE_HINT = 'Howards Storage World staff asking George about their store. Words used: sales, stock, orders, purchase order, vendor, supplier, item code, SKU, quote, invoice, customer order, deposit, reminder, shelf label, stocktake, transactions, gross profit, this week, last week, this month, last month, most sold, least sold, best seller.'

export const validAudio = (a: unknown): a is Audio => {
  const x = a as Audio | null
  return !!x && typeof x === 'object' && typeof x.data === 'string' && x.data.length >= 100 && x.data.length <= MAX_AUDIO_CHARS
    && /^[A-Za-z0-9+/]+={0,2}$/.test(x.data) && (AUDIO_FORMATS as readonly string[]).includes(x.format)
}

/** Plain words only: one line, no control characters, no longer than a typed question may be. */
export const cleanTranscript = (t: string): string => t.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500)

export type Heard = { ok: true; text: string; tokensIn: number; costUsd: number; model: string; row: ModelRow | null } | { ok: false; why: string; errors?: string }

export async function transcribe(audio: Audio, gw: GatewayOpts): Promise<Heard> {
  const res = await callModel('transcribe', { messages: [], audio: { data: audio.data, format: audio.format, hint: VOICE_HINT } }, gw) // only the recording is taken from the request
  if (!res.reply) return { ok: false, why: 'Voice is not available right now. Type your question instead.', errors: res.errors.join('; ').slice(0, 300) }
  const text = cleanTranscript(res.reply.content)
  // Noise can come back as punctuation alone, or as the hint read back: neither is something the person said.
  if (!/[\p{L}\p{N}]/u.test(text) || text.startsWith(VOICE_HINT.slice(0, 40))) return { ok: false, why: 'I did not catch that. Try again, a little closer to the microphone.' }
  return { ok: true, text, tokensIn: res.reply.tokensIn, costUsd: res.reply.costUsd ?? 0, model: res.model ? `${res.model.provider}:${res.model.model_id}` : '', row: res.model }
}

// ---------- Speaking the answer ----------
/** The voices on offer. The screen sends only the name; which model and voice it means is decided here. */
export const SPEECH_VOICES: Record<string, { model: string; voice: string }> = {
  george: { model: 'elevenlabs/eleven-flash-v2.5', voice: 'george' },
  sarah: { model: 'elevenlabs/eleven-flash-v2.5', voice: 'sarah' },
  harper: { model: 'microsoft/mai-voice-2.1-flash', voice: 'en-US-Harper:MAI-Voice-2.1-Flash' },
  apollo: { model: 'deepgram/aura-2', voice: 'aura-2-apollo-en' },
}
export const MAX_SPEECH_CHARS = 600

export const validSpeech = (s: unknown): s is { text: string; voice: string } => {
  const x = s as { text?: unknown; voice?: unknown } | null
  return !!x && typeof x === 'object' && typeof x.text === 'string' && !!x.text.trim() && x.text.length <= MAX_SPEECH_CHARS
    && typeof x.voice === 'string' && Object.hasOwn(SPEECH_VOICES, x.voice)
}

export type Said = { ok: true; audio: string; tokensIn: number; costUsd: number; model: string } | { ok: false; why: string }

export async function synthesize(speech: { text: string; voice: string }, gw: GatewayOpts): Promise<Said> {
  const v = SPEECH_VOICES[speech.voice]
  // Only the chosen voice's model: another model would not know the voice's name.
  const res = await callModel('speak', { messages: [], speech: { text: redact(speech.text), voice: v.voice } }, { ...gw, models: gw.models.filter((m) => m.alias !== 'speak' || m.model_id === v.model) })
  if (!res.reply) return { ok: false, why: res.errors.join('; ').slice(0, 300) || 'no voice model is switched on' }
  return { ok: true, audio: res.reply.content, tokensIn: res.reply.tokensIn, costUsd: res.reply.costUsd ?? 0, model: res.model ? `${res.model.provider}:${res.model.model_id}` : '' }
}
