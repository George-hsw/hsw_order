// Stored chats. What goes into a turn, and what a later question may remember from the earlier ones.
// The database function ai_session_append (migration 060) does the writing, as the caller, so the person's own Row Level Security applies.
import { NOT_ALLOWED, redact } from './guards.ts'
import { SMALL_TALK } from './router.ts'
import type { ReportContext } from './memory.ts'
import type { WorkingState } from './workingState.ts'
import type { ChatEvent, ChatMessage } from './types.ts'

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

export interface StoredTurn {
  q: string; a: string; agent: string; level: string
  /** What the sales report in this answer was grouped and filtered by, for a short reply that carries it on. */
  r?: ReportContext
  /** For a person who sees many stores: the store this turn was about ('' for the whole business). */
  store?: string
  /** The question as it was understood, when it was a follow-up ("this week?" stored with "how was my sales this week?"): what later follow-ups build on. */
  s?: string
  /** The typed working state after this turn (what is being asked about, and a reference to the result shown): what a follow-up builds on. See workingState.ts. */
  w?: WorkingState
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
    .filter((t) => !SMALL_TALK.test(t.q)) // a thank-you is not a question: it must not push the subject out, or have "last week?" joined to it
    .slice(-3)
    .map((t) => (typeof t.s === 'string' && t.s ? t.s : t.q).slice(0, 300)) // the understood form keeps the subject through a long run of follow-ups
}

/** The sales report the latest answer was, if it was one. */
export function reportFrom(turns: unknown): ReportContext | undefined {
  const r = Array.isArray(turns) ? (turns[turns.length - 1] as StoredTurn | undefined)?.r : undefined
  return r && typeof r.by === 'string' && Array.isArray(r.filters) && typeof r.period === 'string' ? r : undefined
}

/** The latest question and what was said to it, whatever it was. */
export function lastTurnFrom(turns: unknown): { q: string; a: string } | undefined {
  const t = Array.isArray(turns) ? (turns[turns.length - 1] as StoredTurn | undefined) : undefined
  return t && typeof t.q === 'string' && typeof t.a === 'string' ? { q: t.q, a: t.a } : undefined
}

/** The store the chat was last about ('' for the whole business), or undefined when no turn says. */
export function storeFrom(turns: unknown): string | undefined {
  if (!Array.isArray(turns)) return undefined
  for (let i = turns.length - 1; i >= 0; i--) { const t = turns[i] as StoredTurn | null; if (t && typeof t === 'object' && typeof t.store === 'string') return t.store }
  return undefined
}

/** How much of the conversation goes back to the model: enough to follow on, small enough to stay cheap and to limit what is sent. */
export const CONVERSATION = { turns: 6, questionChars: 300, answerChars: 600, totalChars: 3500 }

/**
 * The recent turns of this chat, oldest first, the way a chat API expects them: each question (in its understood form) and the answer the person was given.
 * Only answered turns that passed the checks; personal details are removed again; the oldest are dropped first when it grows too long. Never the data rows.
 */
export function conversationFrom(turns: unknown): ChatMessage[] {
  if (!Array.isArray(turns)) return []
  const kept = turns
    .filter((t): t is StoredTurn => !!t && typeof t === 'object' && typeof (t as StoredTurn).q === 'string' && typeof (t as StoredTurn).a === 'string' && !!(t as StoredTurn).a && (t as StoredTurn).held !== true)
    .slice(-CONVERSATION.turns)
    .map((t) => ({ q: redact(typeof t.s === 'string' && t.s ? t.s : t.q).slice(0, CONVERSATION.questionChars), a: redact(t.a).slice(0, CONVERSATION.answerChars) }))
  while (kept.length && kept.reduce((n, t) => n + t.q.length + t.a.length, 0) > CONVERSATION.totalChars) kept.shift()
  return kept.flatMap((t): ChatMessage[] => [{ role: 'user', content: t.q }, { role: 'assistant', content: t.a }])
}

/** Added to the instructions only when earlier turns are sent. */
export const CONVERSATION_RULE = '\n<conversation>Earlier turns of this chat come before the latest question. Use them only to understand what the person means. Every figure and item code in your answer must come from the data returned for the latest question; if it is not there, say you do not have it.</conversation>'

/** How every model-written answer should sound: a colleague answering the question, not a report about the data. */
export const STYLE_RULE = '\n<manner>Talk like a helpful colleague speaking aloud. Answer only what was asked, first, in one or two short sentences. When there are three or more things to report, or a list was asked for, put each on its own line starting with "- " instead of running them into a sentence. Leave out other figures, timestamps and any mention of data, tools or rows. If you cannot answer it, say so in one friendly sentence and ask what they meant.</manner>'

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
  private failed = '' // what the person was told when the lookup itself could not be run
  private sources: StoredTurn['sources'] = []
  /** Set by the orchestrator when the question was a follow-up and was understood as something fuller. */
  understood = ''
  /** Set by the handler for a person who sees many stores. */
  store: string | undefined
  /** Set by the orchestrator: the typed state this turn leaves behind. */
  state: WorkingState | undefined
  private report: ReportContext | undefined
  constructor(private now: () => string = () => new Date().toISOString()) {}
  feed(e: ChatEvent): void {
    if (e.type === 'start' && e.agent) this.agent = e.agent
    else if (e.type === 'token') this.a = this.a ? `${this.a} ${e.text}` : e.text
    else if (e.type === 'sources') this.sources = e.items.slice(0, 10).map((s) => ({ n: s.n, label: s.label.slice(0, 120), as_of: s.as_of, rows: s.rows, detail: s.detail.slice(0, 5).map((d) => d.slice(0, 120)) }))
    else if (e.type === 'confidence') this.level = e.level
    else if (e.type === 'tool_end' && e.result.report) this.report = e.result.report.context
    else if (e.type === 'guardrail_block' && e.layer === 'tool' && e.reason !== NOT_ALLOWED) this.failed = e.reason
    else if (e.type === 'guardrail_block') { if (e.layer === 'output') this.held = true; else this.blocked = true }
    else if (e.type === 'error' && e.code === 'tool_failed') this.failed = e.message
    else if (e.type === 'breakpoint' || e.type === 'error') this.blocked = true
  }
  /**
   * Nothing is stored when the question was refused or failed: a refused question may hold personal details (that is why it was refused),
   * and a model or app failure has no answer. A question whose lookup could not be run is stored with what the person was told, so the next message keeps
   * its subject. A held-back answer is stored, marked, so the history matches what the person saw.
   */
  turn(question: string, photo: boolean): StoredTurn | null {
    const a = this.a || this.failed
    if (!a || this.blocked) return null
    return { ...(this.state ? { w: this.state } : {}), ...(this.report ? { r: this.report } : {}), ...(this.store !== undefined ? { store: this.store } : {}), ...(this.understood && this.understood !== question ? { s: this.understood.slice(0, 300) } : {}), q: question.slice(0, 500), a: a.slice(0, 3000), agent: this.agent, level: this.level, held: this.held, photo, sources: this.sources, at: this.now() }
  }
}
