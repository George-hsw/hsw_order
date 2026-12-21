import { describe, expect, it } from 'vitest'
import { INLINE_DEADLINE_MS, REVISE_AFTER_MS, TalkSession, commandOf, isEcho } from './talkSession'
import type { AnswerCtx, Spoken, TalkDeps, TalkView } from './talkSession'
import type { SpeechPiece } from './speechQueue'

// A fake world: a clock and timers the test advances, a recorder that can be told what it heard, a player that plays for as long as the test says, and an answerer the test controls.
function world(over: Partial<TalkDeps> = {}) {
  let clock = 0
  const timers: { at: number; fn: () => void; id: number }[] = []
  let ids = 0
  const log: string[] = []
  const played: string[] = []
  let finishPlay: (() => void)[] = []
  const views: TalkView[] = []
  const recorders: { onLimit: () => void; onLevel: (v: number) => void; cancelled: boolean; stopped: boolean }[] = []
  let words = 'how many ELF001 have we got'
  let answerImpl: (w: string, ctx: AnswerCtx) => Promise<Spoken | null> = async (w, ctx) => { ctx.onEnd({ text: 'Four on hand.', check: false, plain: true }); return { text: 'Four on hand.', check: false, plain: true } }
  const clipCalls: string[] = []
  const deps: TalkDeps = {
    record: async (onLimit, onLevel) => { const r = { onLimit, onLevel, cancelled: false, stopped: false }; recorders.push(r); log.push('record'); return { stop: async () => { r.stopped = true; return { data: 'x'.repeat(300), format: 'webm' } }, cancel: () => { r.cancelled = true } } },
    hear: async () => words,
    answer: (w, ctx) => answerImpl(w, ctx),
    clip: async (piece) => { clipCalls.push(piece); return `clip:${piece}` },
    player: {
      play: (audio, done) => { played.push(`audio:${audio}`); finishPlay.push(done); return () => { finishPlay = finishPlay.filter((f) => f !== done) } },
      say: (w, done) => { if (w) { played.push(`say:${w}`); finishPlay.push(done) } return () => undefined },
      silence: () => { log.push('silence'); finishPlay = [] },
    },
    pieces: (t) => t.split(/(?<=[.!?])\s+/).filter(Boolean),
    turnWatcher: () => () => 'wait', bargeWatcher: () => () => false,
    line: (t) => t, now: () => clock,
    after: (fn, ms) => { const id = ++ids; timers.push({ at: clock + ms, fn, id }); return id },
    cancel: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1) },
    onChange: (v) => views.push(v), onDone: () => log.push('done'),
    ...over,
  }
  const s = new TalkSession(deps)
  const advance = (ms: number) => { clock += ms; for (const t of [...timers].filter((x) => x.at <= clock)) { timers.splice(timers.indexOf(t), 1); t.fn() } }
  const finishClip = () => { const f = finishPlay.shift(); f?.() }
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  const piece = (i: number, of: number, text: string, audio = `a${i}`): SpeechPiece => ({ type: 'speech', index: i, of, line: text, piece: text, check: false, audio })
  return { s, log, played, views, recorders, clipCalls, advance, finishClip, flush, piece, setWords: (w: string) => { words = w }, setAnswer: (f: typeof answerImpl) => { answerImpl = f }, timers: () => timers.length, setNow: (n: number) => { clock = n } }
}
const send = async (w: ReturnType<typeof world>) => { await w.s.start(); await w.flush(); w.recorders[w.recorders.length - 1].onLimit(); await w.flush() }

describe('commands that belong to the session, not to George', () => {
  it('recognises them and nothing else', () => {
    expect(['stop', 'Stop talking!', 'be quiet'].map(commandOf)).toEqual(['stop', 'stop', 'stop'])
    expect(['repeat that', 'say that again'].map(commandOf)).toEqual(['repeat', 'repeat'])
    expect(commandOf('show it instead')).toBe('show'); expect(commandOf('read the rest')).toBe('rest'); expect(commandOf('slower')).toBe('slower')
    for (const q of ['stop the order for ELF001', 'repeat the order', 'show me sales of ELF', 'cancel the draft']) expect(commandOf(q), q).toBeNull()
  })
})

