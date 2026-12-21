import { describe, expect, it } from 'vitest'
import { MAX_SPEECH_CHARS, SPEECH_VOICES, aussie, pieces, speakable, synthesize, validSpeak, validSpeech } from './voice'
import { openrouterProvider } from './providers'
import type { GatewayOpts } from './gateway'
import type { ModelRow } from './types'

const row = (model_id: string, fallback_rank: number, data_class: ModelRow['data_class'] = 'synthetic'): ModelRow =>
  ({ alias: 'speak', fallback_rank, provider: 'openrouter', model_id, data_class, supports_tools: false, cost_in_per_m: 40, cost_out_per_m: 0, status: 'active', approved: true })
const rows = [row('elevenlabs/eleven-flash-v2.5', 1), row('microsoft/mai-voice-2.1-flash', 2), row('deepgram/aura-2', 3)]

function gateway(dataClass: GatewayOpts['dataClass'] = 'synthetic') {
  const sent: { url: string; body: Record<string, unknown> }[] = []
  const fetchImpl = (async (url: string, init: { body: string }) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }) }) as unknown as typeof fetch
  return { sent, gw: { models: rows, providers: { openrouter: openrouterProvider('k', fetchImpl) }, dataClass, timeoutMs: 500 } satisfies GatewayOpts }
}

describe('speaking an answer', () => {
  it('takes only a known voice and a short piece of text', () => {
    expect(validSpeech({ text: 'Hello', voice: 'george' })).toBe(true)
    for (const bad of [{ text: '', voice: 'george' }, { text: 'x'.repeat(MAX_SPEECH_CHARS + 1), voice: 'george' }, { text: 'Hello', voice: 'nobody' }, { text: 'Hello', voice: '__proto__' }, null, 'Hello']) expect(validSpeech(bad)).toBe(false)
  })
  it.each(Object.keys(SPEECH_VOICES))('%s goes to its own model, always with zero retention, and keeps the figures', async (voice) => {
    const { sent, gw } = gateway()
    const said = await synthesize({ text: 'In week 21 you sold $32,084.66.', voice }, gw)
    expect(said).toMatchObject({ ok: true, audio: 'AQID' })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://openrouter.ai/api/v1/audio/speech')
    expect(sent[0].body).toEqual({ model: SPEECH_VOICES[voice].model, voice: SPEECH_VOICES[voice].voice, input: 'In week 21 you sold $32,084.66.', response_format: 'mp3', provider: { data_collection: 'deny', zdr: true } })
  })
  it('sends nothing on a real-data setup, where no voice row is approved for it', async () => {
    const { sent, gw } = gateway('real')
    expect((await synthesize({ text: 'Hello', voice: 'george' }, gw)).ok).toBe(false); expect(sent).toEqual([])
  })
})

describe('talk mode: the line that is said', () => {
  it('adds an opener to a real answer and never changes the answer itself', () => {
    expect(aussie('In week 21 you sold $32,084.66.', true, 0)).toBe('Righto. In week 21 you sold $32,084.66.')
    expect(aussie('In week 21 you sold $32,084.66.', true, 5)).toBe('No worries. In week 21 you sold $32,084.66.')
  })
  it('says a refusal, a failure or bad news exactly as written', () => {
    expect(aussie('I can only help with store questions.', false, 0)).toBe('I can only help with store questions.')
    expect(aussie('You have no open reminders.', true, 0)).toBe('You have no open reminders.')
    expect(aussie('You are welcome.', true, 0)).toBe('No worries, mate.')
  })
  it('speaks a long answer in two pieces, the first short, without splitting a figure', () => {
    expect(pieces('In week 21 you sold $32,084.66.')).toEqual(['In week 21 you sold $32,084.66.'])
    const long = `In week 21 you sold $32,084.66 across the whole store. ${'The same week last year was higher than that. '.repeat(3)}`.trim()
    const two = pieces(long)
    expect(two).toHaveLength(2)
    expect(two[0]).toBe('In week 21 you sold $32,084.66 across the whole store.')
    expect(two.join(' ')).toBe(long)
    expect(pieces('  ')).toEqual([])
  })
  it('does not read markers or markup', () => { expect(speakable('Sales were up [1]. **Good** news.')).toBe('Sales were up . Good news.') })
  it('takes only a known voice and a sensible turn number', () => {
    expect(validSpeak({ voice: 'george', turn: 0 })).toBe(true)
    for (const bad of [{ voice: 'nobody', turn: 0 }, { voice: '__proto__', turn: 0 }, { voice: 'george' }, { voice: 'george', turn: -1 }, { voice: 'george', turn: 1.5 }, { voice: 'george', turn: '1' }, null, true]) expect(validSpeak(bad)).toBe(false)
  })
})
