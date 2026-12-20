// The Talk session, apart from any screen: one controller that owns the conversation turn by turn.
//   listen (hands-free, or hold to talk) -> hear (committed transcript) -> answer (the same George engine as typing) -> speak (ONE playback owner: the SpeechQueue) -> listen again.
// It decides, and the React view only shows its state. Everything that can arrive late (a transcript, an answer, a clip) carries the revision it was started under and is ignored if the
// person has moved on (interrupted, stopped, paused, spoken again). A partial transcript is never sent: only a committed utterance is. Spoken commands that are about the session
// itself (stop, repeat, slower, show it instead, read the rest) are handled here and never reach George, so they can never be mistaken for a business request.
import { SpeechQueue } from './speechQueue'
import type { Outcome, Player, SpeechPiece } from './speechQueue'

export type TalkState = 'idle' | 'starting' | 'listening' | 'thinking' | 'speaking' | 'paused'
export type TalkMode = 'hands-free' | 'hold'
export interface Spoken { text: string; check: boolean; plain: boolean }
export interface AnswerCtx {
  /** Ask the server to make the voice inline with this answer (the preferred path). */
  speak?: { voice: string; turn: number } // left out while George's voice is muted, so no voice is paid for and made only to be thrown away
  /** Each inline clip as it arrives. */
  onSpeech: (e: SpeechPiece) => void
  /** The answer's text is complete: what was said, so a fallback can speak it if the inline voice does not arrive. */
  onEnd: (info: Spoken) => void
  signal: AbortSignal
}
export interface Recorder { stop(): Promise<{ data: string; format: string } | null>; cancel(): void }
export interface TalkDeps {
  record(onLimit: () => void, onLevel: (v: number) => void): Promise<Recorder>
  hear(audio: { data: string; format: string }): Promise<string>
  answer(words: string, ctx: AnswerCtx): Promise<Spoken | null> // null: the chat took over (a quote flow)
  /** The separate speech request, used only when the inline voice failed or did not come in time. Returns base64 audio. */
  clip(piece: string): Promise<string>
  player: Player
  pieces(text: string): string[]
  turnWatcher(): (level: number, ms: number) => 'wait' | 'send' | 'quit'
  bargeWatcher(): (level: number, ms: number) => boolean
  line(text: string, plain: boolean, n: number): string
  now(): number
  after(fn: () => void, ms: number): unknown
  cancel(handle: unknown): void
  onChange(view: TalkView): void
  onDone(): void // show the chat
}
export interface TalkView { state: TalkState; heard: string; reply: string; problem: string; micMuted: boolean; speakerMuted: boolean; mode: TalkMode; barge: boolean; level: number; revision: number }

/** How long after the answer's text is complete the inline voice may take to start before the separate request is used (only if nothing has started playing). */
export const INLINE_DEADLINE_MS = 7000
/** How long George works before the microphone opens again for a correction or a cancel. */
export const REVISE_AFTER_MS = 600
/** Speech this recent when the answer arrives is a question still being said (the end of speech waits for 1.5 s of quiet): it is heard out, not cut off. */
const HEARD_OUT_MS = 2000
export const NO_VOICE_TEXT = 'I could not say that aloud: no voice is available on this device. The answer is in the chat.'

const STOP = /^\W*(?:stop(?: talking)?|be quiet|quiet|shut up|enough|that'?s enough|pause)\W*$/i
const REPEAT = /^\W*(?:repeat that|say that again|say it again|come again|repeat)\W*$/i
const SLOWER = /^\W*(?:slower|slow down|(?:a bit |a little )?slower please)\W*$/i
const SHOW = /^\W*(?:show (?:it|me|that)(?: instead)?|let me see (?:it|that)|put it on (?:the )?screen)\W*$/i
const REST = /^\W*(?:read (?:me )?the rest|go on|keep going|carry on|the rest)\W*$/i
/** Words that say the earlier request is being changed, not that a new one is being asked. */
const CORRECTION = /^\W*(?:actually|no,? wait|wait|sorry|i mean|make (?:that|it)|change (?:that|it) to|instead|no,)\b/i
/** Words that call the request off while George is still working on it. */
const CANCEL = /^\W*(?:cancel(?: (?:that|it|the request))?|never ?mind|forget (?:it|that)|scrap that|don'?t (?:do|send|make) (?:that|it)|stop)\W*$/i
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$ ]+/g, ' ').replace(/\s+/g, ' ').trim()
/** True when what the microphone heard is George's own voice coming back (the same words he is saying or just said), so it is not taken for the person. */
export function isEcho(heard: string, spoken: string): boolean {
  const h = norm(heard), sp = norm(spoken)
  if (!h || !sp) return false
  if (sp.includes(h)) return true
  const words = h.split(' '), have = new Set(sp.split(' '))
  return words.length >= 3 && words.filter((w) => have.has(w)).length / words.length >= 0.8
}
export type Command = 'stop' | 'repeat' | 'slower' | 'show' | 'rest' | null
export const commandOf = (words: string): Command => (STOP.test(words) ? 'stop' : REPEAT.test(words) ? 'repeat' : SLOWER.test(words) ? 'slower' : SHOW.test(words) ? 'show' : REST.test(words) ? 'rest' : null)