describe('a turn: listen, hear, answer, speak, listen', () => {
  it('starts only on a tap, listens, commits once, asks George, plays the inline clips in order, then listens again', async () => {
    const w = world()
    w.setAnswer(async (_q, ctx) => { ctx.onSpeech(w.piece(1, 2, 'B.')); ctx.onSpeech(w.piece(0, 2, 'A.')); ctx.onEnd({ text: 'A. B.', check: false, plain: true }); return { text: 'A. B.', check: false, plain: true } })
    await send(w)
    expect(w.s.view().heard).toBe('how many ELF001 have we got')
    expect(w.played).toEqual(['audio:a0']) // the first in order plays first, though B arrived first
    w.finishClip(); await w.flush(); expect(w.played).toEqual(['audio:a0', 'audio:a1'])
    w.finishClip(); await w.flush()
    expect(w.log.filter((l) => l === 'record')).toHaveLength(2) // listening again
    expect(w.clipCalls).toEqual([]) // the separate speech request was never needed
  })
  it('a transcript is committed once: a second end-of-speech signal sends nothing more', async () => {
    const w = world(); let asked = 0
    w.setAnswer(async (_q, ctx) => { asked++; ctx.onSpeech(w.piece(0, 1, 'Four.')); return { text: 'Four.', check: false, plain: true } })
    await w.s.start(); await w.flush()
    const r = w.recorders[0]; r.onLimit(); r.onLimit(); await w.flush()
    expect(asked).toBe(1)
  })
  it('when the inline voice never comes, the separate request speaks once the stream has closed, and through the same queue', async () => {
    const w = world(); await send(w)
    expect(w.clipCalls).toEqual(['Four on hand.']); expect(w.played).toEqual(['audio:clip:Four on hand.'])
  })
  it('uses the separate request after the deadline only if nothing has played, and then ignores a late inline clip', async () => {
    const w = world(); let ctxRef: AnswerCtx | null = null; let release: (s: Spoken) => void = () => undefined
    w.setAnswer((_q, ctx) => { ctxRef = ctx; ctx.onEnd({ text: 'Four on hand.', check: false, plain: true }); return new Promise((r) => { release = r }) })
    await w.s.start(); await w.flush(); w.recorders[0].onLimit(); await w.flush()
    expect(w.played).toEqual([]); expect(w.timers()).toBe(2) // the inline-voice deadline, and the timer that opens the second microphone
    w.advance(INLINE_DEADLINE_MS + 1); await w.flush()
    expect(w.clipCalls).toEqual(['Four on hand.']); expect(w.played).toEqual(['audio:clip:Four on hand.'])
    ctxRef!.onSpeech(w.piece(0, 1, 'Four on hand.', 'late')) // arrives after the fallback took over
    release({ text: 'Four on hand.', check: false, plain: true }); await w.flush()
    expect(w.played).toEqual(['audio:clip:Four on hand.']) // one voice, once
  })
  it('does not use the separate request when the inline voice has already started playing', async () => {
    const w = world(); let ctxRef: AnswerCtx | null = null; let release: (s: Spoken) => void = () => undefined
    w.setAnswer((_q, ctx) => { ctxRef = ctx; ctx.onEnd({ text: 'Four on hand.', check: false, plain: true }); return new Promise((r) => { release = r }) })
    await w.s.start(); await w.flush(); w.recorders[0].onLimit(); await w.flush()
    ctxRef!.onSpeech(w.piece(0, 2, 'Four on hand.')); await w.flush()
    w.advance(INLINE_DEADLINE_MS + 1); await w.flush()
    expect(w.clipCalls).toEqual([])
    release({ text: 'Four on hand. Right.', check: false, plain: true }); await w.flush()
    expect(w.played).toEqual(['audio:a0'])
  })
  it('an answer with something to check goes to the chat after it has been spoken, not before', async () => {
    const w = world()
    w.setAnswer(async (_q, ctx) => { ctx.onSpeech(w.piece(0, 1, 'Have a look.')); return { text: 'Done.', check: true, plain: true } })
    await send(w)
    expect(w.log).not.toContain('done'); w.finishClip(); await w.flush(); expect(w.log).toContain('done')
  })
})

