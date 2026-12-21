import { describe, expect, it } from 'vitest'
import { ask, loadChips, measurePhoto, parseSse } from './chat'
import type { GeorgeEvent } from './chat'

const sse = (...e: object[]) => e.map((x) => `event: x\ndata: ${JSON.stringify(x)}\n\n`).join('')
const api = { url: 'http://x/ai-chat', token: async () => 'tok' }

describe('parseSse', () => {
  it('returns whole events and keeps a half-received one for the next read', () => {
    const a = parseSse(sse({ type: 'token', text: 'Hi' }) + 'event: x\ndata: {"type":"tok')
    expect(a.events).toEqual([{ type: 'token', text: 'Hi' }]); expect(a.rest).toContain('"type":"tok')
  })
  it('skips a damaged event', () => {
    expect(parseSse('data: {nope\n\n' + sse({ type: 'token', text: 'ok' })).events).toEqual([{ type: 'token', text: 'ok' }])
  })
})

describe('loadChips', () => {
  it('is null when signed out, switched off or unreachable, so the launcher stays hidden', async () => {
    expect(await loadChips({ ...api, token: async () => null })).toBeNull()
    expect(await loadChips(api, (async () => new Response('{}', { status: 403 })) as typeof fetch)).toBeNull()
    expect(await loadChips(api, (async () => { throw new Error('down') }) as typeof fetch)).toBeNull()
  })
  it('sends the person\'s own token and returns the server\'s chips', async () => {
    let seen: RequestInit | undefined
    const f = (async (_u: unknown, i: RequestInit) => { seen = i; return new Response(JSON.stringify({ suggestions: [{ id: 'a', label: 'A', question: 'q', agent: 'sales' }] })) }) as typeof fetch
    expect((await loadChips(api, f))).toEqual({ chips: [{ id: 'a', label: 'A', question: 'q', agent: 'sales' }], photo: false })
    expect((seen!.headers as Record<string, string>).authorization).toBe('Bearer tok')
  })
})

describe('ask', () => {
  it('streams events even when a chunk splits an event in two', async () => {
    const text = sse({ type: 'token', text: 'Sales' }, { type: 'end', degraded: false, model: 'm' })
    const cut = 20
    const body = new ReadableStream({ start(c) { const e = new TextEncoder(); c.enqueue(e.encode(text.slice(0, cut))); c.enqueue(e.encode(text.slice(cut))); c.close() } })
    const got: GeorgeEvent[] = []
    await ask(api, 'hi', (e) => got.push(e), undefined, (async () => new Response(body, { status: 200 })) as typeof fetch)
    expect(got.map((e) => e.type)).toEqual(['token', 'end'])
  })
  it('gives plain messages for a refusal or a failure', async () => {
    await expect(ask(api, 'hi', () => {}, undefined, (async () => new Response('', { status: 403 })) as typeof fetch)).rejects.toThrow('not switched on')
    await expect(ask(api, 'hi', () => {}, undefined, (async () => new Response('', { status: 500 })) as typeof fetch)).rejects.toThrow('try again')
  })
})

import { sendFeedback } from './chat'
describe('sendFeedback', () => {
  const sb = (error: unknown = null, calls: Record<string, unknown>[] = []) => ({ from: (t: string) => ({ insert: async (r: Record<string, unknown>) => { calls.push({ t, ...r }); return { error } } }) })
  it('a thumbs-up sends only the rating; a thumbs-down also sends the question and answer, trimmed', async () => {
    const calls: Record<string, unknown>[] = []
    expect(await sendFeedback(sb(null, calls), 'tr', 1)).toBe(true)
    expect(calls[0]).toEqual({ t: 'ai_feedback', trace_id: 'tr', rating: 1 })
    await sendFeedback(sb(null, calls), 'tr2', -1, { question: 'q'.repeat(900), answer: 'a'.repeat(3000) })
    expect((calls[1].question as string).length).toBe(500); expect((calls[1].answer as string).length).toBe(2000)
  })
  it('reports failure instead of pretending it saved', async () => {
    expect(await sendFeedback(sb({ message: 'no' }), 'tr', 1)).toBe(false)
    expect(await sendFeedback(null, 'tr', 1)).toBe(false)
    expect(await sendFeedback({ from: () => { throw new Error('x') } }, 'tr', 1)).toBe(false)
  })
})