export class TalkSession {
  private v: TalkView = { state: 'idle', heard: '', reply: '', problem: '', micMuted: false, speakerMuted: false, mode: 'hands-free', barge: false, level: 0, revision: 0 }
  private rev = 0
  private rec: Recorder | null = null
  private queue: SpeechQueue
  private qTurn = 0
  private playbackStarted = false
  private inlineGot = 0
  private deadline: unknown = null
  private abort = new AbortController()
  private n = 0 // picks a different opener each time
  private last: { text: string; spokenUpTo: number; check: boolean } | null = null
  private pendingAfter: (() => void) | null = null
  private playedOut = false // every clip of this turn has finished (it can happen before the answer call returns)
  private closed = false
  /** The second microphone: open while George is thinking, so a correction or a cancel can be said without waiting (its own lifecycle, apart from the turn's recording). */
  private rec2: Recorder | null = null
  private inflight: string | null = null // the words George is working on right now
  private queued: string | null = null // something else said meanwhile, asked after this answer
  private lastRevision = { text: '', at: -1e9 }
  private revLoud = -1e9
  private revTimer: unknown = null
  private answeredAt = Infinity // when this turn's answer arrived: speech that began before it was said while George was thinking
  private revising: Promise<void> | null = null // a second-microphone utterance still being turned into words

  constructor(private d: TalkDeps) {
    const wrapped: Player = {
      play: (audio, done, failed) => (this.v.speakerMuted ? (done(), () => undefined) : (this.playbackStarted = true, d.player.play(audio, done, failed))),
      say: (words, done) => (this.v.speakerMuted ? (done(), () => undefined) : (this.playbackStarted = true, d.player.say(words, done))),
    }
    this.queue = new SpeechQueue(wrapped, (o, turn) => this.finished(o, turn))
  }

  view(): TalkView { return { ...this.v } }
  private set(p: Partial<TalkView>) { this.v = { ...this.v, ...p }; this.d.onChange(this.view()) }

  // ---- lifecycle ----
  /** Starts listening: must come from a person's tap (the microphone and the sound are unlocked by it). */
  async start(): Promise<void> { this.closed = false; await this.listen() }

  /** Ends the session: everything it holds is released (microphone, sound, timers, the request still on its way). */
  stop(): void { this.closed = true; this.drop(); this.set({ state: 'idle', level: 0 }) }
  pause(why = ''): void { this.drop(); this.set({ state: 'paused', problem: why, level: 0 }) }

  private drop(): void {
    this.rev++
    this.rec?.cancel(); this.rec = null
    this.rec2?.cancel(); this.rec2 = null; this.inflight = null; this.queued = null
    if (this.revTimer) { this.d.cancel(this.revTimer); this.revTimer = null }
    this.queue.interrupt()
    this.d.player.silence?.() // and the device voice
    if (this.deadline) { this.d.cancel(this.deadline); this.deadline = null }
    this.abort.abort(); this.abort = new AbortController()
    this.pendingAfter = null
    this.set({ revision: this.rev })
  }

  setMode(mode: TalkMode): void { this.set({ mode }) }
  setBarge(on: boolean): void { this.set({ barge: on }) }
  toggleMic(): void { const micMuted = !this.v.micMuted; this.set({ micMuted }); if (micMuted && this.v.state === 'listening') { this.rec?.cancel(); this.rec = null; this.set({ state: 'paused', problem: 'The microphone is muted. Unmute it to talk, or type your question.' }) } }
  toggleSpeaker(): void { const speakerMuted = !this.v.speakerMuted; this.set({ speakerMuted }); if (speakerMuted) { this.queue.interrupt(); this.d.player.silence?.() } }

