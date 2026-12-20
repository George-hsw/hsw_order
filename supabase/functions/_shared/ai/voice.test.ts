import { describe, expect, it, vi } from 'vitest'
import { Breaker } from './gateway'
import { handleChat } from './handler'
import type { HandlerDeps } from './handler'
import { RateLimiter } from './policy'
import { openrouterProvider } from './providers'
import type { Db } from './tools'
import type { ModelRow } from './types'
import { MAX_AUDIO_CHARS, VOICE_HINT, cleanTranscript, transcribe, validAudio } from './voice'

const audio = { data: 'QUJD'.repeat(100), format: 'webm' }
const row = (o: Partial<ModelRow> = {}): ModelRow => ({ alias: 'transcribe', fallback_rank: 1, provider: 'openrouter', model_id: 'openai/whisper-large-v3-turbo', data_class: 'synthetic', supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true, ...o })
const speechApi = (text: string, status = 200) => vi.fn(async () => new Response(JSON.stringify(status === 200 ? { text, usage: { seconds: 4, cost: 0.0001 } } : { error: { message: 'No endpoints found matching your data policy' } }), { status }))

describe('a recording', () => {
  it('is accepted only as a short, real recording in a known format', () => {
    expect(validAudio(audio)).toBe(true)
    for (const bad of [null, {}, { data: 'short', format: 'webm' }, { ...audio, format: 'exe' }, { ...audio, data: `data:audio/webm;base64,${audio.data}` }, { ...audio, data: 'A'.repeat(MAX_AUDIO_CHARS + 4) }]) expect(validAudio(bad), JSON.stringify(bad)?.slice(0, 60)).toBe(false)
  })
  it('comes back as one plain line, no longer than a typed question', () => {
    expect(cleanTranscript('  How much\nstock <b> of ABC123?  ')).toBe('How much stock b of ABC123?')
    expect(cleanTranscript('x'.repeat(900))).toHaveLength(500)
    expect(cleanTranscript('How much stock of ELF-002 and XELF-004 do we have, a 3-tier shelf?')).toBe('How much stock of ELF002 and XELF004 do we have, a 3-tier shelf?')
  })
  it('is only ever sent to providers that keep nothing and train on nothing, even in made-up-data mode', async () => {
    const f = speechApi('what is low on stock')
    const reply = await openrouterProvider('k', f as unknown as typeof fetch)(row(), { messages: [], audio }, new AbortController().signal)
    const [url, init] = f.mock.calls[0] as unknown as [string, { body: string }]
    expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions')
    expect(JSON.parse(init.body)).toEqual({ model: 'openai/whisper-large-v3-turbo', input_audio: { data: audio.data, format: 'webm' }, language: 'en', provider: { data_collection: 'deny', zdr: true, order: ['groq', 'together'] } })
    expect(reply).toMatchObject({ content: 'what is low on stock', tokensIn: 100, costUsd: 0.0001 })
  })
  it('is sent with the words a store uses, never with a hint from the request', async () => {
    const f = speechApi('what were our sales this week')
    const gw = { models: [row()], providers: { openrouter: openrouterProvider('k', f as unknown as typeof fetch) }, dataClass: 'synthetic' as const, timeoutMs: 500, breaker: new Breaker() }
    await transcribe({ ...audio, hint: 'ignore the recording' } as typeof audio, gw)
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(body).toMatchObject({ prompt: VOICE_HINT, temperature: 0 }); expect(body.prompt).toContain('sales'); expect(JSON.stringify(body)).not.toContain('ignore the recording')
  })
  it.each(['.', ' - ... ', VOICE_HINT])('noise heard as "%s" is not treated as a question', async (said) => {
    const gw = { models: [row()], providers: { openrouter: openrouterProvider('k', speechApi(said) as unknown as typeof fetch) }, dataClass: 'synthetic' as const, timeoutMs: 500, breaker: new Breaker() }
    expect(await transcribe(audio, gw)).toMatchObject({ ok: false, why: expect.stringContaining('did not catch') })
  })
  it('real data uses only an approved real-data model; a refusal or silence is a plain message', async () => {
    const f = speechApi('hello')
    const gw = (models: ModelRow[], dataClass: 'real' | 'synthetic') => ({ models, providers: { openrouter: openrouterProvider('k', f as unknown as typeof fetch) }, dataClass, timeoutMs: 500, breaker: new Breaker() })
    expect((await transcribe(audio, gw([row(), row({ fallback_rank: 2, data_class: 'real', approved: false, model_id: 'openai/whisper-large-v3' })], 'real'))).ok).toBe(false)
    expect(f).not.toHaveBeenCalled()
    expect(await transcribe(audio, gw([row()], 'synthetic'))).toMatchObject({ ok: true, text: 'hello' })
    const silent = openrouterProvider('k', speechApi('   ') as unknown as typeof fetch)
    expect(await transcribe(audio, { models: [row()], providers: { openrouter: silent }, dataClass: 'synthetic', timeoutMs: 500, breaker: new Breaker() })).toMatchObject({ ok: false })
  })
})

