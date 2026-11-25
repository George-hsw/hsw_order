import { describe, expect, it } from 'vitest'
import { openrouterProvider } from './providers'
import { chainFor, callModel } from './gateway'
import type { ModelRow, Provider } from './types'

const row = (o: Partial<ModelRow> & { alias: ModelRow['alias']; fallback_rank: number; model_id: string }): ModelRow => ({ provider: 'openrouter', data_class: 'synthetic', supports_tools: false, status: 'active', approved: true, ...o } as unknown as ModelRow)

describe('the OpenRouter adapter', () => {
  const capture = async (m: ModelRow) => {
    let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null = null
    const f = (async (url: string, init: { headers: Record<string, string>; body: string }) => { seen = { url, headers: init.headers, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }), { status: 200 }) }) as unknown as typeof fetch
    const reply = await openrouterProvider('sk-or-test', f)(m, { messages: [{ role: 'user', content: 'hi' }] }, new AbortController().signal)
    return { seen: seen!, reply }
  }
  it('calls OpenRouter with the key, the model named in the row, and reads the reply and token counts', async () => {
    const { seen, reply } = await capture(row({ alias: 'chat-primary', fallback_rank: 2, model_id: 'google/gemini-2.5-flash-lite', data_class: 'real' }))
    expect(seen.url).toBe('https://openrouter.ai/api/v1/chat/completions'); expect(seen.headers.authorization).toBe('Bearer sk-or-test'); expect(seen.body.model).toBe('google/gemini-2.5-flash-lite')
    expect(reply).toMatchObject({ content: 'ok', tokensIn: 3, tokensOut: 1 })
  })
  it('a row for real data is only sent to providers that do not store, train on or retain prompts', async () => {
    expect((await capture(row({ alias: 'chat-primary', fallback_rank: 2, model_id: 'google/gemini-2.5-flash-lite', data_class: 'real' }))).seen.body.provider).toEqual({ data_collection: 'deny', zdr: true })
  })
  it('a synthetic-only row (a free model) makes no such promise and does not ask for one', async () => {
    expect((await capture(row({ alias: 'chat-primary', fallback_rank: 1, model_id: 'nvidia/nemotron-3-ultra-550b-a55b:free' }))).seen.body).not.toHaveProperty('provider')
  })
  it('hidden thinking is switched off everywhere except the thinking tier', async () => {
    expect((await capture(row({ alias: 'router-small', fallback_rank: 1, model_id: 'x/y' }))).seen.body.reasoning).toEqual({ enabled: false })
    expect((await capture(row({ alias: 'think', fallback_rank: 1, model_id: 'deepseek/deepseek-v4.1-flash' }))).seen.body).not.toHaveProperty('reasoning')
  })
})

describe('the registry as a chain', () => {
  const models = [
    row({ alias: 'chat-primary', fallback_rank: 1, model_id: 'nvidia/nemotron-3-ultra-550b-a55b:free' }),
    row({ alias: 'chat-primary', fallback_rank: 2, model_id: 'google/gemini-2.5-flash-lite', data_class: 'real' }),
    row({ alias: 'chat-primary', fallback_rank: 3, provider: 'nvidia', model_id: 'nvidia/nemotron-3.5-lightning-30b-a3b' } as never),
  ]
  it('synthetic data tries the free model first and the paid one next', () => { expect(chainFor('chat-primary', models, 'synthetic').map((m) => m.model_id)).toEqual(['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemini-2.5-flash-lite', 'nvidia/nemotron-3.5-lightning-30b-a3b']) })
  it('real data never reaches a free or synthetic-only model: only the paid, privacy-restricted row is in the chain', () => {
    expect(chainFor('chat-primary', models, 'real').map((m) => m.model_id)).toEqual(['google/gemini-2.5-flash-lite'])
  })
  it('a row whose provider has no key is skipped and the next one answers', async () => {
    const calls: string[] = []
    const providers: Record<string, Provider> = { nvidia: async (m) => { calls.push(m.model_id); return { content: 'from nvidia', toolCalls: [], tokensIn: 1, tokensOut: 1 } } }
    const r = await callModel('chat-primary', { messages: [] }, { models, providers, dataClass: 'synthetic', timeoutMs: 1000 })
    expect(r.reply?.content).toBe('from nvidia'); expect(calls).toEqual(['nvidia/nemotron-3.5-lightning-30b-a3b'])
    expect(r.fellBack).toBe(false) // the OpenRouter rows had no key, so they were never a route: this is the primary, not a backup
  })
  it('with real data and no OpenRouter key there is no model at all, so the answer falls back to figures only rather than going to a free model', async () => {
    const r = await callModel('chat-primary', { messages: [] }, { models, providers: { nvidia: async () => ({ content: 'x', toolCalls: [], tokensIn: 0, tokensOut: 0 }) }, dataClass: 'real', timeoutMs: 1000 })
    expect(r.reply).toBeNull(); expect(r.degraded).toBe(true)
  })
})