describe('interruption, stop and pause', () => {
  it('Stop silences, drops the queue and releases the microphone; a late answer and late clips are ignored', async () => {
    const w = world(); let ctxRef: AnswerCtx | null = null; let release: (s: Spoken) => void = () => undefined
    w.setAnswer((_q, ctx) => { ctxRef = ctx; return new Promise((r) => { release = r }) })
    await w.s.start(); await w.flush(); w.recorders[0].onLimit(); await w.flush()
    w.s.stop()
    expect(w.log).toContain('silence'); expect(w.s.view().state).toBe('idle')
    ctxRef!.onSpeech(w.piece(0, 1, 'Late.')); release({ text: 'Late.', check: false, plain: true }); await w.flush()
    expect(w.played).toEqual([]); expect(w.clipCalls).toEqual([])
  })
  it('talking over George (barge in) stops what is playing, listens, and what was not heard is not counted as heard', async () => {
    const w = world()
    w.setAnswer(async (_q, ctx) => { ctx.onSpeech(w.piece(0, 2, 'One.')); ctx.onSpeech(w.piece(1, 2, 'Two.')); return { text: 'One. Two.', check: false, plain: true } })
    await send(w); expect(w.played).toEqual(['audio:a0'])
    w.s.bargeIn(); await w.flush()
    expect(w.log).toContain('silence'); expect(w.s.view().state).toBe('listening'); expect(w.log.filter((l) => l === 'record')).toHaveLength(2)
    w.finishClip(); await w.flush()
    expect(w.played).toEqual(['audio:a0']) // the second clip never plays
    expect(w.s.heardAloud()).toEqual([])
  })
  it('with talking over switched on, the microphone opens while George speaks and only a confirmed interruption acts', async () => {
    let loud = false
    const w = world({ bargeWatcher: () => () => loud })
    w.s.setBarge(true)
    w.setAnswer(async (_q, ctx) => { ctx.onSpeech(w.piece(0, 1, 'One.')); return { text: 'One.', check: false, plain: true } })
    await send(w); await w.flush()
    expect(w.recorders).toHaveLength(2) // the question, then the interruption watcher
    w.recorders[1].onLevel(0.01); await w.flush(); expect(w.s.view().state).toBe('speaking') // noise alone changes nothing
    loud = true; w.recorders[1].onLevel(0.5); await w.flush()
    expect(w.recorders[1].cancelled).toBe(true); expect(w.log).toContain('silence'); expect(w.recorders).toHaveLength(3); expect(w.s.view().state).toBe('listening')
  })
  it('"stop talking" is a command: it stops, and is never sent to George', async () => {
    const w = world(); let asked = 0
    w.setAnswer(async (_q, ctx) => { asked++; ctx.onSpeech(w.piece(0, 1, 'Four.')); return { text: 'Four.', check: false, plain: true } })
    await send(w); w.setWords('stop talking'); await w.s.onWords('stop talking'); await w.flush()
    expect(asked).toBe(1); expect(w.s.view().state).toBe('paused'); expect(w.log).toContain('silence')
  })
  it('"show it instead" goes to the chat without asking George again; "repeat that" speaks the last answer from what was verified, with no new question', async () => {
    const w = world(); let asked = 0
    w.setAnswer(async (_q, ctx) => { asked++; ctx.onSpeech(w.piece(0, 1, 'Four on hand.')); ctx.onEnd({ text: 'Four on hand.', check: false, plain: true }); return { text: 'Four on hand.', check: false, plain: true } })
    await send(w); w.finishClip(); await w.flush()
    await w.s.onWords('repeat that'); await w.flush()
    expect(asked).toBe(1); expect(w.clipCalls).toEqual(['Four on hand.'])
    await w.s.onWords('show it instead'); await w.flush()
    expect(asked).toBe(1); expect(w.log).toContain('done')
  })
  it('"slower" is answered honestly: the pace cannot be changed, and it offers the screen', async () => {
    const w = world(); await w.s.start(); await w.flush(); await w.s.onWords('slower'); await w.flush()
    expect(w.clipCalls.join(' ')).toContain('cannot change how fast I speak')
  })
})