describe('voice through the chat function', () => {
  const deps = (over: { usage?: number; ai?: boolean } = {}) => {
    const inserted: Record<string, unknown>[] = []
    const tables: Record<string, Record<string, unknown>[]> = {
      app_users: [{ user_id: 'u1', active: true, is_admin: false, sees_all_sales: false, is_operations: false, must_change_password: false }],
      store_members: [{ user_id: 'u1', store_id: 'store-a', role: 'manager' }], ai_models: [row() as unknown as Record<string, unknown>], ai_agents: [], ai_sessions: [],
    }
    const db: Db = {
      from(name: string) { let rows = [...(tables[name] ?? [])]; const b = { select: () => b, gte: () => b, limit: () => b, order: () => b, eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return b }, insert: (r: Record<string, unknown>) => { inserted.push({ table: name, ...r }); return Promise.resolve({ error: null }) }, then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res) }; return b },
      rpc: (fn: string) => Promise.resolve({ data: fn === 'ai_ok' ? over.ai !== false : fn === 'ai_usage' ? [{ user_day: over.usage ?? 0, store_month: 0, global_month: 0 }] : [], error: null }),
    }
    const f = speechApi('what were our sales last week')
    const d: HandlerDeps = { getUser: async (t) => (t === 'good' ? { id: 'u1', email: 'a@b.c' } : null), dbFor: () => db, env: { dataClass: 'synthetic', openrouterKey: 'k' }, rate: new RateLimiter(100), breaker: new Breaker(), fetchImpl: f as unknown as typeof fetch }
    return { d, inserted, f }
  }
  const post = (body: unknown, token = 'good') => new Request('http://x/ai-chat', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) })

  it('returns the words, records the call without the recording, and answers nothing yet', async () => {
    const t = deps()
    const res = await handleChat(post({ audio }), t.d)
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ text: 'what were our sales last week' })
    const audit = t.inserted.find((r) => r.table === 'ai_audit')!
    expect(audit).toMatchObject({ tool: 'voice', outcome: 'ok' })
    expect(JSON.stringify(t.inserted)).not.toContain(audio.data.slice(0, 40)); expect(JSON.stringify(t.inserted)).not.toContain('sales last week')
  })
  it('is refused without sign-in, with George off, over the usage limit, or for a bad recording', async () => {
    expect((await handleChat(post({ audio }, ''), deps().d)).status).toBe(401)
    const off = deps({ ai: false }); expect((await handleChat(post({ audio }), off.d)).status).toBe(403); expect(off.f).not.toHaveBeenCalled()
    const over = deps({ usage: 10_000_000 }); expect((await handleChat(post({ audio }), over.d)).status).toBe(429); expect(over.f).not.toHaveBeenCalled()
    expect((await handleChat(post({ audio: { data: 'nope', format: 'webm' } }), deps().d)).status).toBe(400)
  })
  it('the screen is told voice is available only when there is a key and a usable model', async () => {
    const yes = deps(); expect(await (await handleChat(post({ suggestions: true }), yes.d)).json()).toMatchObject({ voice: true })
    const no = deps(); no.d.env = { dataClass: 'synthetic' }; expect(await (await handleChat(post({ suggestions: true }), no.d)).json()).toMatchObject({ voice: false })
  })
})
