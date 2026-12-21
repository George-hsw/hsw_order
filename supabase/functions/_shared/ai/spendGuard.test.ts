import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { approve, committed, load, remaining } from '../../../../ai/eval/ledger'
import { guardFetch, worstCase, type Prices } from '../../../../ai/tests/ui/spendGuard'

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')), 'l.json')
const prices: Prices = new Map([
  ['paid/chat', { prompt: 0.0000001, completion: 0.0000005 }],
  ['free/chat:free', { prompt: 0, completion: 0 }],
  ['tts/voice', { prompt: 0.00004, completion: 0 }],
  ['stt/whisper', { prompt: 0.0000111, completion: 0 }],
])
const chat = (model: string, max_tokens = 800) => ({ method: 'POST', body: JSON.stringify({ model, max_tokens, messages: [{ role: 'user', content: 'x'.repeat(400) }] }) })
const reply = (cost?: number, status = 200) => async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], ...(cost !== undefined ? { usage: { cost } } : {}) }), { status })
const quiet = { log: () => undefined }

describe('the local testing spending cap', () => {
  it('at $0 authorised, a paid request is refused without being sent; a free model still works', async () => {
    const f = tmp(); let sent = 0
    const g = guardFetch(async (...a) => { sent++; return reply(0)() }, prices, { file: f, ...quiet })
    const r = await g('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))
    expect(r.status).toBe(402); expect(sent).toBe(0)
    expect((await g('https://openrouter.ai/api/v1/chat/completions', chat('free/chat:free'))).status).toBe(200); expect(sent).toBe(1)
  })
  it('records the real cost OpenRouter reports, cumulatively', async () => {
    const f = tmp(); approve(5, 'test', f)
    const g = guardFetch(reply(0.0012), prices, { file: f, ...quiet })
    await g('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))
    await g('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))
    expect(committed(load(f))).toBeCloseTo(0.0024, 6)
  })
  it('stops before the authorised total: a request whose worst case does not fit is not sent', async () => {
    const f = tmp(); approve(0.001, 'tiny', f); let sent = 0
    const g = guardFetch(async () => { sent++; return reply(0.0002)() }, prices, { file: f, ...quiet })
    for (let i = 0; i < 10; i++) await g('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))
    expect(sent).toBeGreaterThan(0); expect(sent).toBeLessThan(10)
    expect(committed(load(f))).toBeLessThanOrEqual(0.001)
  })
  it('a model with no live price is never sent; a failed request is not charged; a lost reply keeps its worst case', async () => {
    const f = tmp(); approve(5, 'test', f)
    const g = guardFetch(reply(undefined, 503), prices, { file: f, ...quiet })
    expect((await g('https://openrouter.ai/api/v1/chat/completions', chat('unknown/model'))).status).toBe(402)
    await g('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))
    expect(committed(load(f))).toBe(0)
    const lost = guardFetch(async () => { throw new Error('network') }, prices, { file: f, ...quiet })
    await expect(lost('https://openrouter.ai/api/v1/chat/completions', chat('paid/chat'))).rejects.toThrow()
    expect(committed(load(f))).toBeGreaterThanOrEqual(worstCase('chat', JSON.parse(chat('paid/chat').body), prices)!)
  })
  it('counts speech by characters and transcription by OpenRouter\'s own figure; other addresses pass untouched', async () => {
    const f = tmp(); approve(5, 'test', f)
    const audio = async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } })
    await guardFetch(audio, prices, { file: f, ...quiet })('https://openrouter.ai/api/v1/audio/speech', { method: 'POST', body: JSON.stringify({ model: 'tts/voice', input: 'x'.repeat(250) }) })
    expect(committed(load(f))).toBeCloseTo(0.01, 9)
    await guardFetch(async () => new Response(JSON.stringify({ text: 'hi', usage: { seconds: 3, cost: 0.00003 } })), prices, { file: f, ...quiet })('https://openrouter.ai/api/v1/audio/transcriptions', { method: 'POST', body: JSON.stringify({ model: 'stt/whisper', input_audio: { data: 'A'.repeat(4000), format: 'webm' } }) })
    expect(committed(load(f))).toBeCloseTo(0.01003, 9)
    let other = 0
    await guardFetch(async () => { other++; return new Response('{}') }, prices, { file: f, ...quiet })('http://127.0.0.1:11434/v1/chat/completions', chat('qwen3:8b'))
    expect(other).toBe(1); expect(remaining(load(f))).toBeCloseTo(5 - 0.01003, 9)
  })
})