describe('muting, hold to talk and failures', () => {
  it('a muted microphone never starts recording, and muting while listening releases it', async () => {
    const w = world(); w.s.toggleMic(); await w.s.start(); await w.flush()
    expect(w.recorders).toHaveLength(0); expect(w.s.view().state).toBe('paused')
    w.s.toggleMic(); await w.s.start(); await w.flush(); expect(w.recorders).toHaveLength(1)
    w.s.toggleMic(); expect(w.recorders[0].cancelled).toBe(true)
  })
  it('a muted speaker keeps the captions and plays nothing, and the session carries on', async () => {
    const w = world(); w.s.toggleSpeaker()
    w.setAnswer(async (_q, ctx) => { ctx.onSpeech(w.piece(0, 1, 'Four on hand.')); return { text: 'Four on hand.', check: false, plain: true } })
    await send(w); await w.flush()
    expect(w.played).toEqual([]); expect(w.s.view().reply).toBe('Four on hand.'); expect(w.log.filter((l) => l === 'record')).toHaveLength(2)
  })
  it('a muted speaker asks for no voice and makes no separate clip either (nothing is paid for and thrown away)', async () => {
    const w = world(); w.s.toggleSpeaker(); let asked: unknown = 'unset'
    w.setAnswer(async (_q, ctx) => { asked = ctx.speak; ctx.onEnd({ text: 'Four on hand.', check: false, plain: true }); return { text: 'Four on hand.', check: false, plain: true } })
    await send(w); await w.flush()
    expect(asked).toBeUndefined(); expect(w.clipCalls).toEqual([]); expect(w.played).toEqual([]); expect(w.s.view().reply).toBe('Four on hand.')
  })
  it('hold to talk commits once on release; the silence watcher does not commit it; a cancelled press sends nothing', async () => {
    const w = world({ turnWatcher: () => () => 'send' }); let asked = 0
    w.setAnswer(async (_q, ctx) => { asked++; ctx.onSpeech(w.piece(0, 1, 'Four.')); return { text: 'Four.', check: false, plain: true } })
    await w.s.holdStart(); await w.flush(); w.recorders[0].onLevel(0.5); await w.flush()
    expect(asked).toBe(0)
    w.s.holdEnd(); w.s.holdEnd(); await w.flush(); expect(asked).toBe(1)
    const v = world(); await v.s.holdStart(); await v.flush(); v.s.holdCancel(); await v.flush()
    expect(v.recorders[0].cancelled).toBe(true); expect(v.s.view().state).toBe('paused')
  })
  it('a microphone that cannot start, a recording that cannot be heard and an answer that fails each say which stage failed and keep what was said', async () => {
    const a = world({ record: async () => { throw new Error('denied') } }); await a.s.start(); await a.flush()
    expect(a.s.view().problem).toContain('microphone'); expect(a.s.view().state).toBe('paused')
    const b = world({ hear: async () => { throw new Error('') } }); await send(b)
    expect(b.s.view().problem).toContain('make out the recording')
    const c = world(); c.setAnswer(async () => { throw new Error('') }); await send(c)
    expect(c.s.view().heard).toBe('how many ELF001 have we got'); expect(c.s.view().problem).toContain('could not answer'); expect(c.clipCalls).toEqual([])
  })
  it('a clip that cannot be made is said by the device voice in its place, in order', async () => {
    const w = world({ clip: async () => { throw new Error('tts down') } }); await send(w)
    expect(w.played).toEqual(['say:Four on hand.'])
  })
})