  // ---- listening ----
  private async listen(): Promise<void> {
    this.drop()
    if (this.closed) return
    if (this.v.micMuted) { this.set({ state: 'paused', problem: 'The microphone is muted. Unmute it to talk, or type your question.' }); return }
    const mine = this.rev
    this.set({ state: 'starting', problem: '' })
    const watch = this.d.turnWatcher(); const from = this.d.now(); let ended = false
    const end = (send: boolean) => { if (ended || mine !== this.rev) return; ended = true; if (send) void this.commit(mine); else this.pause(this.n > 0 ? 'All quiet. Tap the star to keep talking.' : 'Didn’t catch anything, mate. Tap the star to have a yarn.') }
    try {
      const r = await this.d.record(() => end(true), (v) => {
        if (mine !== this.rev) return
        this.set({ level: Math.min(1, v * 6) })
        if (this.v.mode === 'hold') return // hold to talk: only the release commits
        const verdict = watch(v, this.d.now() - from)
        if (verdict !== 'wait') end(verdict === 'send')
      })
      if (mine !== this.rev) { r.cancel(); return }
      this.rec = r
      this.set({ state: 'listening' })
    } catch { if (mine === this.rev) this.pause('The microphone is not available. Allow it for this site (or the app), or type your question.') }
  }

  /** Hold to talk: pressing starts, releasing commits once, a cancelled press (the finger slid off, a call came in) discards. */
  holdStart(): Promise<void> { this.v.mode !== 'hold' && this.set({ mode: 'hold' }); return this.listen() }
  holdEnd(): void { if (this.v.state === 'listening') void this.commit(this.rev) }
  holdCancel(): void { this.rec?.cancel(); this.rec = null; this.drop(); this.set({ state: 'paused', problem: '', level: 0 }) }
  /** A tap on the star: send now while listening, stop George while he speaks, otherwise start listening. */
  tap(): void { if (this.v.state === 'listening') void this.commit(this.rev); else void this.listen() }

  // ---- hearing and answering ----
  private async commit(mine: number): Promise<void> {
    const r = this.rec; if (!r) return
    this.rec = null
    this.set({ state: 'thinking', level: 0 })
    let words = ''
    try {
      const audio = await r.stop(); if (mine !== this.rev) return
      if (!audio) { this.pause('Nothing was recorded. Tap the star to try again.'); return }
      words = await this.d.hear(audio); if (mine !== this.rev) return
    } catch (e) { if (mine === this.rev) this.pause(e instanceof Error && e.message ? e.message : 'I could not make out the recording. Tap the star and try again, or type your question.'); return }
    await this.onWords(words, mine)
  }

  /** A committed utterance (also how typed text could be fed in). Session commands are handled here; everything else goes to George. */
  async onWords(words: string, mine = this.rev): Promise<void> {
    const text = words.trim()
    this.set({ heard: text, problem: '' })
    if (!text) { this.pause('I did not catch any words. Tap the star and try again.'); return }
    const cmd = commandOf(text)
    if (cmd) { await this.command(cmd); return }
    const rev = ++this.rev; void mine
    this.answeredAt = Infinity
    this.set({ revision: rev, reply: '' })
    this.qTurn = this.queue.begin(); this.playbackStarted = false; this.inlineGot = 0; this.playedOut = false
    const ctx: AnswerCtx = {
      ...(this.v.speakerMuted ? {} : { speak: { voice: 'george', turn: this.n } }),
      signal: this.abort.signal,
      onSpeech: (e) => { if (rev !== this.rev) return; this.inlineGot++; this.set({ state: 'speaking', reply: e.line || this.v.reply }); this.queue.push(this.qTurn, e); this.watchBarge(rev) },
      onEnd: (info) => { if (rev !== this.rev) return; this.armDeadline(rev, info) },
    }
    this.inflight = text
    // A quick answer never opens the second microphone: it opens only once George has been working a moment.
    this.revTimer = this.d.after(() => { this.revTimer = null; if (rev === this.rev && this.v.state === 'thinking') void this.listenWhileThinking(rev) }, REVISE_AFTER_MS)
    let said: Spoken | null
    try { said = await this.d.answer(text, ctx) } catch (e) { if (rev === this.rev) this.pause(e instanceof Error && e.message ? e.message : 'George could not answer just then. Your question is still in the chat; try again.'); return }
    if (rev !== this.rev) return // interrupted or stopped while George was working
    this.answeredAt = this.d.now()
    this.inflight = null
    if (this.revTimer) { this.d.cancel(this.revTimer); this.revTimer = null }
    if (this.rec2 && this.d.now() - this.revLoud > HEARD_OUT_MS) { this.rec2.cancel(); this.rec2 = null } // only an utterance already under way is kept: it is heard out, then handled
    if (!said) { this.d.onDone(); return } // the chat took over
    this.n++
    const line = this.d.line(said.text, said.plain, this.n - 1)
    this.last = { text: said.check ? `${line} Have a squiz in the chat.` : line, spokenUpTo: 0, check: said.check }
    const next = () => { const q = this.queued; this.queued = null; if (q) void this.onWords(q); else if (said!.check) this.d.onDone(); else void this.listen() }
    // A question said meanwhile that is still being turned into words is waited for, so listening again cannot drop it.
    this.pendingAfter = () => { const r = this.revising; if (r) void r.then(next, next); else next() }
    // The stream is closed: either the inline clips all came (the queue is playing them) or none did, which is a definitive failure of the inline voice.
    if (this.inlineGot === 0 && !this.playbackStarted) this.speakSeparately(rev, this.last.text)
    else if (this.playedOut) this.finishedNow()
    else this.set({ reply: this.v.reply || line, state: 'speaking' })
  }

