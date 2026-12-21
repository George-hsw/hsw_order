import { describe, expect, it, vi } from 'vitest'
import { pronounceCodes, localVoice, pickFormat, speakable, toBase64, turnWatcher, aussie, pieces, bargeWatcher, unlockAudio, say, hush } from './voice'

describe('voice in the browser', () => {
  it('records in the first format the browser can make, named as the speech service knows it', () => {
    expect(pickFormat(() => true)).toEqual({ mime: 'audio/webm;codecs=opus', format: 'webm' })
    expect(pickFormat((t) => t === 'audio/mp4')).toEqual({ mime: 'audio/mp4', format: 'm4a' }) // iPhone
    expect(pickFormat(() => false)).toBeNull()
  })
  it('encodes a recording without breaking on a long one', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251)
    expect(Buffer.from(toBase64(bytes), 'base64')).toEqual(Buffer.from(bytes))
  })
  it('only ever reads aloud with a voice on the device, Australian first', () => {
    const v = (lang: string, localService: boolean, name: string) => ({ lang, localService, name })
    expect(localVoice([v('en-AU', false, 'online'), v('en-US', true, 'us'), v('en-AU', true, 'au')])?.name).toBe('au')
    expect(localVoice([v('en-GB', false, 'online'), v('fr-FR', true, 'fr')])).toBeNull()
  })
  // Feeds the watcher one loudness reading every 50 ms and returns the first thing it decides, with the time.
  const hear = (levels: [number, number][]) => { // [loudness, for how many ms]
    const watch = turnWatcher(); let ms = 0
    for (const [level, length] of levels) for (const end = ms + length; ms < end; ms += 50) { const v = watch(level, ms); if (v !== 'wait') return { v, ms } }
    return { v: 'wait', ms }
  }
  it('sends once the person has spoken and then paused', () => { expect(hear([[0.005, 1000], [0.2, 1500], [0.005, 3000]])).toEqual({ v: 'send', ms: 3950 }) })
  it('keeps listening through a short pause for breath', () => { expect(hear([[0.2, 800], [0.005, 800], [0.2, 800]]).v).toBe('wait') })
  it('gives up when nobody speaks, and does not take a single click for speech', () => {
    expect(hear([[0.005, 9000]])).toEqual({ v: 'quit', ms: 8000 })
    expect(hear([[0.005, 500], [0.4, 50], [0.005, 9000]]).v).toBe('quit')
  })
  it('does not send knocks and bumps, however many, as a question', () => { expect(hear([[0.005, 500], ...Array.from({ length: 8 }, (): [number, number][] => [[0.4, 100], [0.005, 600]]).flat(), [0.005, 9000]]).v).toBe('quit') })
  it('lets a person pause to think in the middle of a question', () => { expect(hear([[0.2, 700], [0.005, 1300], [0.2, 700]]).v).toBe('wait') })
  it('hears speech over steady shop noise', () => { expect(hear([[0.03, 1000], [0.2, 1000], [0.03, 3000]]).v).toBe('send') })
  it('adds a local opener to an answer without touching its words', () => {
    expect(aussie('In week 21 you sold $32,084.66.', true, 0)).toBe('Righto. In week 21 you sold $32,084.66.')
    expect(aussie('In week 21 you sold $32,084.66.', true, 1)).toBe('No worries. In week 21 you sold $32,084.66.')
    expect(aussie('You are welcome. Ask me anything else about your store.', false, 0)).toBe('No worries, mate. Ask me anything else about your store.')
  })
  it('says refusals, failures, crisis support and "nothing found" exactly as written', () => {
    const support = 'I am sorry you are going through that, and I am not the right help for it.'
    expect(aussie(support, false, 0)).toBe(support)
    expect(aussie('George could not answer. Please try again.', false, 0)).toBe('George could not answer. Please try again.')
    expect(aussie('You have no open reminders.', true, 0)).toBe('You have no open reminders.')
  })
  it('speaks a long answer in two pieces without splitting a figure', () => {
    expect(pieces('In week 21 you sold $32,084.66.')).toEqual(['In week 21 you sold $32,084.66.'])
    const long = `In week 21 you sold $32,084.66 across the whole store. ${'The same week last year was higher than that. '.repeat(4)}`.trim()
    const two = pieces(long)
    expect(two).toHaveLength(2); expect(two[0]).toBe('In week 21 you sold $32,084.66 across the whole store.'); expect(two.join(' ')).toBe(long)
  })
  it('does not read source markers or markup', () => { expect(speakable('Sales were up [1]. **Good** news.')).toBe('Sales were up . Good news.') })
})

// An iPhone plays sound only from an audio element that was first started by a tap. George's answer arrives seconds later, so it must use that same element.
describe('sound on an iPhone', () => {
  it('starts one player during the tap and plays every later answer through it', async () => {
    const made: { src: string; played: string[] }[] = []
    class FakeAudio {
      src = ''; paused = true; played: string[] = []; onended: (() => void) | null = null; onerror: (() => void) | null = null
      constructor() { made.push(this) }
      play() { this.played.push(this.src); queueMicrotask(() => this.onended?.()); return Promise.resolve() }
      pause() { this.paused = true }
    }
    vi.stubGlobal('Audio', FakeAudio)
    try {
      unlockAudio()
      expect(made).toHaveLength(1)
      expect(made[0].played[0]).toMatch(/^data:audio\/wav;base64,/)
      for (const clip of ['one', 'two']) await new Promise<void>((done) => { void say('Hello.', async () => clip, done) })
      hush()
      unlockAudio()
      expect(made).toHaveLength(1)
      expect(made[0].played.filter((s) => s.startsWith('data:audio/mpeg'))).toEqual(['data:audio/mpeg;base64,one', 'data:audio/mpeg;base64,two'])
    } finally { vi.unstubAllGlobals() }
  })
})

describe('talking over George', () => {
  it('stops him only for sound that is loud and lasts, never in the first moment', () => {
    const w = bargeWatcher()
    expect([w(0.5, 100), w(0.5, 550), w(0.5, 700), w(0.02, 900), w(0.5, 1000), w(0.5, 1300), w(0.5, 1450)]).toEqual([false, false, false, false, false, false, true])
  })
  it('says item codes one character at a time and leaves ordinary words, money and dates alone', () => {
    expect(pronounceCodes('ELF001 sold $1,200.00 on 18 Oct 2026')).toBe('E L F 0 0 1 sold $1,200.00 on 18 Oct 2026')
    expect(pronounceCodes('XELF004 and ABC001')).toBe('X E L F 0 0 4 and A B C 0 0 1')
    expect(pronounceCodes('PO 2026 and GP')).toBe('PO 2026 and GP')
  })
})