describe('listening while George is thinking', () => {
  const deferred = () => { let res!: (v: Spoken | null) => void; const p = new Promise<Spoken | null>((r) => { res = r }); return { p, res } }
  const setup = async () => {
    const w = world()
    const asked: string[] = []
    const pending: ReturnType<typeof deferred>[] = []
    w.setAnswer((q, ctx) => { asked.push(q); const d = deferred(); pending.push(d); ctx.signal.addEventListener('abort', () => d.res(null)); return d.p })
    w.setWords('prepare an order draft within $5,000')
    await send(w); w.advance(REVISE_AFTER_MS + 1); await w.flush()
    return { w, asked, pending }
  }
  const say = async (w: ReturnType<typeof world>, words: string) => { w.setWords(words); w.recorders[w.recorders.length - 1].onLimit(); await w.flush() }
  it('a second microphone opens as soon as George starts thinking, apart from the turn\'s own recording', async () => {
    const { w } = await setup()
    expect(w.s.view().state).toBe('thinking')
    expect(w.recorders.length).toBe(2); expect(w.recorders[0].stopped).toBe(true); expect(w.recorders[1].cancelled).toBe(false)
  })
  it('a correction replaces the request: "$5,000" then "actually make that $2,000" asks once more with both, and the first answer is never shown, spoken or applied', async () => {
    const { w, asked, pending } = await setup()
    await say(w, 'actually make that $2,000')
    expect(asked).toEqual(['prepare an order draft within $5,000', 'prepare an order draft within $5,000. actually make that $2,000'])
    // the superseded answer arrives late, with a voice clip: nothing of it reaches the screen or the speaker
    pending[0].res({ text: 'Draft for $5,000.', check: false, plain: true })
    await w.flush()
    expect(w.views.some((v) => v.reply.includes('5,000'))).toBe(false); expect(w.played.join()).not.toContain('5,000')
    pending[1].res({ text: 'Draft for $2,000.', check: false, plain: true }); await w.flush()
    expect(w.s.view().reply).toContain('2,000')
  })
  it('the same words heard twice are one revision, not two', async () => {
    const { w, asked } = await setup()
    await say(w, 'actually make that $2,000'); await say(w, 'actually make that $2,000')
    expect(asked.length).toBe(2)
  })
  it('"never mind" while thinking cancels: the pending request is aborted, nothing is spoken, and the person is told what stays in the chat', async () => {
    const { w, asked, pending } = await setup()
    await say(w, 'never mind')
    expect(w.s.view().state).toBe('paused'); expect(w.s.view().problem).toMatch(/waiting in the chat/)
    pending[0].res({ text: 'Draft.', check: false, plain: true }); await w.flush()
    expect(w.played).toEqual([]); expect(asked.length).toBe(1)
  })
  it('a different question said meanwhile is kept and asked after the first answer, not lost and not mixed in', async () => {
    const { w, asked, pending } = await setup()
    await say(w, 'how many ELF001 do we have')
    expect(asked.length).toBe(1)
    pending[0].res({ text: 'Draft ready.', check: true, plain: true }); await w.flush()
    for (let i = 0; i < 4; i++) { w.finishClip(); await w.flush() }
    expect(asked.at(-1)).toBe('how many ELF001 do we have')
  })
  it('a question still being said when the first answer arrives (in the pause before the end of speech) is kept and asked after it', async () => {
    const { w, asked, pending } = await setup()
    w.recorders[1].onLevel(0.5) // the person starts the second question while George is thinking
    w.advance(1200) // ... and pauses; the end of speech has not been decided yet
    pending[0].res({ text: 'Draft ready.', check: false, plain: true }); await w.flush() // the first answer arrives now
    await say(w, 'how many ELF001 do we have')
    for (let i = 0; i < 4; i++) { w.finishClip(); await w.flush() }
    expect(asked).toEqual(['prepare an order draft within $5,000', 'how many ELF001 do we have'])
  })
  it('a question still being turned into words when the first answer has finished playing is asked, not dropped by listening again', async () => {
    let releaseHear: (s: string) => void = () => undefined; let hears = 0
    const w = world({ hear: () => (++hears === 2 ? new Promise<string>((r) => { releaseHear = r }) : Promise.resolve('prepare an order draft within $5,000')) })
    const asked: string[] = []
    w.setAnswer(async (q, ctx) => { asked.push(q); if (asked.length > 1) return new Promise(() => undefined); await new Promise((r) => setTimeout(r, 0)); ctx.onEnd({ text: 'Draft ready.', check: false, plain: true }); return { text: 'Draft ready.', check: false, plain: true } })
    await send(w); w.advance(REVISE_AFTER_MS + 1); await w.flush()
    w.recorders[1].onLevel(0.5); w.recorders[1].onLimit(); await w.flush() // the second question is said; hearing it is slow
    await new Promise((r) => setTimeout(r, 5)); await w.flush() // the first answer arrives
    for (let i = 0; i < 4; i++) { w.finishClip(); await w.flush() } // and finishes playing before the words come back
    releaseHear('how many ELF001 do we have'); await w.flush(); await w.flush()
    expect(asked).toEqual(['prepare an order draft within $5,000', 'how many ELF001 do we have'])
  })
  it('George\'s own voice coming back through the microphone is not taken for the person', () => {
    expect(isEcho('draft ready for you to check', 'Your draft is ready. Draft ready for you to check.')).toBe(true)
    expect(isEcho('actually make that two thousand', 'Your draft is ready for you to check.')).toBe(false)
  })
  it('hold-to-talk and a muted microphone open no second microphone', async () => {
    const w = world(); w.setWords('hello there'); w.setAnswer(() => new Promise(() => undefined))
    w.s.setMode('hold'); await w.s.holdStart(); await w.flush(); w.s.holdEnd(); await w.flush(); w.advance(REVISE_AFTER_MS + 1); await w.flush()
    expect(w.recorders.length).toBe(1)
  })
})