  private armDeadline(rev: number, info: Spoken): void {
    if (this.deadline) this.d.cancel(this.deadline)
    this.deadline = this.d.after(() => {
      this.deadline = null
      // The inline voice did not start in time. Only if NOTHING has played yet is the separate request used, and the inline queue is closed so a late clip can never play on top of it.
      if (rev !== this.rev || this.playbackStarted || this.inlineGot > 0) return
      this.queue.interrupt()
      const line = this.d.line(info.text, info.plain, this.n)
      this.speakSeparately(rev, info.check ? `${line} Have a squiz in the chat.` : line)
    }, INLINE_DEADLINE_MS)
  }

  /** The separate speech request, fed through the same queue so there is still one player and one order. A piece with no audio is said by the device's voice. */
  private speakSeparately(rev: number, text: string): void {
    if (this.deadline) { this.d.cancel(this.deadline); this.deadline = null }
    if (this.v.speakerMuted) { this.set({ reply: this.v.reply || text }); this.finishedNow(); return } // muted: the captions stay, nothing is made or played
    const parts = this.d.pieces(text)
    this.set({ state: 'speaking', reply: this.v.reply || text }); this.watchBarge(rev)
    if (!parts.length) { this.finishedNow(); return }
    this.qTurn = this.queue.begin(); this.playbackStarted = false; this.playedOut = false
    const turn = this.qTurn
    parts.forEach((piece, index) => {
      void this.d.clip(piece).then((audio) => audio, () => undefined).then((audio) => {
        if (rev !== this.rev || turn !== this.qTurn) return
        this.queue.push(turn, { type: 'speech', index, of: parts.length, line: text, piece, check: false, ...(audio ? { audio } : {}) })
      })
    })
  }

  // ---- listening while George is thinking ----
  private async listenWhileThinking(rev: number): Promise<void> {
    if (this.v.mode !== 'hands-free' || this.v.micMuted || this.rec2 || this.closed) return
    const watch = this.d.turnWatcher(); const from = this.d.now(); let ended = false; let began: number | undefined
    const end = (send: boolean) => {
      if (ended) return; ended = true
      const r = this.rec2; this.rec2 = null
      if (!r) return
      if (send) { const p = this.revise(rev, r, began ?? this.d.now()); this.revising = p; void p.finally(() => { if (this.revising === p) this.revising = null }) }
      else { r.cancel(); if (rev === this.rev && this.v.state === 'thinking') void this.listenWhileThinking(rev) } // a long wait: keep listening
    }
    try {
      const r = await this.d.record(() => end(true), (v) => {
        if (rev !== this.rev) return
        if (v > 0.08) { this.revLoud = this.d.now(); began ??= this.revLoud }
        const verdict = watch(v, this.d.now() - from)
        if (verdict !== 'wait') end(verdict === 'send')
      })
      if (rev !== this.rev || this.rec2 || this.closed) { r.cancel(); return }
      this.rec2 = r
    } catch { /* no second microphone: the turn goes on as it was */ }
  }