describe('ask with a photo', () => {
  it('sends the photo only when there is one, and shows the server\'s plain reason when photo search is off', async () => {
    const bodies: string[] = []
    const ok = (async (_u: unknown, i: RequestInit) => { bodies.push(String(i.body)); return new Response(new ReadableStream({ start(c) { c.close() } }), { status: 200 }) }) as typeof fetch
    await ask(api, 'what is this', () => {}, undefined, ok, 'data:image/jpeg;base64,AAAA')
    await ask(api, 'no photo', () => {}, undefined, ok)
    expect(JSON.parse(bodies[0])).toEqual({ message: 'what is this', request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), image: 'data:image/jpeg;base64,AAAA' })
    expect(JSON.parse(bodies[1])).toEqual({ message: 'no photo', request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    const off = (async () => new Response(JSON.stringify({ error: 'Photo search is not available right now.' }), { status: 503 })) as typeof fetch
    await expect(ask(api, 'x', () => {}, undefined, off, 'data:image/jpeg;base64,AAAA')).rejects.toThrow('Photo search is not available')
  })
})

describe('stopping a request tells the server', () => {
  it('sends the cancel for the same request id when the screen stops waiting, and not when the answer completed', async () => {
    const calls: Record<string, unknown>[] = []
    const f = (async (_u: unknown, i: RequestInit) => { calls.push(JSON.parse(String(i.body))); return new Response(JSON.stringify({ state: 'cancelled', withdrawn: 0, acted: 0 }), { status: 200 }) }) as typeof fetch
    const ac = new AbortController()
    const slow = (async (u: unknown, i: RequestInit) => { if (!String(i.body).includes('cancel_request')) { calls.push(JSON.parse(String(i.body))); ac.abort(); return new Response(new ReadableStream({ start(c) { c.close() } }), { status: 200 }) } return f(u as string, i) }) as typeof fetch
    await ask(api, 'prepare an order', () => {}, ac.signal, slow)
    await new Promise((r) => setTimeout(r, 10))
    const asked = calls.find((c) => c.message) as { request_id: string }
    expect(calls.find((c) => c.cancel_request)).toEqual({ cancel_request: asked.request_id })
    const done: Record<string, unknown>[] = []
    const fine = (async (_u: unknown, i: RequestInit) => { done.push(JSON.parse(String(i.body))); return new Response(new ReadableStream({ start(c) { c.close() } }), { status: 200 }) }) as typeof fetch
    const ac2 = new AbortController()
    await ask(api, 'finished', () => {}, ac2.signal, fine)
    ac2.abort(); await new Promise((r) => setTimeout(r, 10))
    expect(done.some((c) => c.cancel_request)).toBe(false)
  })
})

describe('a person who sees many stores', () => {
  it('is told so with the suggestions, and no store is ever sent: the server reads it from their words', async () => {
    const bodies: Record<string, unknown>[] = []
    const f = (async (_u: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ many: true, suggestions: [], photo: false }), { status: 200 }) }) as unknown as typeof fetch
    expect(await loadChips(api, f, 'sales')).toEqual({ chips: [], photo: false, many: true })
    expect(bodies[0]).not.toHaveProperty('store_id')
  })
})

describe('measurePhoto', () => {
  const ok = { measure: { subject: 'shelf', width_mm: 910, height_mm: 1800, depth_mm: null, confidence: 'medium', uncertainty_pct: 15, reference: 'a door', warnings: [] } }
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  it('sends the photo and returns the checked measurement', async () => {
    const bodies: Record<string, unknown>[] = []
    const f = (async (_u: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify(ok), { status: 200 }) }) as unknown as typeof fetch
    expect(await measurePhoto(api, 'data:image/jpeg;base64,AAAA', f)).toEqual(ok.measure)
    expect(bodies[0]).toEqual({ measure: true, image: 'data:image/jpeg;base64,AAAA' })
  })
  it.each([[429, /Too many/], [403, /not switched on/], [503, /Use a tape measure/]])('a %i reply becomes a plain message', async (status, msg) => {
    await expect(measurePhoto(api, 'x', reply(status, { error: 'Measuring is not available right now. Use a tape measure.' }))).rejects.toThrow(msg)
  })
  it('a dropped connection and a reply with no measurement both give a plain message', async () => {
    await expect(measurePhoto(api, 'x', (async () => { throw new Error('boom') }) as unknown as typeof fetch)).rejects.toThrow(/needs a connection/)
    await expect(measurePhoto(api, 'x', reply(200, {}))).rejects.toThrow(/could not be measured/)
  })
  it('signed out means asking to sign in again, without any request', async () => {
    let called = 0
    await expect(measurePhoto({ ...api, token: async () => null }, 'x', (async () => { called++; return new Response('{}') }) as unknown as typeof fetch)).rejects.toThrow(/sign in/)
    expect(called).toBe(0)
  })
})

describe('the answer\'s voice on the same stream', () => {
  it('asks for it only when told to, and delivers the speech events after the end, in the order they came', async () => {
    let sent: Record<string, unknown> = {}
    const text = sse({ type: 'end', degraded: false, model: 'm' }, { type: 'speech', index: 0, of: 2, line: 'L', piece: 'A.', check: false, audio: 'x' }, { type: 'speech', index: 1, of: 2, line: 'L', piece: 'B.', check: false })
    const f = (async (_u: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(text, { status: 200 }) }) as unknown as typeof fetch
    const got: GeorgeEvent[] = []
    await ask(api, 'hi', (e) => got.push(e), undefined, f, undefined, undefined, undefined, undefined, { voice: 'george', turn: 3 })
    expect(sent.speak).toEqual({ voice: 'george', turn: 3 })
    expect(got.map((e) => e.type)).toEqual(['end', 'speech', 'speech'])
    expect((got[2] as { audio?: string }).audio).toBeUndefined() // a clip that could not be made arrives without audio: the device voice takes its place
    await ask(api, 'hi', () => {}, undefined, f)
    expect('speak' in sent).toBe(false)
  })
})
