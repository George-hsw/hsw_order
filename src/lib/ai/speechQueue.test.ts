import { describe, expect, it } from 'vitest'
import { SpeechQueue } from './speechQueue'
import type { Outcome, Player, SpeechPiece } from './speechQueue'
import { parseSse } from './chat'
import { ask } from './chat'

const piece = (index: number, of: number, text: string, audio = `A${index}`): SpeechPiece => ({ type: 'speech', index, of, line: 'line', piece: text, check: false, ...(audio ? { audio } : {}) })

/** A player that records what it was asked to play and lets the test decide when each clip finishes or fails. */
function rig() {
  const log: string[] = []
  const pending: { kind: 'clip' | 'voice'; what: string; done: () => void; failed?: () => void; stopped: boolean }[] = []
  const player: Player = {
    play: (audio, done, failed) => { const p = { kind: 'clip' as const, what: audio, done, failed, stopped: false }; pending.push(p); log.push(`play ${audio}`); return () => { p.stopped = true; log.push(`stop ${audio}`) } },
    say: (words, done) => { const p = { kind: 'voice' as const, what: words, done, stopped: false }; pending.push(p); log.push(`say ${words}`); return () => { p.stopped = true; log.push(`stop voice`) } },
  }
  const finished: Outcome[] = []
  const q = new SpeechQueue(player, (o) => finished.push(o))
  const finish = () => { const p = pending.shift()!; if (!p.stopped) p.done() }
  return { q, log, pending, finished, finish }
}

describe('SpeechQueue', () => {
  it('plays clips in order, however they arrive, and reports once when all are done', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(1, 2, 'second')); expect(r.log).toEqual([]) // the first piece has not arrived: nothing plays yet
    r.q.push(t, piece(0, 2, 'first')); expect(r.log).toEqual(['play A0'])
    r.finish(); expect(r.log).toEqual(['play A0', 'play A1'])
    r.finish(); expect(r.finished).toHaveLength(1); expect(r.finished[0].heard).toEqual(['first', 'second'])
  })
  it('takes a piece once: a duplicate final or a reconnect replays nothing', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(0, 2, 'a')); r.q.push(t, piece(0, 2, 'a')); r.q.push(t, piece(1, 2, 'b'))
    r.finish(); r.q.push(t, piece(0, 2, 'a')); r.finish()
    expect(r.log.filter((l) => l.startsWith('play'))).toEqual(['play A0', 'play A1'])
    expect(r.finished).toHaveLength(1)
    r.q.push(t, piece(1, 2, 'b')); expect(r.finished).toHaveLength(1) // nothing after the turn is complete
  })
  it('a clip that has no audio is spoken by the device voice in its place, in order', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(0, 2, 'one', '')); r.q.push(t, piece(1, 2, 'two'))
    expect(r.log).toEqual(['say one']); r.finish(); expect(r.log).toEqual(['say one', 'play A1']); r.finish()
    expect(r.finished[0]).toMatchObject({ heard: ['one', 'two'], fallbacks: 1 })
  })
  it('blocked or failed playback falls back to the device voice for that piece and carries on', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(0, 1, 'hello'))
    r.pending[0].failed!()
    expect(r.log).toEqual(['play A0', 'say hello'])
    r.pending[1].done(); expect(r.finished[0]).toMatchObject({ heard: ['hello'], fallbacks: 1 })
  })
  it('a confirmed interruption stops the player, empties the queue and refuses late clips: nothing stale is heard', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(0, 3, 'one')); r.q.push(t, piece(1, 3, 'two'))
    const o = r.q.interrupt()
    expect(r.log).toEqual(['play A0', 'stop A0']); expect(o.interrupted).toBe(true); expect(o.heard).toEqual([]) // nothing had been heard to the end
    r.pending[0].done() // the stopped clip's end event arrives late: ignored
    r.q.push(t, piece(2, 3, 'three')) // a late clip from the interrupted answer: ignored
    expect(r.log).toEqual(['play A0', 'stop A0']); expect(r.finished).toEqual([])
  })
  it('heard is what actually played to the end, kept apart from what was generated', () => {
    const r = rig(); const t = r.q.begin()
    r.q.push(t, piece(0, 2, 'one')); r.q.push(t, piece(1, 2, 'two'))
    r.finish() // "one" finished; "two" is playing when the person talks over George
    expect(r.q.heard()).toEqual(['one'])
    const o = r.q.interrupt(); expect(o.heard).toEqual(['one'])
  })
  it('a new question invalidates the old turn: its clips are never heard', () => {
    const r = rig(); const old = r.q.begin()
    r.q.push(old, piece(0, 2, 'old one'))
    const now = r.q.begin()
    r.q.push(old, piece(1, 2, 'old two')); r.q.push(now, piece(0, 1, 'new'))
    expect(r.log).toEqual(['play A0', 'stop A0', 'play A0'])
    r.finish(); r.finish(); expect(r.finished).toHaveLength(1); expect(r.finished[0].heard).toEqual(['new'])
  })
})

describe('the stream the speech arrives on', () => {
  const enc = new TextEncoder()
  const sse = (...events: object[]) => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  const stream = (chunks: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close() } })
  const api = { url: 'http://x', token: async () => 't' }
  const run = async (chunks: Uint8Array[]) => { const got: { type: string }[] = []; await ask(api, 'hi', (e) => got.push(e as never), undefined, (async () => new Response(stream(chunks), { status: 200 })) as typeof fetch); return got }
  const all = sse({ type: 'start', traceId: 't' }, { type: 'token', text: 'It was $2,400.00 — “ELF”.' }, { type: 'end', degraded: false, model: '' }, piece(0, 2, 'first'), piece(1, 2, 'second'))

  it('delivers every event in order when the bytes are split anywhere, even inside a multi-byte character', async () => {
    const bytes = enc.encode(all)
    for (const cut of [1, 7, 25, 61, 90, bytes.length - 3]) {
      const got = await run([bytes.slice(0, cut), bytes.slice(cut)])
      expect(got.map((e) => e.type), `cut at ${cut}`).toEqual(['start', 'token', 'end', 'speech', 'speech'])
    }
    const one = await run([...bytes].map((b) => new Uint8Array([b]))) // one byte at a time
    expect(one.map((e) => e.type)).toEqual(['start', 'token', 'end', 'speech', 'speech'])
    expect((one[1] as unknown as { text: string }).text).toBe('It was $2,400.00 — “ELF”.')
  })
  it('keeps reading after `end`: speech that follows it is not lost', async () => {
    const got = await run([enc.encode(all)])
    expect(got.slice(-2).map((e) => e.type)).toEqual(['speech', 'speech'])
  })
  it('a final event with no blank line after it (the connection closed there) is still delivered', async () => {
    const cut = all.slice(0, -2) // the last "\n\n" never arrived
    const got = await run([enc.encode(cut)])
    expect(got.map((e) => e.type)).toEqual(['start', 'token', 'end', 'speech', 'speech'])
  })
  it('a damaged event is skipped and the next one still arrives', () => {
    const { events } = parseSse('data: {not json\n\ndata: {"type":"token","text":"ok"}\n\n')
    expect(events).toEqual([{ type: 'token', text: 'ok' }])
  })
})
