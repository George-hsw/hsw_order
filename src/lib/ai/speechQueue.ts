// The spoken answer as it arrives. The server sends the answer, then its `speech` clips (after the `end` event: the stream stays open until the last clip),
// and a person can talk over George at any time. This queue is the one place that decides what may be played:
//  - clips play in order, whatever order they arrive in, and each piece at most once (a reconnect or duplicate final changes nothing);
//  - a clip from a superseded turn is dropped (a late event can never be heard);
//  - a clip with no audio, or one that will not play (blocked, failed), is spoken by the fallback voice in its place, in order;
//  - an interruption stops what is playing, empties what is waiting and invalidates everything still on its way;
//  - what was actually heard is kept apart from what was generated, so "repeat that" and a resumed answer know the difference.
// Pure logic with the player handed in, so it is tested without a browser. It makes no decision about what is true: it plays what it is given.

export interface SpeechPiece { type: 'speech'; index: number; of: number; line: string; piece: string; check: boolean; audio?: string }
export interface Player {
  /** Plays one clip (base64 mp3). Calls done when it has finished, failed if it could not play. Returns a stop function. */
  play(audio: string, done: () => void, failed: () => void): () => void
  /** Says the words in the device's own voice. Calls done when finished (also when there is no voice, so the queue never stalls). Returns a stop function. */
  say(words: string, done: () => void): () => void
  /** Silences everything this player is doing (clips and the device voice). */
  silence?(): void
}
export interface Outcome { heard: string[]; skipped: string[]; fallbacks: number; interrupted: boolean }

export class SpeechQueue {
  private turn = 0
  private next = 0
  private total = 0
  private waiting = new Map<number, SpeechPiece>()
  private seen = new Set<number>()
  private playing = false
  private stopCurrent: (() => void) | null = null
  private out: Outcome = { heard: [], skipped: [], fallbacks: 0, interrupted: false }
  private finishedTurn = -1

  constructor(private player: Player, private onFinished: (o: Outcome, turn: number) => void) {}

  /** A new question starts: everything from the last one is stopped and forgotten. Returns the turn number the answer's clips must carry. */
  begin(): number {
    this.reset()
    return ++this.turn
  }

  /** Called with each `speech` event. Ignored unless it belongs to the turn that is current. */
  push(turn: number, e: SpeechPiece): void {
    if (turn !== this.turn || this.finishedTurn === turn) return
    if (this.seen.has(e.index) || e.index < this.next) return // a duplicate: this piece has already been taken
    this.seen.add(e.index)
    this.total = Math.max(this.total, e.of)
    this.waiting.set(e.index, e)
    this.pump(turn)
  }

  /** Confirmed speech over George (or Stop): silence now, drop what is queued, and refuse whatever arrives late from this turn. */
  interrupt(): Outcome {
    const o = { ...this.out, interrupted: true }
    this.reset()
    this.turn++ // anything still on its way carries the old turn number and is ignored
    return o
  }

  /** What has been heard to the end so far (not what was generated). */
  heard(): string[] { return [...this.out.heard] }

  private reset() {
    this.stopCurrent?.()
    this.stopCurrent = null
    this.waiting.clear(); this.seen.clear()
    this.next = 0; this.total = 0; this.playing = false
    this.out = { heard: [], skipped: [], fallbacks: 0, interrupted: false }
    this.finishedTurn = -1
  }

  private pump(turn: number) {
    if (this.playing || turn !== this.turn) return
    const e = this.waiting.get(this.next)
    if (!e) return // the next piece in order has not arrived: later ones wait for it
    this.waiting.delete(this.next)
    this.playing = true
    const after = (heard: boolean) => {
      if (turn !== this.turn) return // interrupted while this was playing
      this.stopCurrent = null
      if (heard) this.out.heard.push(e.piece); else this.out.skipped.push(e.piece)
      this.playing = false
      this.next++
      if (this.total > 0 && this.next >= this.total) { this.finishedTurn = turn; this.onFinished({ ...this.out }, turn); return }
      this.pump(turn)
    }
    const fallback = () => { this.out.fallbacks++; this.stopCurrent = this.player.say(e.piece, () => after(true)) }
    if (!e.audio) { fallback(); return }
    this.stopCurrent = this.player.play(e.audio, () => after(true), () => { if (turn === this.turn) fallback() })
  }
}
