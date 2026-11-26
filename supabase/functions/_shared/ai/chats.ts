// Stored chats. What goes into a turn, and what a later question may remember from the earlier ones.
// The database function ai_session_append (migration 060) does the writing, as the caller, so the person's own Row Level Security applies.
import type { ChatEvent } from './types.ts'

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

export interface StoredTurn {
  q: string; a: string; agent: string; level: string
  /** The question as it was understood, when it was a follow-up ("this week?" stored with "how was my sales this week?"): what later follow-ups build on. */
  s?: string
  /** The answer was held back by a check: kept so the person sees what happened, never used as memory. */
  held: boolean
  photo: boolean
  sources: { n: number; label: string; as_of: string | null; rows: number; detail: string[] }[]
  at: string
}

/** The earlier questions a follow-up may use: the last three that were really answered. Questions only, never answers or data. */
export function memoryFrom(turns: unknown): string[] {
  if (!Array.isArray(turns)) return []
  return turns
    .filter((t): t is StoredTurn => !!t && typeof t === 'object' && typeof (t as StoredTurn).q === 'string' && !!(t as StoredTurn).a && (t as StoredTurn).held !== true)
    .slice(-3)
    .map((t) => (typeof t.s === 'string' && t.s ? t.s : t.q).slice(0, 300)) // the understood form keeps the subject through a long run of follow-ups
}

/** What the chat was last about: the agent that gave the latest real answer. A follow-up the words cannot place stays with it. */
export function lastAgentFrom(turns: unknown): string {
  if (!Array.isArray(turns)) return ''
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i] as StoredTurn | null
    if (t && typeof t === 'object' && !!t.a && t.held !== true && typeof t.agent === 'string' && t.agent) return t.agent
  }
  return ''
}

/** Watches one request's events and produces the turn to store, or null when there is nothing worth storing. */
export class TurnRecorder {
  private a = ''; private agent = ''; private level = ''; private held = false; private blocked = false
  private sources: StoredTurn['sources'] = []
  /** Set by the orchestrator when the question was a follow-up and was understood as something fuller. */
  understood = ''
  constructor(private now: () => string = () => new Date().toISOString()) {}
  feed(e: ChatEvent): void {
    if (e.type === 'start' && e.agent) this.agent = e.agent
    else if (e.type === 'token') this.a = this.a ? `${this.a} ${e.text}` : e.text
    else if (e.type === 'sources') this.sources = e.items.slice(0, 10).map((s) => ({ n: s.n, label: s.label.slice(0, 120), as_of: s.as_of, rows: s.rows, detail: s.detail.slice(0, 5).map((d) => d.slice(0, 120)) }))
    else if (e.type === 'confidence') this.level = e.level
    else if (e.type === 'guardrail_block') { if (e.layer === 'output') this.held = true; else this.blocked = true }
    else if (e.type === 'breakpoint' || e.type === 'error') this.blocked = true
  }
  /**
   * Nothing is stored when the question was refused or failed: a refused question may hold personal details (that is why it was refused),
   * and a failure has no answer. A held-back answer is stored, marked, so the history matches what the person saw.
   */
  turn(question: string, photo: boolean): StoredTurn | null {
    if (!this.a || this.blocked) return null
    return { ...(this.understood && this.understood !== question ? { s: this.understood.slice(0, 300) } : {}), q: question.slice(0, 500), a: this.a.slice(0, 3000), agent: this.agent, level: this.level, held: this.held, photo, sources: this.sources, at: this.now() }
  }
}