  /** Something was said while George worked (or just as he began to answer). Every late or repeated one is rejected here; nothing it triggers can reverse what already ran. */
  private async revise(rev: number, r: Recorder, began: number): Promise<void> {
    let words = ''
    try { const audio = await r.stop(); if (audio) words = (await this.d.hear(audio)).trim() } catch { /* not understood: ignored */ }
    if (rev !== this.rev || this.closed) return // the turn was replaced, stopped or paused while this was being heard
    const again = () => { if (rev === this.rev && this.v.state === 'thinking') void this.listenWhileThinking(rev) }
    if (!words) { again(); return }
    const now = this.d.now()
    if (norm(words) === this.lastRevision.text && now - this.lastRevision.at < 3000) { again(); return } // the same words heard twice
    this.lastRevision = { text: norm(words), at: now }
    if (this.v.state === 'speaking') { // too late to change the request: it is a new turn (and George's own voice is not taken for the person)
      if (isEcho(words, `${this.v.reply} ${this.last?.text ?? ''}`)) return
      // Begun while George was still thinking: asked once this answer is done, as it would have been had the answer come a moment later.
      if (began <= this.answeredAt && !CANCEL.test(words) && commandOf(words) !== 'stop') { this.queued = this.queued ? `${this.queued}. ${words}` : words; return }
      this.drop(); await this.onWords(words); return
    }
    if (this.v.state !== 'thinking') return
    if (CANCEL.test(words) || commandOf(words) === 'stop') {
      this.drop(); this.set({ state: 'paused', problem: 'Cancelled. If anything was already prepared it is waiting in the chat, for you to confirm or discard.', level: 0 }); return
    }
    if (CORRECTION.test(words) && this.inflight) {
      const merged = `${this.inflight.replace(/[.\s]+$/, '')}. ${words}`
      this.abort.abort(); this.abort = new AbortController(); this.queue.interrupt()
      this.set({ reply: '' })
      await this.onWords(merged); return // a new revision: the old answer, if it arrives, is never shown, spoken or applied
    }
    this.queued = this.queued ? `${this.queued}. ${words}` : words // a different question: asked as soon as this answer is done
    again()
  }

  private finishedNow(): void { const go = this.pendingAfter; this.pendingAfter = null; go?.() }
  private finished(o: Outcome, turn: number): void {
    if (turn !== this.qTurn || this.closed) return
    this.playedOut = true
    if (this.deadline) { this.d.cancel(this.deadline); this.deadline = null }
    if (this.last) this.last.spokenUpTo = this.last.text.length
    if (o.heard.length === 0 && o.skipped.length > 0) { this.set({ problem: NO_VOICE_TEXT }); }
    this.finishedNow()
  }

  // ---- what the person can say to the session itself ----
  private async command(cmd: Exclude<Command, null>): Promise<void> {
    if (cmd === 'stop') { this.drop(); this.set({ state: 'paused', problem: '', level: 0 }); return }
    if (cmd === 'show') { this.drop(); this.d.onDone(); return }
    if (cmd === 'slower') { void this.again('I cannot change how fast I speak yet. Say show it instead, and I will put it on the screen.'); return }
    if (cmd === 'repeat' || cmd === 'rest') {
      const l = this.last
      if (!l) { this.set({ problem: 'There is nothing to repeat yet. Ask me something first.' }); void this.listen(); return }
      const rev = ++this.rev
      this.queue.interrupt()
      this.pendingAfter = () => { void this.listen() }
      if (cmd === 'repeat') this.speakSeparately(rev, l.text)
      else { this.set({ problem: '' }); this.speakSeparately(rev, 'That was all of it. The full answer is in the chat.') }
    }
  }
  private again(text: string): Promise<void> { const rev = ++this.rev; this.queue.interrupt(); this.pendingAfter = () => { void this.listen() }; this.speakSeparately(rev, text); return Promise.resolve() }

  // ---- talking over George ----
  /** Confirmed speech over George: stop the player, drop what is queued, ignore what is still on its way, and listen. */
  bargeIn(): void { if (this.v.state !== 'speaking') return; const heard = this.queue.heard(); void heard; void this.listen() }
  /** With talking over George switched on, the microphone listens while he speaks. Only a confirmed interruption acts; nothing heard meanwhile is kept or sent. */
  private watchBarge(rev: number): void {
    if (!this.v.barge || this.v.micMuted || this.rec || rev !== this.rev) return
    const watch = this.d.bargeWatcher(); const from = this.d.now()
    void this.d.record(() => undefined, (v) => { if (rev === this.rev && watch(v, this.d.now() - from)) this.bargeIn() }).then((r) => { if (rev !== this.rev || this.rec) r.cancel(); else this.rec = r }, () => undefined)
  }
  /** What George actually said aloud so far, apart from what was generated. */
  heardAloud(): string[] { return this.queue.heard() }
}
