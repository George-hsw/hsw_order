// The nine-step request path. Security checks (input, policy, tool, output) run in code, never in the model.
// One agent per request. Agents never call each other. v1 is read-only: no tool here writes.
import { callModel } from './gateway.ts'
import { aiError, errorDetail, errorEvent, providerError } from './errors.ts'
import { CONVERSATION_RULE, STYLE_RULE } from './chats.ts'
import { notesBlock } from './memory.ts'
import type { GatewayOpts } from './gateway.ts'
import { looksLikeFollowUp, resolveFollowUp } from './followup.ts'
import { cautionFor } from './quotes.ts'
import { NOT_ALLOWED, SAFE_FALLBACK, checkInput, checkOutput, checkToolArgs, cleanAnswer, mentionsOtherStore, stripCosts } from './guards.ts'
import type { ToolDef } from './guards.ts'
import { niceDate } from './calendar.ts'
import { MAX_AGE_MS, breakpoint, canUseAgent, canUseTool, checkCaps, costUsd, isFresh } from './policy.ts'
import type { Caps, RateLimiter, Usage } from './policy.ts'
import { genericSummary } from './generic.ts'
import { semanticPlan } from './semantic.ts'
import { matchCapability } from './matcher.ts'
import { comparePlan, requestFromConstraints } from './request.ts'
import { askAbout, candidateTerms, readAs, resolveTerms, rewrite as rewriteTerm } from './entities.ts'
import type { Lookup } from './entities.ts'
import { metricOnly } from './metrics.ts'
import { strategyFrom } from './purchasing.ts'
import { objectivesLead, outcomeOf, prerequisiteMet, splitObjectives, statusLines } from './objectives.ts'
import type { ObjectiveEvent, Objectives, Outcome } from './objectives.ts'
import { UNCLEAR, keywordRoute, route, splitQuestion } from './router.ts'
import { WHICH_VENDOR, unclearFor } from './clarify.ts'
import { expandShorthand, stripPleasantries } from './lingo.ts'
import { resolveReference } from './reference.ts'
import { carry } from './carry.ts'
const stripPleasantriesAndShorthand = (m: string) => expandShorthand(stripPleasantries(m))
import { OTHER_STORES, knownLimit } from './limits.ts'
import { CANNOT_ANSWER, USE_CASES, forItem, saysItCannot, structure } from './catalogue.ts'
import type { AgentName, AgentRow, ChatEvent, ChatMessage, Session, ToolResult, ToolSpec } from './types.ts'
import { activeAgent } from './control.ts'
import { forModel } from './minimise.ts'
import { understand } from './understand.ts'
import type { Step } from './understand.ts'
import { modelPlan, rulePlan } from './plan.ts'
import type { Plan } from './plan.ts'
import { ABSTAIN_TEXT, DEFAULT_MIN_CONFIDENCE, abstains, score } from './confidence.ts'
import type { Signals } from './confidence.ts'
import { Recorder, summarise } from './trace.ts'
import type { TraceRecord } from './trace.ts'
import { TOOL_TTL_S, parseResult, planKey, storeVersion, toolKey } from './cache.ts'
import type { Cache } from './cache.ts'
import { pickTier } from './tier.ts'
import { MAX_REF_CODES, refFrom, STATE_VERSION } from './workingState.ts'
import type { WorkingState } from './workingState.ts'
import { apply as applyOpen, draftObjective, keptNote, live as openLive, open as openReq, patches as patchesOpen, readDelta as readOpenDelta, sentence as openSentence, type OpenRequest } from './pending.ts'
import { TYPED_AGENT, checkPlan, gateEvidence, clarifyText, typedPlan, unavailableText, extractConstraints, filteredSalesArgs, foldConstraints, isPatch, swapRange, limitText, filtersLabel } from './constraints.ts'
import type { Constraints } from './constraints.ts'
import { buildSources } from './sources.ts'
import type { Used } from './sources.ts'

export interface Tool {
  def: ToolDef
  spec: ToolSpec
  freshness: keyof typeof MAX_AGE_MS
  /** Runs as the caller (their JWT), so row-level security applies again here. */
  run: (args: Record<string, unknown>, s: Session) => Promise<ToolResult>
  /** Plain-language answer built by code from the data. A tool with one means simple lookups need no cloud model at all. */
  template?: (r: ToolResult, question: string) => string
  /** Always narrate from the template, even when a small model chose the tool: the answer is fully worked out by code. */
  templateOnly?: boolean
  /** What to say, with no model call, when the tool finds nothing. Stops a model answering from memory when there is no evidence. */
  whenEmpty?: string
  /** Never served from or stored in the cache: the tool does something each time (a draft is saved), or must always be live. */
  noCache?: boolean
  /** What it can do with no store: 'sales' totals sales the person may read, 'all' totals the business for an admin, 'none' never needed a store. Unset: needs one store. */
  whole?: 'sales' | 'all' | 'none'
  /** True when these arguments need one store even though the tool can total (one item's stock can be added up; a lowest-stock list cannot). */
  needsStore?: (args: Record<string, unknown>) => boolean
  /** The item restrictions this tool applies itself, in the database. A tool without it cannot answer a question that restricts the items (constraints.ts). */
  filters?: readonly ('prefix' | 'description')[]
}

export const WHICH_STORE = 'Which store? That one is worked out one store at a time, so ask again with the store’s name.'

export interface AuditRow { traceId: string; agent: string; tool: string; outcome: 'ok' | 'denied' | 'blocked' | 'error'; rowCount?: number; tokensIn?: number; tokensOut?: number; costUsd?: number; detail?: Record<string, unknown> }

export interface Deps {
  gateway: GatewayOpts
  agents: AgentRow[]
  tools: Record<string, Tool>
  prompt: (agent: AgentRow) => string
  audit: (row: AuditRow) => Promise<void> | void
  usage: () => Promise<Usage> | Usage
  caps: Caps
  rate: RateLimiter
  /** Optional. Repeated lookups and plan decisions are reused; see cache.ts for why this is safe. */
  cache?: Cache
  /** The store's data version from the database (newest sync or upload). Part of every cache key, so new data is never hidden by old entries. */
  dataVersion?: string
  /** Called for every answer that passed the output check and was written by a model (template answers are code, nothing to judge). */
  onAnswer?: (a: { traceId: string; agent: string; question: string; answer: string; evidence: ToolResult[]; model: string }) => void
  otherStores: string[]
  /** Earlier questions of this chat (oldest first), read from the person's own stored chat by the handler. Never from the request. */
  history?: string[]
  /** The recent turns of this chat (questions and the answers given), oldest first, for the model that writes the answer. */
  past?: ChatMessage[]
  /** The agent that answered last in this chat: a follow-up the words cannot place stays with it. */
  lastAgent?: AgentName | null
  /** Every request is first rewritten as a clear question (a small-model call), not only follow-ups. The handler turns this on. */
  rewrite?: boolean
  /** A model reads the message with the conversation first and chooses the lookup (understand.ts). Off, or on any problem, the question is matched by rules. */
  understand?: boolean
  /** What a typed word means in the person's own authorised stock (entities.ts). Absent: the older way (ask, or leave the word to the rules). */
  resolve?: Lookup
  /** Which way the request is read: A rules only, B model-assisted reading (understand), C structured semantic planning (a validated BusinessRequest). */
  planner?: 'A' | 'B' | 'C'
  channel?: 'text' | 'voice'
  /** What the person asked George to keep in mind across chats (memory.ts): background for the models, never a source of a figure. */
  notes?: string[]
  /** A step already understood (the second half of a two-part message). */
  preset?: Step
  /** A question to send back before anything runs (the store meant is unclear). */
  askFirst?: string
  /** Told the fuller question a follow-up was understood as, so the chat can remember it. */
  onUnderstood?: (question: string) => void
  /** The agent for the screen the person is on (a hint for routing only). Checked by the handler against the real agent names. */
  pageAgent?: AgentName
  /** The vendor chosen on that screen, checked by the handler. A draft order that names no vendor is for this one. */
  screenVendor?: string
  /** Typed planning for restricted item questions (constraints.ts). Off: the restriction is still read and every plan is still checked against it, so a question that cannot be answered as asked is refused, never answered broader. */
  typedPlan?: boolean
  /** The typed working state this chat left behind (from the person's own stored chat), and where to put the one this question leaves. */
  state?: WorkingState
  onState?: (w: WorkingState) => void
  /** The saved chat this request belongs to, for the trace. */
  conversationId?: string
  rowThreshold?: number
  stepThrough?: boolean
  now?: () => number
  traceId?: () => string
  /** Called once per request, whatever happened, with the summary and timed steps. Best effort: never affects the answer. */
  trace?: (t: TraceRecord, startedAt: number) => void | Promise<void>
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('tool timeout')), ms) })]).finally(() => clearTimeout(t))
}

type Left = { part?: string; step?: Step; objs?: Objectives }

export async function* runChat(message: string, s: Session, d: Deps): AsyncGenerator<ChatEvent> {
  const now = d.now ?? Date.now
  const t0 = now()
  const traceId = (d.traceId ?? (() => crypto.randomUUID()))()
  const rec = new Recorder(now, t0)
  if (d.conversationId) rec.meta.conversation_id = d.conversationId
  const events: ChatEvent[] = []
  try {
    const left: Left = {} // the second half of a two-part question (or the later objectives of a compound request), said after the first is answered
    let latest = d.state // the chat's working state after the most recent part, so a later part builds on what an earlier one produced
    const dd: Deps = { ...d, onState: (w) => { latest = w; d.onState?.(w) } }
    let first: Extract<ChatEvent, { type: 'end' }> | undefined
    for await (const e of runChatInner(message, s, dd, now, t0, traceId, rec, left)) {
      if (e.type === 'end' && (left.part || left.objs)) { first = e; continue } // the answer is not over: the second part follows
      if (e.type === 'token' && rec.firstAnswerMs === undefined) rec.firstAnswerMs = now() - t0
      events.push(e); yield e
    }
    // The second objective runs even when the first was stopped (denied, blocked or unavailable): they are independent, and each says its own outcome.
    if ((left.part || left.objs) && !first) first = { type: 'end', traceId, tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: now() - t0, model: '', degraded: false }
    if (first && left.objs) { for await (const e of runObjectives(left.objs, first, events, () => latest)) { events.push(e); yield e } }
    else if (first && left.part) for await (const e of secondPart(left.part, first, left.step)) { events.push(e); yield e }
  } finally {
    // The summary is written however the request ended (answer, refusal, error, or the client going away).
    try { await d.trace?.(summarise(traceId, message, events, rec, now() - t0), t0) } catch { /* observability must never break an answer */ }
  }

  /**
   * The later objectives of a compound request, in order. Each is its own question with every check a question gets, run on the chat's state as the part before left it. An objective
   * that needs an earlier one (a reminder about "the draft", a budgeted draft from a list) runs only if that one actually produced what it needs; otherwise it is said, in plain words,
   * not to have been prepared. A closing status says what happened to each, so nothing reads as done that is not.
   */
  async function* runObjectives(o: Objectives, first: Extract<ChatEvent, { type: 'end' }>, soFar: ChatEvent[], state: () => WorkingState | undefined): AsyncGenerator<ChatEvent> {
    const results: { outcome: Outcome | 'skipped'; prepared?: boolean }[] = [outcomeOf(soFar as ObjectiveEvent[])]
    let end = first
    for (let i = 1; i < o.parts.length; i++) {
      const p = o.parts[i]
      if (p.dependsOn !== undefined) {
        const prior = results[p.dependsOn]
        const need = o.parts[p.dependsOn].kind === 'read' ? 'read' : 'draft'
        if (!prior || prior.outcome === 'skipped' || !prerequisiteMet(need, { outcome: prior.outcome, prepared: !!prior.prepared })) { results.push({ outcome: 'skipped' }); yield { type: 'token', text: `\n\nI have not prepared ${p.kind === 'reminder' ? 'the reminder' : 'that step'}, because it depends on ${need === 'read' ? 'the check' : 'a draft'} that was not prepared.` }; continue }
      }
      yield { type: 'token', text: '\n\n' }
      const seenEvents: ChatEvent[] = []
      for await (const e of runChatInner(p.text, s, { ...d, state: p.kind === 'read' && p.dependsOn === undefined ? undefined : state(), onState: (w) => d.onState?.(w), history: [], past: [], rewrite: false, understand: false, planner: 'A', preset: p.step, askFirst: undefined, onUnderstood: undefined }, now, now(), traceId, rec, {})) {
        seenEvents.push(e)
        if (e.type === 'end') end = { ...e, tokensIn: end.tokensIn + e.tokensIn, tokensOut: end.tokensOut + e.tokensOut, costUsd: end.costUsd + e.costUsd, latencyMs: now() - t0, degraded: end.degraded || e.degraded }
        else if (e.type === 'guardrail_block') yield { type: 'token', text: e.reason } // a stop is said in its own plain words, never swallowed
        else if (e.type === 'token' || e.type === 'tool_start' || e.type === 'tool_end') yield e
      }
      results.push(outcomeOf(seenEvents as ObjectiveEvent[]))
    }
    yield { type: 'token', text: `\n\nWhere that leaves each request:\n${statusLines(o, results)}` }
    yield end
  }

  /**
   * The second half of a two-part question, answered as its own question with every check a question gets. Its words, and anything it prepared, join the first
   * answer. Its sources and confidence are left off, so the ones shown stay true to what they sit under. If it cannot be answered, the person is told which part.
   */
  async function* secondPart(part: string, first: Extract<ChatEvent, { type: 'end' }>, step?: Step): AsyncGenerator<ChatEvent> {
    let said = false, end = first
    yield { type: 'token', text: '\n\n' }
    for await (const e of runChatInner(part, s, { ...d, history: [], past: [], rewrite: false, understand: false, preset: step, askFirst: undefined, onUnderstood: undefined }, now, now(), traceId, rec, {})) {
      if (e.type === 'token') said = true
      if (e.type === 'end') end = { ...e, tokensIn: first.tokensIn + e.tokensIn, tokensOut: first.tokensOut + e.tokensOut, costUsd: first.costUsd + e.costUsd, latencyMs: now() - t0, degraded: first.degraded || e.degraded }
      else if (e.type === 'token' || e.type === 'tool_start' || e.type === 'tool_end') yield e
    }
    if (!said) yield { type: 'token', text: `I could not answer “${part}” here. Send it on its own.` }
    yield end
  }
}

/** A reminder or a note-to-self names items without asking about them: nothing in it is looked up. */
/** The dollar amount in the words: the LAST one when the person corrected themselves ("within $5,000. Actually make that $2,000"), else the first. */
function lastAmount(message: string): RegExpMatchArray | null {
  const all = [...message.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g)]
  if (all.length < 2) return all[0] ?? null
  return /\b(?:actually|make (?:that|it)|instead|i mean|change (?:that|it) to|sorry)\b/i.test(message) ? all[all.length - 1] : all[0]
}

/** The person wants a draft for each supplier, not one for one supplier. */
const MANY_SUPPLIERS = /\b(?:drafts|orders)\b[^.?]*\b(?:suppliers|vendors|each|every|all)\b|\b(?:each|every|all|several|different)\s+(?:supplier|vendor)s?\b|\bacross\s+(?:the\s+|my\s+|all\s+)?(?:suppliers|vendors)\b|\bper\s+(?:supplier|vendor)\b|\bsuppliers['’]?\s+drafts\b/i

/** The way of serving a budget the person named, as tool arguments (none when they named none). */
const strategyArgs = (m: string): Record<string, string> => { const x = strategyFrom(m); return x ? { strategy: x.strategy, ...(x.priority ? { priority: x.priority } : {}) } : {} }

const reminding0 = (m: string) => /\bremind me\b|\b(?:set|add|create|make)\s+(?:me\s+)?(?:a\s+|an\s+)?reminder\b/i.test(m)

/** Asking across stores ("which store sold more", "by store", "both stores", "compare ... stores"). */
const STORE_COMPARE = /\b(?:which|what)\s+stores?\b|\bby\s+stores?\b|\bboth\s+stores\b|\beach\s+store\b|\bstore\s+(?:by|vs|versus)\s+store\b|\b(?:compare|versus|vs)\b[^.?]*\bstores?\b|\bacross\s+(?:the\s+|my\s+|all\s+)?stores\b/i
const STORES_OVERVIEW = /\bhow\s+(?:are|is)\s+(?:the|my|our|all(?:\s+the|\s+my|\s+our)?)\s+stores?\s+(?:going|doing|tracking|travelling|performing|looking)\b|\b(?:view|picture|overview|snapshot)\s+(?:across|of)\s+(?:all\s+)?(?:my|the|our|all)\s+stores\b|\bwhole business(?:\s+(?:picture|view|overview))?\b|\bbusiness picture\b|\bwhich stores?\b[^.?]*\bneeds?\b[^.?]*\b(?:help|attention)\b/i
const STALE_WHAT: Record<string, string> = { sales: 'sales', stock: 'stock figures', orders: 'order figures' }

async function* runChatInner(message: string, s: Session, d: Deps, now: () => number, t0: number, traceId: string, rec: Recorder, left: Left): AsyncGenerator<ChatEvent> {
  let tokensIn = 0, tokensOut = 0, cost = 0, modelUsed = ''
  message = stripPleasantriesAndShorthand(message) // "wat did we sell last wk": shorthand settled before any rule or model reads it
  // "that one", "the second one": the item the chat's last answer showed, written into the question by code (or asked about when it is not clear which).
  const lastArgs = d.state?.p?.args
  const focus = typeof lastArgs?.item_code === 'string' ? lastArgs.item_code : typeof lastArgs?.codes === 'string' && !lastArgs.codes.includes(',') ? lastArgs.codes : undefined
  const pointed = d.preset ? null : resolveReference(message, d.state?.ref?.codes, focus)
  if (pointed && 'ask' in pointed) { rec.meta.plan_by = 'clarify'; yield { type: 'token', text: pointed.ask }; yield end(); return }
  if (pointed) message = pointed.text
  // "and the second one": nothing asked but the item, so the last lookup runs again for it (the same question about the next item).
  const elliptic = pointed && message.replace(pointed.code, '').replace(/\b(?:and|what about|how about|what of|same for|for|also|then|ok|okay|now)\b|[?.!,]/gi, '').trim() === '' ? pointed.code : undefined
  // The draft request this chat has open (pending.ts): a bare supplier answers the question just asked, "make it $1,500" changes only the budget, "exclude anything already on order" adds
  // only that. Every other field the person said stays. A message about something else drops it, and it expires, so an old request never leaks into an unrelated question.
  let openNext: OpenRequest | undefined
  let openHandled = false
  let openPlan: { tool: string; args: Record<string, string | number> } | undefined
  const open0 = d.preset ? undefined : openLive(d.state?.open, now()) ? d.state!.open : undefined
  if (open0) {
    const dl = readOpenDelta(message, open0.needs)
    if (patchesOpen(message, dl)) {
      if (dl.vendor && open0.needs === 'vendor' && d.resolve) {
        const t = await d.resolve(dl.vendor)
        if (t && t.n_vendor === 0) {
          const what = t.n_exact + t.n_prefix > 0 ? `${dl.vendor} is an item code in your stock, not a supplier.` : `I could not find a supplier ${dl.vendor} in your stock.`
          rec.meta.plan_by = 'clarify'; openNext = open0
          d.onState?.({ ...(d.state as WorkingState), open: open0, at: new Date(now()).toISOString() })
          yield { type: 'token', text: `${what} Which supplier is the draft for? ${keptNote(open0)}`.trim() }; yield end(); return
        }
      }
      const next = applyOpen(open0, dl, now())
      openNext = next
      if (next.needs) { rec.meta.plan_by = 'clarify'; d.onState?.({ ...(d.state as WorkingState), open: next, at: new Date(now()).toISOString() }); yield { type: 'token', text: `Which supplier is the draft for? Give me its vendor number. ${keptNote(next)}`.trim() }; yield end(); return }
      message = openSentence(next); openHandled = true; rec.meta.plan_by = 'carry'
      // the draft is planned from the typed request itself, not by reading its sentence back, so an exclusion or a period in it can never turn it into a stock list
      const ob = next.objective, vendor = ob.selectors.find((x) => x.kind === 'vendor')!.value
      openPlan = { tool: 'reorder_for_items', args: { vendor_no: vendor, draft: 1, ...(ob.budgetCents ? { budget: ob.budgetCents / 100 } : {}), ...(ob.exclusions.includes('on_order') ? { exclude_on_order: 1 } : {}), ...(ob.period ? { weeks: ob.period.weeks } : {}) } }
    }
  }
  // A short follow-up made whole from what this chat already holds (its last lookup, last question and last reply): a quote's number, a vendor, a store, a reminder's time.
  // The rewritten question goes through every check below exactly as if it had been typed.
  const lastReply = [...(d.past ?? [])].reverse().find((m) => m.role === 'assistant')?.content
  const carried = d.preset || openHandled ? null : carry(message, { state: d.state, history: d.history ?? [], lastReply, storeNames: s.stores?.map((x) => x.name) ?? [], now: now() })
  if (carried && 'say' in carried) { rec.meta.plan_by = 'carry'; yield { type: 'token', text: carried.say }; yield end(); return }
  if (carried) { message = carried.text; rec.meta.plan_by = 'carry' }
  // A question George asked back and has not had answered (which range a word means) stays open. "Yes, the code" settles it and the original question runs with the choice written in;
  // a follow-up that names no range of its own ("on hand?", "any on order") is told the choice is still open, and is never answered store-wide or for a guessed range.
  const pend = d.preset ? null : d.state?.pend
  if (pend) {
    const ownNow = extractConstraints(message)
    const words = message.trim().split(/\s+/).filter(Boolean).length
    const settles = words <= 8 && /\b(?:yes|yeah|yep|yup|the code|a code|prefix|starts? with|starting with|begins? with|beginning with)\b/i.test(message)
    if (settles) { message = pend.q.replace(new RegExp(`\\b${pend.word.replace(/[.*+?^${}()|[\]\\]/g, (ch) => `\\${ch}`)}\\b`, 'i'), `items starting with ${pend.word.toUpperCase()}`); rec.meta.plan_by = 'carry' }
    // The answer is a range of its own ("just ELF001, both stores"): it takes the place of the word that was unclear, and everything else that was asked (period, comparison) stays.
    else if (words <= 8 && ownNow.exactCodes.length === 1 && !ownNow.ambiguous.length && !ownNow.unsupported.length) { message = pend.q.replace(new RegExp(`\\b${pend.word.replace(/[.*+?^${}()|[\]\\]/g, (ch) => `\\${ch}`)}\\b`, 'i'), ownNow.exactCodes[0]); rec.meta.plan_by = 'carry' }
    else if (!ownNow.items.length && !ownNow.ambiguous.length && !ownNow.exactCodes.length && words <= 10 && (looksLikeFollowUp(message) || /\b(?:on hand|on order|stock|sales?|sold|cover|units?|revenue|how many|how much)\b/i.test(message))) {
      rec.meta.plan_by = 'clarify'; d.onState?.(d.state!)
      yield { type: 'token', text: `Before I can answer that, I still need to know which range you mean. ${clarifyText(pend.word)}` }; yield end(); return
    }
  }
  // Words typed in the person's own way ("elf", "X1", "the XELF one") are looked up in their authorised stock before anything is guessed or asked: one clear reading is used and
  // said in one line, readings that differ get one targeted question, and a word that matches nothing is said plainly. A weak candidate (a lowercase word) is only used when it matches.
  let readNote = ''
  if (d.resolve && !d.preset && !reminding0(message)) {
    const ex = extractConstraints(message)
    const tried = ex.items.length || ex.exactCodes.length ? [] : candidateTerms(message, ex.ambiguous)
    if (tried.length) {
      const found = await resolveTerms(tried, d.resolve)
      rec.span('plan', now(), { by: 'resolved', entities: found.map((f) => `${f.term}:${f.kind}`).join(',') }) // what each word was read as, kept with the trace
      const blocker = found.find((f) => f.strong && (f.kind === 'ambiguous' || f.kind === 'none'))
      if (blocker) { rec.meta.plan_by = 'clarify'; yield { type: 'token', text: askAbout(blocker) }; yield end(); return }
      const notes: string[] = []
      for (const f of found) { if (f.kind === 'ambiguous' || f.kind === 'none') continue; const re = rewriteTerm(message, f); if (re) { message = re; notes.push(readAs(f)) } }
      if (notes.length) { readNote = notes.join(' '); rec.meta.plan_by = 'resolved' }
    }
  }
  // The audit keeps the exact technical reason. The person is only ever shown plain words: a permission message for anything outside their access,
  // and nothing about how a check works.
  const shownReason = (layer: string, reason: string) =>
    layer === 'policy' || reason === 'store not allowed' ? NOT_ALLOWED
      : layer === 'output' ? 'I could not check that answer against your data, so I am not showing it.'
      : layer === 'tool' && !/^(That data is out of date|Too many tool calls)/.test(reason) ? 'I could not run that lookup. Try asking in a different way.'
      : reason
  const block = async (layer: 'input' | 'policy' | 'tool' | 'output' | 'rate', reason: string, agent = '', tool = '') => {
    await d.audit({ traceId, agent, tool, outcome: layer === 'policy' || layer === 'rate' ? 'denied' : 'blocked', detail: { layer, reason } })
    return { type: 'guardrail_block', layer, reason: shownReason(layer, reason) } as ChatEvent
  }

  /** A stop with its own plain words: the technical reason is audited; the person (and the voice) get only the specific message, as the block reason. */
  const stopWith = async (reason: string, text: string, agent = '', tool = ''): Promise<ChatEvent> => { await d.audit({ traceId, agent, tool, outcome: 'blocked', detail: { layer: 'tool', reason } }); return { type: 'guardrail_block', layer: 'tool', reason: text } }

  // 2 start
  yield { type: 'start', traceId }
  // rate + caps
  if (!d.rate.allow(s.userId)) { yield await block('rate', 'Too many requests. Wait a moment and try again.'); return }
  const cap = checkCaps({ ...(await d.usage()), request: 0 }, d.caps)
  if (!cap.ok) { yield await block('rate', cap.reason!); return }
  // 3 input guardrails
  const inV = checkInput(message)
  if (!inV.ok) { yield await block('input', inV.reason); return }
  // A store this person cannot see: say so plainly, before any agent, tool or model is involved.
  if (mentionsOtherStore(message, d.otherStores)) { yield await block('policy', 'the question names a store outside their access'); return }
  // "How are the stores going?", "give me a view across my stores": the stores side by side for someone who sees more than one; for someone who sees one, that store's
  // day plan (or its stock at risk), said to be about that store alone. No other store is ever looked at here.
  // A question that restricts its items ("items starting with ELF across the whole business") is about those items, never the stores overview.
  const restricts = (() => { const c = extractConstraints(message); return c.items.length > 0 || c.exactCodes.length > 0 })()
  if (!d.preset && STORES_OVERVIEW.test(message) && !restricts) {
    if (s.whole || s.storeIds.length > 1) message = 'sales report by store for the latest week'
    else { yield { type: 'token', text: `I can only see ${s.scopeLabel ?? 'your own store'}, so this is about it alone. ` }; message = /\bstock\b/i.test(message) ? 'which items are about to run out' : 'what needs my attention' }
  }
  // Another store, every store: from a person who sees only their own, said plainly before anything runs (not answered with their own store's figures).
  if (!d.preset && !s.whole && !s.compare && OTHER_STORES.test(message)) { yield await block('policy', 'the question asks about stores outside their access'); return }
  // A subject the data does not hold (weather, competitors, footfall, item margins, calendar months): said specifically, with what can be done instead.
  const limit = d.preset ? null : knownLimit(message)
  if (limit) { rec.meta.plan_by = 'blocked'; yield { type: 'token', text: limit.message }; yield end(); return }
  if (d.askFirst) { yield { type: 'token', text: d.askFirst }; yield end(); return }
  // Step one: the request is rewritten as a clear question (spelling fixed; a short follow-up made standalone from this chat's earlier questions).
  // Anything that looks wrong in the rewrite falls back to the words as typed.
  let asked = message
  let preset = d.preset
  if (d.planner === 'C' && !preset && !s.compare) {
    const tSem = now()
    const allowedTools = new Set(d.agents.map((a) => activeAgent(d.agents, a.agent)).filter((a): a is AgentRow => !!a && canUseAgent(a, s)).flatMap((a) => a.allowed_tools))
    const sem = await semanticPlan(message, {
      past: d.past ?? [], history: d.history ?? [], notes: d.notes ?? [], storeNames: s.stores?.map((x) => x.name) ?? [], otherStores: d.otherStores, allowedTools, channel: d.channel ?? 'text', gateway: d.gateway,
      screen: [`Today is ${new Date(now()).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`, d.pageAgent ? `Screen open: ${d.pageAgent}.` : '', s.scopeLabel ? `Asking about: ${s.scopeLabel}.` : ''].filter(Boolean).join(' '),
      used: (rp, m) => { tokensIn += rp.tokensIn; tokensOut += rp.tokensOut; cost += costUsd(rp.tokensIn, rp.tokensOut, m.cost_in_per_m, m.cost_out_per_m) },
    }).catch((e) => ({ failed: String(e?.message ?? e).slice(0, 120) }))
    // The trace keeps what the model wrote down (the request), what it resolved to, and why the rules took over when they did: all in the model step's own attributes.
    rec.span('model', tSem, { step: 'understand', planner: 'C', understood: !('failed' in sem), chose: 'failed' in sem ? 'nothing' : 'ask' in sem ? 'asked' : 'say' in sem ? 'replied' : sem.steps.map((x) => x.tool ?? x.kind).join(', '), ...('failed' in sem ? { fallback: sem.failed } : 'request' in sem ? { request: JSON.stringify(sem.request).slice(0, 1500), unsupported: sem.unsupported.join('; ').slice(0, 300) } : {}) })
    if ('ask' in sem || 'say' in sem) { d.onUnderstood?.(message); yield { type: 'token', text: 'ask' in sem ? sem.ask : cleanAnswer(sem.say) }; yield end(); return }
    if (!('failed' in sem)) { // (a failure leaves the rules, mode A, to take over; the model step above records why)
      if (!sem.steps.length) {
        yield { type: 'token', text: sem.unsupported.length ? `I cannot do that one yet: ${sem.unsupported.join('; ')}. I can help with sales, stock, reorders, orders, quotes and reminders.` : 'I did not find anything to look up in that.' }; yield end(); return
      }
      const toStep = (x: (typeof sem.steps)[number]): Step | undefined => {
        const ag = x.tool ? activeAgent(d.agents, TYPED_AGENT[x.tool] ?? USE_CASES[x.tool]?.agent) : undefined
        return x.tool && x.args && ag ? { question: x.question, tool: x.tool, args: x.args, agent: ag } : undefined
      }
      const first = sem.steps[0]
      const fs0 = toStep(first)
      // The constraints the plan is held to are the validated request's own (its canonical wording), not a second guess at the person's loose words by the rules.
      if (fs0) preset = fs0
      message = first.question
      if (sem.steps.length > 1 || sem.unsupported.length) {
        const idx = new Map(sem.steps.map((x, i) => [x.id, i]))
        const parts = sem.steps.map((x) => ({ kind: (x.kind === 'recommend' ? 'recommend' : x.kind) as 'read', text: x.question, step: toStep(x), ...(x.dependsOn.length && idx.has(x.dependsOn[0]) ? { dependsOn: idx.get(x.dependsOn[0]) } : {}) }))
        if (parts.length > 1) { left.objs = { parts, item: '' }; rec.meta.plan_by = 'semantic'; yield { type: 'token', text: `${objectivesLead(left.objs)}\n\n` } }
        if (sem.unsupported.length) yield { type: 'token', text: `I cannot do part of that yet: ${sem.unsupported.join('; ')}.\n\n` }
      }
    }
  } else if (d.understand && !preset && !s.compare) {
    const tRead = now()
    const read = await understand(message, {
      history: d.history ?? [], past: d.past ?? [], notes: d.notes ?? [], otherStores: d.otherStores, gateway: d.gateway,
      agents: d.agents.map((a) => activeAgent(d.agents, a.agent)).filter((a, i, all): a is AgentRow => !!a && all.indexOf(a) === i && canUseAgent(a, s)),
      paramsOf: (t) => d.tools[t]?.def.params ?? {}, specOf: (t) => d.tools[t]?.spec,
      screen: [`Today is ${new Date(now()).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`, d.pageAgent ? `Screen open: ${d.pageAgent}.` : '', s.scopeLabel ? `Asking about: ${s.scopeLabel}.` : '', d.screenVendor ? `Vendor chosen on screen: ${d.screenVendor}.` : ''].filter(Boolean).join(' '),
      findItems: async (words) => (d.tools.find_items ? ((await d.tools.find_items.run({ query: words, limit: 10 }, s)).rows as { code: string; description: string }[]) : []),
      used: (r, m) => { tokensIn += r.tokensIn; tokensOut += r.tokensOut; cost += costUsd(r.tokensIn, r.tokensOut, m.cost_in_per_m, m.cost_out_per_m) },
    }).catch(() => null)
    // What it made of the message, for the AI screen: which lookups, a question back, a reply, or nothing (the older matching then takes over).
    rec.span('model', tRead, { step: 'understand', understood: !!read, chose: !read ? 'nothing' : 'ask' in read ? 'asked' : 'say' in read ? 'replied' : read.steps.map((x) => x.tool).join(', ') })
    if (read && ('ask' in read || 'say' in read)) { d.onUnderstood?.(message); yield { type: 'token', text: 'ask' in read ? read.ask : cleanAnswer(read.say) }; yield end(); return }
    if (read && 'steps' in read) { preset = read.steps[0]; if (read.steps[1]) { left.part = read.steps[1].question; left.step = read.steps[1] } }
  }
  const tFollow = now()
  const fu = preset
    ? { text: preset.question, changed: preset.question !== message, tried: false, tokensIn: 0, tokensOut: 0, model: undefined }
    : await resolveFollowUp(message, d.history ?? [], d.otherStores, d.gateway, d.past, d.rewrite)
  if (fu.model) { tokensIn += fu.tokensIn; tokensOut += fu.tokensOut; cost += costUsd(fu.tokensIn, fu.tokensOut, fu.model.cost_in_per_m, fu.model.cost_out_per_m) }
  if (fu.tried) rec.span('model', tFollow, { step: 'rewrite', changed: fu.changed, tokens_in: fu.tokensIn, tokens_out: fu.tokensOut }) // the database allows only its known step names
  if (fu.changed) { asked = fu.text; d.onUnderstood?.(asked) }
  // An order and a reminder in one request are two objectives: each is taken as its own question, so neither hides in the other's text.
  const objs = preset || left.objs ? null : splitObjectives(asked)
  if (objs) {
    asked = objs.parts[0].text; message = asked; left.objs = objs; rec.meta.plan_by = 'objectives'
    yield { type: 'token', text: `${objectivesLead(objs)}\n\n` }
  }
  const two = preset || objs ? null : splitQuestion(asked)
  if (two) { asked = two[0]; left.part = `${two[1].charAt(0).toUpperCase()}${two[1].slice(1).replace(/[?.!\s]+$/, '')}?` }
  // A restriction the data cannot honour is said plainly, before any agent is chosen (the router would only ask what was meant).
  const early = extractConstraints(asked)
  // This chat's range, period and limits so far: from its stored typed state, or (an older chat with none) replayed from its stored questions.
  const folded = d.state ? foldConstraints([message], looksLikeFollowUp, d.state.c) : foldConstraints([...(d.history ?? []), message], looksLikeFollowUp)
  if (early.unsupported.length && !preset) { rec.meta.plan_by = 'blocked'; yield await stopWith(`the question asks for something the data cannot answer (${early.unsupported.join(', ')})`, limitText(early.unsupported)); yield end(); return }
  // What the person restricted, read from their own words and this chat's earlier questions before any plan exists. Every plan, from a rule, a model, the cache or the tool loop, is held to it in execTool.
  const own = extractConstraints(asked)
  let eff: Constraints = folded.items.length || !own.items.length ? folded : own
  // A reminder is a reminder even when it names items ("remind me to check the ELF stock"): the planner makes it, not a stock list.
  const reminding = /\bremind me\b|\b(?:set|add|create|make)\s+(?:me\s+)?(?:a\s+|an\s+)?reminder\b/i.test(message)
  let want = preset || reminding ? null : typedPlan(eff) // the tool this question calls for, from its typed constraints alone
  // A correction that only changes the period ("actually 12 weeks") after a whole-store answer runs the same lookup again with the new period: nothing else about it is guessed.
  const sayNow = preset ? null : extractConstraints(message)
  const lastP = d.state?.p
  let ellipticWant = false
  // "how long will XELF004 last": its weeks of cover, from the stock lookup for exactly that item.
  if (!want && !preset && sayNow?.exactCodes.length === 1 && !sayNow.items.length && /\bhow\s+(?:long|many\s+weeks)\s+(?:will|would|does|do|is|are)\b[^.?]*\blast\b/i.test(message)) want = { tool: 'stock_by_items', args: { codes: sayNow.exactCodes[0] } } as NonNullable<typeof want>
  if (!want && elliptic && lastP && d.tools[lastP.tool] && USE_CASES[lastP.tool] && ('item_code' in lastP.args || 'codes' in lastP.args)) {
    want = { tool: lastP.tool, args: { ...lastP.args, ...('item_code' in lastP.args ? { item_code: elliptic } : { codes: elliptic }) } } as NonNullable<typeof want>
    ellipticWant = true
  }
  if (!want && sayNow && lastP && sayNow.weeks !== undefined && !sayNow.items.length && d.tools[lastP.tool]?.def.params.weeks && isPatch(sayNow, message, looksLikeFollowUp)) want = { tool: lastP.tool, args: { ...lastP.args, weeks: sayNow.weeks } } as NonNullable<typeof want>
  // "Prepare a draft (within a budget of $2,000)" right after a reorder recommendation: a draft of exactly those recommended lines, under the limits that list was made with. The money
  // is worked out in code (budget.ts), from the dollars the person typed; the limits are the chat's own, so the answer cannot be wider or narrower than the list it was made from.
  let draftOfLast = false
  if (openPlan && d.tools.reorder_for_items && !preset) { want = openPlan as NonNullable<typeof want>; eff = { ...extractConstraints(''), vendor: String(openPlan.args.vendor_no), excludeOnOrder: !!openPlan.args.exclude_on_order, ...(openPlan.args.weeks ? { weeks: Number(openPlan.args.weeks) } : {}) }; draftOfLast = true }
  if (!want && !preset && lastP?.tool === 'reorder_for_items' && d.state?.c && d.tools.reorder_for_items && /\b(?:prepare|make|create|build|put together|write up|draft)\b[^.?]*\b(?:draft|order)\b|\bdraft (?:it|that|this|these|those)\b/i.test(message) && !/\bvendor\b/i.test(message)) {
    const dollars = message.match(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/)
    want = { tool: 'reorder_for_items', args: { ...lastP.args, draft: 1, ...(MANY_SUPPLIERS.test(message) ? { multi: 1 } : {}), ...strategyArgs(message), ...(dollars ? { budget: Number(dollars[1].replace(/,/g, '')) } : {}) } } as NonNullable<typeof want>
    eff = d.state.c; draftOfLast = true
  }
  // "Draft an order for vendor ELFV01 within a budget of $500": that vendor's recommended lines, drafted within the budget (the money is worked out in code, budget.ts).
  const budgetDraft = !want && !preset && d.tools.reorder_for_items && /\b(?:draft|prepare|create|make|build)\b[^.?]*\border\b/i.test(message) ? lastAmount(message) : null
  const budgetVendor = budgetDraft ? (sayNow?.vendor ?? message.match(/\border\s+(?:for|from)\s+(?:vendor\s+|supplier\s+)?([A-Za-z]{1,6}\d{1,6}[A-Za-z]?)\b/i)?.[1]?.toUpperCase()) : undefined
  if (budgetDraft && budgetVendor) { want = { tool: 'reorder_for_items', args: { vendor_no: budgetVendor, draft: 1, budget: Number(budgetDraft[1].replace(/,/g, '')), ...strategyArgs(message), ...(sayNow?.excludeOnOrder ? { exclude_on_order: 1 } : {}), ...(sayNow?.weeks ? { weeks: sayNow.weeks } : {}) } } as NonNullable<typeof want>; eff = { ...extractConstraints(''), vendor: budgetVendor, excludeOnOrder: !!sayNow?.excludeOnOrder, ...(sayNow?.weeks ? { weeks: sayNow.weeks } : {}) }; draftOfLast = true }
  // A budgeted draft that names no supplier: the budget is kept and the supplier asked for (pending.ts), so the answer completes this request instead of starting a new one.
  else if (budgetDraft && !want) {
    openNext = openReq(draftObjective({ budgetCents: Math.round(Number(budgetDraft[1].replace(/,/g, '')) * 100), excludeOnOrder: !!sayNow?.excludeOnOrder }), 'vendor', 'Which supplier is the draft for?', now())
    rec.meta.plan_by = 'clarify'; d.onState?.({ v: STATE_VERSION, c: eff, ...(d.state?.p ? { p: d.state.p } : {}), open: openNext, at: new Date(now()).toISOString() })
    yield { type: 'token', text: `I draft orders one supplier at a time. Which supplier is it for? Give me its vendor number. ${keptNote(openNext)}`.trim() }; yield end(); return
  }
  // "Of these", "those": exactly the items last shown, when they were kept whole, so a change in the data between questions cannot swap the set.
  if (want && d.state?.ref?.codes?.length && /\b(?:these|those|them|the same (?:items|ones))\b/i.test(message) && ['stock_by_items', 'reorder_for_items'].includes(want.tool)) want.args.codes = d.state.ref.codes.join(',')
  const stateNow = (ref?: WorkingState['ref'], p?: WorkingState['p']): WorkingState => ({ v: STATE_VERSION, c: eff, ...(ref ? { ref } : {}), ...(p ? { p } : {}), ...(openNext ? { open: openNext } : {}), at: new Date(now()).toISOString() })
  if (!preset) d.onState?.(stateNow(undefined, d.state?.p)) // the last lookup is kept until another one runs, so a follow-up can still reuse its document or vendor
  // 4 pick an agent
  const tRoute = now()
  const hint = d.pageAgent && activeAgent(d.agents, d.pageAgent) && canUseAgent(activeAgent(d.agents, d.pageAgent)!, s) ? d.pageAgent : null
  // The conversation stays on its topic: a follow-up whose words name no topic goes to whoever answered last (and only if this person may still use it).
  const last = d.lastAgent && looksLikeFollowUp(message) && activeAgent(d.agents, d.lastAgent) && canUseAgent(activeAgent(d.agents, d.lastAgent)!, s) ? d.lastAgent : null
  // Stores put side by side are a sales report, whatever other words the question uses.
  // A sales question that restricts the items (a code prefix, description words) is a sales question, whatever else it mentions (stock, on order): it is routed in code, not left to a tie.
  const metricSwap = folded.items.length > 0 && !!d.state && !own.items.length && !!metricOnly(message) // a measure on its own, about the selection already in force
  const patchesRange = folded.items.length > 0 && (metricSwap || isPatch(extractConstraints(message), message, looksLikeFollowUp) || !!swapRange(message) || (looksLikeFollowUp(message) && extractConstraints(message).items.length > 0 && !!d.state)) // "actually 12 weeks", "exclude anything on order": it amends the range being discussed
  const itemSales = !s.compare && !preset && ((early.items.length > 0 && /\b(sales?|sold|sell(?:ing)?|revenue|takings|turnover)\b/i.test(asked)) || patchesRange)
  const typedAgent = want && !s.compare ? TYPED_AGENT[want.tool] ?? (ellipticWant ? USE_CASES[want.tool]?.agent : undefined) : undefined
  const r = typedAgent ? { agent: typedAgent, by: 'keyword' as const } : s.compare || itemSales ? { agent: 'sales' as const, by: 'keyword' as const } : preset ? { agent: preset.agent.agent, by: 'model' as const } : await route(asked, d.gateway, hint, last)
  rec.span('route', tRoute, { by: 'by' in r ? r.by : 'clarify', agent: r.agent ?? '' })
  if ('by' in r) rec.meta.route_by = r.by
  if (!r.agent) { yield { type: 'token', text: r.clarify === UNCLEAR ? unclearFor(message, (d.history ?? []).length > 0) : r.clarify }; yield end(); return }
  const agent = activeAgent(d.agents, r.agent)
  // 5 policy, in code
  if (!agent || !canUseAgent(agent, s)) { yield await block('policy', 'You do not have access to that.', r.agent); return }
  yield { type: 'start', traceId, agent: agent.agent }
  if (readNote) yield { type: 'token', text: `${readNote}\n\n` }
  rec.meta.agent_version = agent.version; rec.meta.prompt_version = agent.prompt_version; rec.meta.filters = filtersLabel(eff)

  const gated = agent.agent === 'sales' || agent.agent === 'orders'
  if (gated && eff.unsupported.length) { rec.meta.plan_by = 'blocked'; yield await stopWith(`the question asks for something the data cannot answer (${eff.unsupported.join(', ')})`, limitText(eff.unsupported), agent.agent); yield end(); return }
  // A word that might be a code prefix, a brand or a range is asked about, never guessed into a filter or dropped.
  const unsure = gated && !eff.items.length ? extractConstraints(message).ambiguous[0] ?? own.ambiguous[0] : undefined
  if (unsure) { rec.meta.plan_by = 'clarify'; d.onState?.({ ...stateNow(undefined, d.state?.p), pend: { kind: 'range', word: unsure, q: message.slice(0, 300) } }); yield { type: 'token', text: clarifyText(unsure) }; yield end(); return }
  // "A specific supplier" with no supplier named: ask which, never list every supplier's items or pick one.
  if (gated && !preset && !eff.vendor && /\b(?:a|one|any|specific|particular|certain)\s+(?:specific\s+|particular\s+|certain\s+)?(?:supplier|vendor)\b/i.test(message) && /\b(products?|items?|stock|everything|anything|all|lines)\b/i.test(message)) { rec.meta.plan_by = 'clarify'; yield { type: 'token', text: 'Which supplier? Give me its vendor number (for example “products from supplier ABC001”) and I will list that supplier’s items.' }; yield end(); return }
  // A question about a group of items needs the filtered tool. When it is off, not released to this agent yet, or missing, say exactly that: no broader tool runs, so no store-wide figure, chart or draft can leak out.
  const needed = want?.tool ?? (preset && TYPED_AGENT[preset.tool] ? preset.tool : eff.items.length ? 'sales_by_items' : '')
  if (gated && needed && (eff.items.length || want)) {
    const why = d.typedPlan === false ? 'switched_off' : !d.tools[needed] ? 'missing' : !agent.allowed_tools.includes(needed) ? 'not_released' : ''
    if (why) { rec.meta.plan_by = 'unavailable'; yield await stopWith(`${needed} unavailable: ${why}`, unavailableText(why), agent.agent, needed); yield end(); return }
  }

  // The conversation goes the usual way a chat API takes it: instructions, the earlier turns, then this question. The answer check still accepts figures only from this question's data.
  const past = d.past ?? []
  const messages: ChatMessage[] = [{ role: 'system', content: d.prompt(agent) + STYLE_RULE + (past.length ? CONVERSATION_RULE : '') + notesBlock(d.notes ?? []) }, ...past, { role: 'user', content: asked }]
  const specs = agent.allowed_tools.map((n) => d.tools[n]?.spec).filter((x): x is ToolSpec => !!x)
  const used: Used[] = [] // every tool that ran, for the sources shown under the answer
  const seen: ToolResult[] = [] // exactly what the model was shown: the output check holds it to this and nothing else
  const deadline = t0 + agent.limits.deadline_s * 1000
  let calls = 0
  const sig: Partial<Signals> = { planBy: 'loop' } // what the confidence score is worked out from

  /** Policy, tool guard, run (one retry), freshness, cost stripping, breakpoints, audit. Returns the full result, or null when stopped. */
  async function* execTool(name: string, rawArgs: Record<string, unknown>): AsyncGenerator<ChatEvent, ToolResult | null> {
    if (++calls > agent!.limits.max_tool_calls) { yield await block('tool', 'Too many tool calls for one question.', agent!.agent, name); return null }
    const tool = d.tools[name]
    if (!tool || !canUseTool(agent!, name)) { yield await block('policy', `tool ${name} not allowed`, agent!.agent, name); return null }
    const a = checkToolArgs(tool.def, rawArgs, s)
    if (!a.ok) { yield await block('tool', a.reason, agent!.agent, name); return null }
    // The plan is held to the question's own restrictions, not to itself: a plan that dropped a limit is never run, and never replaced by a broader one.
    if (gated) { const chk = checkPlan(eff, name, a.args, tool.filters && d.typedPlan !== false ? { name, filters: tool.filters } : undefined); rec.meta.constraints_ok = chk.ok; if (!chk.ok) { yield await stopWith(`the plan does not carry the question's limits (${chk.reason})`, chk.message, agent!.agent, name); yield end(); return null } }
    const totals = tool.whole === 'none' || (!!s.whole && (tool.whole === 'sales' || (tool.whole === 'all' && s.whole === 'all')) && !tool.needsStore?.(a.args))
    if (!s.storeId && !totals) { yield { type: 'token', text: WHICH_STORE }; yield end(); return null }
    yield { type: 'tool_start', tool: name }
    let out: ToolResult
    const tTool = now()
    const key = d.cache && !tool.noCache && s.storeId ? toolKey(s, name, a.args, `${d.dataVersion ?? '0'}.${await storeVersion(d.cache, s.storeId ?? '')}`) : ''
    const hit = key && d.cache ? parseResult(await d.cache.get(key)) : null
    if (hit) out = hit
    else {
      try {
        const run = () => withTimeout(tool.run(a.args, s), agent!.limits.tool_timeout_s * 1000)
        try { out = await run() } catch { out = await run() } // one retry, reads only
      } catch (e) {
        const gone = (e as { unavailable?: string })?.unavailable
        if (gone) { await d.audit({ traceId, agent: agent!.agent, tool: name, outcome: 'error', detail: { why: String((e as Error).message).slice(0, 200) } }); yield await stopWith(`${name} unavailable: ${gone}`, unavailableText(gone), agent!.agent, name); yield end(); return null }
        const err = aiError('tool_failed', { tool: name })
        // why: the lookup's own error (a timeout, or the database's message), kept in the audit log so a failure can be traced. Never shown to the person.
        await d.audit({ traceId, agent: agent!.agent, tool: name, outcome: 'error', detail: { ...errorDetail(err), why: String((e as Error)?.message ?? e).slice(0, 200) } })
        yield errorEvent(err)
        return null
      }
      // Stored only when fresh, so the cache never holds a result that would be refused anyway.
      if (key && d.cache && isFresh(out, MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default, now())) await d.cache.set(key, JSON.stringify(out), TOOL_TTL_S[tool.freshness] ?? TOOL_TTL_S.default)
    }
    const limit = MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default
    rec.span('tool', tTool, { tool: name, rows: out.row_count, cached: !!hit, fresh_ratio: out.as_of && limit ? Math.round(((now() - Date.parse(out.as_of)) / limit) * 100) / 100 : 0 })
    if (out.as_of && limit) sig.freshness = Math.max(sig.freshness ?? 0, (now() - Date.parse(out.as_of)) / limit)
    const sims = (out.rows as { similarity?: unknown }[]).map((r) => r.similarity).filter((x): x is number => typeof x === 'number')
    if (sims.length) sig.retrieval = { top: Math.max(...sims), passages: sims.length }
    if (typeof out.summary?.uncertainty_pct === 'number') sig.uncertaintyPct = out.summary.uncertainty_pct
    if (!isFresh(out, MAX_AGE_MS[tool.freshness] ?? MAX_AGE_MS.default, now())) {
      // Said with the date of the newest data held, so the person knows how old it is and that an upload is what is missing; no figure from it is shown.
      const newest = out.as_of ? niceDate(out.as_of.slice(0, 10)) : ''
      yield await block('tool', `That data is out of date${newest ? `: the newest ${STALE_WHAT[tool.freshness] ?? 'figures'} I have are from ${newest}` : ''}, so I will not guess.`, agent!.agent, name)
      return null
    }
    out = { ...out, rows: stripCosts(out.rows, tool.def, s) }
    // The output gate: what actually ran, held to what was asked, before anything (rows, chart, words, speech) is released.
    if (gated && tool.filters && d.typedPlan !== false) { const g = gateEvidence(eff, out.evidence); if (!g.ok) { yield await stopWith(`output gate: ${g.reason}`, g.message, agent!.agent, name); yield end(); return null } }
    const bp = breakpoint({ isWrite: false, storesSpanned: 1, rowCount: out.row_count, rowThreshold: d.rowThreshold ?? 200, outputFlagged: false, stepThrough: !!d.stepThrough })
    if (bp) { yield { type: 'breakpoint', reason: bp }; if (bp !== 'step-through mode') return null }
    await d.audit({ traceId, agent: agent!.agent, tool: name, outcome: 'ok', rowCount: out.row_count, detail: { params: a.args, cached: !!hit } })
    used.push({ tool: name, result: out })
    yield { type: 'tool_end', tool: name, result: out } // the screen gets the full rows
    return out
  }

  async function* finish(text: string, question: string, fixed = false): AsyncGenerator<ChatEvent> {
    // "I cannot answer that" is said once, in plain words, and whatever was fetched on the way is taken off the screen.
    if (!fixed && saysItCannot(text)) {
      await d.audit({ traceId, agent: agent!.agent, tool: '', outcome: 'ok', tokensIn, tokensOut, costUsd: cost, detail: { model: modelUsed, path: sig.path ?? 'model', noAnswer: true } })
      yield { type: 'no_answer' }; yield { type: 'token', text: CANNOT_ANSWER }; yield end(); return
    }
    const tGuard = now()
    rec.meta.path = fixed ? 'fixed' : sig.path ?? 'model'
    // fixed: a sentence written in code (such as "not in the manuals"), which has nothing to cite.
    const ov = checkOutput(text, { results: seen, question, otherStores: d.otherStores, session: s, relevance: !fixed && sig.path !== 'template', caution: agent!.agent === 'quotes', citations: agent!.agent === 'ops' && !fixed ? seen.reduce((n, r) => n + r.rows.length, 0) : undefined })
    let conf = { value: 0, level: 'low' as 'high' | 'medium' | 'low', reasons: ['The answer was replaced because a check failed.'] }
    let held = false
    if (!ov.ok) { yield await block('output', ov.reason, agent!.agent); yield { type: 'token', text: SAFE_FALLBACK } }
    else {
      conf = score({ ...sig, path: fixed ? 'fixed' : sig.path ?? 'model', planBy: sig.planBy ?? 'loop', support: ov.support } as Signals)
      // Held back, not guessed: below the agent's minimum a model-written answer is not shown (a template or fixed reply is code, so it is).
      if (!fixed && abstains(conf, agent!.limits.min_confidence ?? DEFAULT_MIN_CONFIDENCE)) { held = true; yield await block('output', `confidence too low (${conf.value})`, agent!.agent); yield { type: 'token', text: ABSTAIN_TEXT } }
      else { const tail = agent!.agent === 'quotes' && !fixed ? cautionFor(used.map((u) => u.tool)) : ''; const about = s.scopeLabel && used.some((u) => d.tools[u.tool]?.whole !== 'none') ? `For ${s.scopeLabel}: ` : ''; yield { type: 'token', text: `${about}${tail ? `${cleanAnswer(text)} ${tail}` : cleanAnswer(text)}` }; if (modelUsed) d.onAnswer?.({ traceId, agent: agent!.agent, question, answer: text, evidence: seen, model: modelUsed }) }
    }
    rec.span('guard', tGuard, { ok: ov.ok && !held, level: conf.level, confidence: conf.value, ...(ov.ok ? {} : { reason: ov.reason }) }, ov.ok && !held ? 'ok' : 'blocked')
    if (!fixed && ov.ok && !held) { const items = buildSources(used); if (items.length) yield { type: 'sources', items } }
    yield { type: 'confidence', ...conf }
    await d.audit({ traceId, agent: agent!.agent, tool: '', outcome: ov.ok && !held ? 'ok' : 'blocked', tokensIn, tokensOut, costUsd: cost, detail: { model: modelUsed, confidence: conf.value, level: conf.level, path: fixed ? 'fixed' : sig.path ?? 'model', planBy: sig.planBy ?? 'loop' } })
    yield end()
  }

  // The decision step: a plan from the question alone (rules, then the small model). No data has been fetched or sent anywhere yet.
  const hasTemplate = (t: string) => !!d.tools[t]?.template
  const tPlan = now()
  let plan: Plan | null = s.compare && agent.allowed_tools.includes('get_sales_report') ? { tool: 'get_sales_report', args: {}, narrate: 'template', by: 'rule' }
    : preset && agent.allowed_tools.includes(preset.tool) ? { tool: preset.tool, args: preset.args, narrate: hasTemplate(preset.tool) ? 'template' : 'model', by: 'model' }
    : rulePlan(asked, agent, hasTemplate)
  if (!plan) {
    const pk = d.cache ? await planKey(agent.agent, agent.version, asked) : ''
    const cached = d.cache ? await d.cache.get(pk) : null
    if (cached) { try { const c = JSON.parse(cached) as { tool: string; args: Record<string, unknown> }; if (agent.allowed_tools.includes(c.tool)) plan = { tool: c.tool, args: c.args, narrate: 'model', by: 'model' } } catch { /* a damaged entry is a miss */ } }
    if (!plan) {
      plan = await modelPlan(asked, agent, d.gateway, hasTemplate, (t) => d.tools[t]?.def.params ?? {})
      if (plan && d.cache) await d.cache.set(pk, JSON.stringify({ tool: plan.tool, args: plan.args }), 6 * 3600)
    }
  }
  // Nothing chose a lookup: the catalogue's own words are matched to the lookups this assistant has. Only a clear winner that needs nothing but the question is used.
  if ((!plan || plan.tool === 'none') && !gated && !reminding) {
    const hit = matchCapability(asked, agent, (t) => !!d.tools[t] && Object.entries(d.tools[t].def.params).every(([k, p]) => k === 'about' || (p as { required?: boolean }).required !== true) && !USE_CASES[t]?.needs)
    if (hit) { plan = { tool: hit.tool, args: 'about' in (d.tools[hit.tool].def.params) ? { about: asked.slice(0, 300) } : {}, narrate: hasTemplate(hit.tool) ? 'template' : 'model', by: 'rule' }; rec.meta.plan_by = 'capability' }
  }
  // Typed planning: a question that restricts the items (or carries a limit the older tools cannot honour) is planned from its typed constraints, whatever a rule or a model first chose.
  if (gated && d.typedPlan !== false && want && agent.allowed_tools.includes(want.tool) && d.tools[want.tool]) {
    const said = extractConstraints(message)
    const patch = isPatch(said, message, looksLikeFollowUp)
    const typedTools = Object.keys(TYPED_AGENT)
    const broad = !plan || plan.tool === 'none' || !typedTools.includes(plan.tool)
    // A plan that is already one of the typed tools is kept only when it is exactly the typed one (checkPlan holds it to the question either way).
    if (broad || plan!.tool !== want.tool) { if (draftOfLast || said.items.length || own.items.length || patch || patchesRange || !eff.items.length) plan = { tool: want.tool, args: want.args, narrate: 'template', by: 'rule' } }
    // The same typed tool, planned by a rule or a model that left out some of the question's limits: the limits read from the words are added (they win), whatever else the plan chose is kept.
    else plan = { ...plan!, args: { ...plan!.args, ...want.args } }
  }
  rec.span('plan', tPlan, { by: plan?.by ?? 'none', tool: plan?.tool ?? '' })
  rec.meta.plan_by = plan ? plan.by : 'loop'
  if (plan?.tool === 'none') { yield { type: 'token', text: unclearFor(message, (d.history ?? []).length > 0) }; yield end(); return } // no lookup answers this: ask, rather than answer something else
  // A comparison by store of a restricted set of items: the SAME items, period and limits in every store the person may see, one store at a time, side by side. Never the business-wide
  // report with the restriction dropped. Too many stores to total at once, or none named, is asked about, not guessed.
  const fanTools = ['sales_by_items', 'stock_by_items']
  const wantsStores = !preset && gated && !!want && fanTools.includes(want.tool) && ((s.compare?.length ?? 0) > 1 || STORE_COMPARE.test(message))
  if (wantsStores && want && agent.allowed_tools.includes(want.tool) && d.tools[want.tool]) {
    const pool = (s.compare?.length ? s.compare : s.storeIds).filter((id) => s.admin || s.storeIds.includes(id))
    const MAX_FAN = Math.max(2, Math.min(6, agent.limits.max_tool_calls))
    if (pool.length < 2) { rec.meta.plan_by = 'clarify'; yield { type: 'token', text: 'I can only see one store here, so there is nothing to put side by side. Ask me about it directly and I will use the same items and period.' }; yield end(); return }
    if (pool.length > MAX_FAN) { rec.meta.plan_by = 'clarify'; yield { type: 'token', text: `Which stores should I compare? I can put up to ${MAX_FAN} side by side (name them, for example “Alpha and Bravo”), using the same items and period for each.` }; yield end(); return }
    const nameOf = (id: string, i: number) => s.stores?.find((x) => x.id === id)?.name ?? `Store ${i + 1}`
    const keep = { storeId: s.storeId, whole: s.whole, compare: s.compare, scopeLabel: s.scopeLabel }
    const parts: { name: string; text: string; sales?: number; qty?: number }[] = [], failed: string[] = []
    try {
      for (const [i, id] of pool.entries()) {
        s.storeId = id; s.whole = undefined; s.compare = undefined; s.scopeLabel = nameOf(id, i)
        const full = yield* execTool(want.tool, { ...want.args })
        if (!full) { failed.push(nameOf(id, i)); continue }
        const shown = forModel(full, d.tools[want.tool].def); seen.push(shown)
        parts.push({ name: nameOf(id, i), text: d.tools[want.tool].template?.(full, asked) || genericSummary(shown), sales: shown.summary?.total_sales, qty: shown.summary?.total_qty })
      }
    } finally { s.storeId = keep.storeId; s.whole = keep.whole; s.compare = keep.compare; s.scopeLabel = keep.scopeLabel }
    if (!parts.length) { yield end(true); return }
    const money = (n: number) => `${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const ranked = want.tool === 'sales_by_items' ? parts.filter((p) => typeof p.sales === 'number').sort((x, y) => (y.sales as number) - (x.sales as number)) : []
    const lead = ranked.length > 1 ? `${ranked[0].name} had the highest sales: ${ranked.map((p) => `${p.name} ${money(p.sales as number)}${typeof p.qty === 'number' ? ` (${p.qty} units)` : ''}`).join(', ')}. Same items and period in each store.` : 'Store by store, with the same items and period in each:'
    sig.path = 'template'; sig.planBy = 'rule'
    yield* finish(`${lead}\n\n${parts.map((p) => `${p.name}: ${p.text}`).join('\n\n')}${failed.length ? `\n\nI could not get ${failed.join(' or ')}.` : ''}`, asked)
    return
  }
  // Step two: the plan gets its final shape (period and measure, read by code). Step three runs it.
  if (plan) {
    const item = forItem(plan.tool, plan.args, asked, agent.allowed_tools, !!s.compare)
    if ('refuse' in item) { yield { type: 'token', text: item.refuse }; yield end(); return }
    if (item.tool !== plan.tool) plan = { ...plan, tool: item.tool, narrate: hasTemplate(item.tool) ? 'template' : 'model' }
    plan = { ...plan, args: item.args }
    const shaped = structure(plan.tool, plan.args, asked)
    if ('refuse' in shaped) { yield { type: 'token', text: shaped.refuse }; yield end(); return }
    plan = { ...plan, args: shaped.args }
    if ((plan.tool === 'draft_order' || plan.tool === 'promo_buys') && !plan.args.vendor_no && d.screenVendor) plan = { ...plan, args: { ...plan.args, vendor_no: d.screenVendor } }
    // A tool that reads a report's grouping and filters from the words is given the question itself, never a model's version of it.
    if (d.tools[plan.tool]?.def.params.words) plan = { ...plan, args: { ...plan.args, words: asked.slice(0, 500) } }
  }
  if (plan?.tool === 'draft_order' && !plan.args.vendor_no && !plan.args.item_code) {
    // Kept as an open request, so the supplier given next completes this draft (not a fresh, unrelated lookup).
    if (!preset) { openNext = openReq(draftObjective({}), 'vendor', WHICH_VENDOR, now()); d.onState?.(stateNow(undefined, d.state?.p)) }
    yield { type: 'token', text: WHICH_VENDOR }; yield end(); return
  }
  const need = plan ? USE_CASES[plan.tool]?.needs : undefined
  if (need && !plan!.args[need.arg]) {
    if (plan!.tool === 'draft_order' && need.arg === 'vendor_no' && !preset) { openNext = openReq(draftObjective({}), 'vendor', need.ask, now()); d.onState?.(stateNow(undefined, d.state?.p)) }
    yield { type: 'token', text: need.ask }; yield end(); return
  } // ask for the missing detail rather than run a lookup that must fail
  if (plan && d.tools[plan.tool]) {
    const full = yield* execTool(plan.tool, plan.args)
    if (!full) return
    if (!preset) {
      const plain = Object.fromEntries(Object.entries(plan.args).filter(([k, v]) => /^[a-z_]{1,30}$/.test(k) && (typeof v === 'number' || (typeof v === 'string' && v.length > 0 && v.length <= 60))).slice(0, 8)) as Record<string, string | number>
      delete plain.store_id
      const p = { tool: plan.tool, args: plain } // every lookup is kept (its plain arguments only, never a store), so a follow-up can reuse its document, vendor or period
      // A draft for one supplier is kept (complete) so the next message can change just its budget, period or exclusions.
      if ((plan.tool === 'reorder_for_items' || plan.tool === 'draft_order') && plan.args.draft !== 0 && typeof plan.args.vendor_no === 'string' && plan.args.vendor_no && !plan.args.multi && (plan.tool === 'draft_order' || plan.args.draft)) {
        openNext = openReq(draftObjective({ vendor: plan.args.vendor_no, ...(Number(plan.args.budget) > 0 ? { budgetCents: Math.round(Number(plan.args.budget) * 100) } : {}), excludeOnOrder: !!plan.args.exclude_on_order, ...(Number(plan.args.weeks) > 0 ? { weeks: Number(plan.args.weeks) } : {}) }), null, 'draft prepared', now(), openNext?.revision ?? 0)
      }
      if (Object.keys(TYPED_AGENT).includes(plan.tool)) d.onState?.(stateNow(refFrom(plan.tool, full), p)); else {
        // A lookup about one item of the list just shown ("how much of the top one is left") keeps that list, so "the second one" still counts from it.
        const kept = d.state?.ref?.codes?.includes(String(plan.args.item_code ?? '')) ? d.state.ref : undefined
        // Any other answer that lists items ("my best sellers last month") is remembered in the order shown, so "the top one" and "the second one" point into it.
        const listed = (full.rows as { item_code?: unknown }[]).map((x) => x.item_code)
        const listRef = !kept && listed.length > 1 && listed.length <= MAX_REF_CODES && listed.every((x) => typeof x === 'string' && x) ? { tool: plan.tool, matched: listed.length, codes: listed as string[], asOf: full.as_of ?? null } : undefined
        d.onState?.(stateNow(kept ?? listRef, p))
      }
    }
    const shown = forModel(full, d.tools[plan.tool].def)
    // A tool whose answer is written entirely by code never shows its data to a model, so its template reads the full result (already stripped of what this role may not see), not the
    // copy minimised for a model: that copy has no vendor and no coverage note (AI_AUDIT D1). A tool a model narrates is unchanged.
    const view = d.tools[plan.tool].templateOnly ? full : shown
    seen.push(view)
    if (full.row_count === 0 && (full.note || d.tools[plan.tool].whenEmpty)) { yield* finish(full.note || d.tools[plan.tool].whenEmpty!, asked, true); return } // a tool that knows WHY it is empty says so (no history, item not stocked, ...)
    sig.planBy = plan.by === 'rule' ? 'rule' : 'model'
    const templated = plan.narrate === 'template' || d.tools[plan.tool].templateOnly || shown.report || shown.exact ? d.tools[plan.tool].template?.(view, asked) : ''
    if (templated) {
      sig.path = 'template' // a simple lookup: nothing leaves for a cloud model
      yield* finish(templated, asked)
      return
    }
    sig.path = 'model'
    const tModel = now()
    const choice = pickTier(asked, (a) => d.gateway.models.some((m) => m.alias === a && m.status === 'active')); rec.meta.tier = choice.tier
    const res = await callModel(choice.tier === 'think' ? choice.alias : agent.model_alias, { maxTokens: choice.maxTokens, messages: [...messages, { role: 'user', content: `Data returned by ${plan.tool}${s.scopeLabel ? ` for ${s.scopeLabel}` : ''} (use only this):
${JSON.stringify(shown)}` }] }, d.gateway) // not a tool-role message: there was no model tool call, and hosted APIs reject a tool message without a matching call id
    if (!res.reply) {
      const err = providerError(res.failures)
      await d.audit({ traceId, agent: agent.agent, tool: '', outcome: 'error', detail: { degraded: true, errors: res.errors, ...errorDetail(err) } })
      // The lookup worked and only the write-up failed (timeout, outage, rejection): the verified figures are still given, said to be unwritten, not a dead end.
      const stand = d.tools[plan.tool].template?.(view, asked) || (shown.row_count > 0 ? genericSummary(shown) : '')
      if (stand) { sig.path = 'template'; rec.meta.fell_back = true; for await (const e of finish(`I could not write this up in full, so here are the figures as I found them.\n${stand}`, asked)) yield e.type === 'end' ? { ...e, degraded: true } : e; return }
      yield errorEvent(err)
      yield end(true)
      return
    }
    modelUsed = `${res.model!.provider}:${res.model!.model_id}`
    rec.meta.retries += res.failures.length
    tokensIn += res.reply.tokensIn; tokensOut += res.reply.tokensOut
    cost += costUsd(res.reply.tokensIn, res.reply.tokensOut, res.model!.cost_in_per_m, res.model!.cost_out_per_m)
    rec.span('model', tModel, { alias: agent.model_alias, tier: choice.tier, model: modelUsed, tokens_in: res.reply.tokensIn, tokens_out: res.reply.tokensOut, fell_back: res.fellBack })
    if (res.fellBack) rec.meta.fell_back = true
    // A model that answers with a bare JSON object (a tool call written out as text) has narrated nothing: it is shown to nobody, and the figures stand alone.
    const bare = /^\s*[{[]/.test(res.reply.content) && (() => { try { JSON.parse(res.reply!.content); return true } catch { return false } })()
    // Nothing usable came back (empty, or a tool call written out as text): the code-written sentence from the approved figures stands in, so the screen, chart and voice all say the same thing.
    // A tool with no template of its own gets the generic code-written summary of the same approved figures, so no lookup ever ends on a blank answer.
    const stand = bare || !res.reply.content.trim() ? d.tools[plan.tool].template?.(view, asked) || (shown.row_count > 0 ? genericSummary(shown) : 'I looked, and there is nothing recorded for that, so there is nothing to report.') : ''
    if (stand) { sig.path = 'template'; yield* finish(stand, asked); return }
    if (bare) { yield end(true); return }
    yield* finish(res.reply.content, asked)
    return
  }

  // No plan: let the model ask for tools itself, still seeing only minimised results.
  while (true) {
    if (now() > deadline) { yield errorEvent(aiError('question_timeout')); return }
    const tModel = now()
    const res = await callModel(agent.model_alias, { messages, tools: specs }, d.gateway)
    rec.span('model', tModel, { alias: agent.model_alias, model: res.model ? `${res.model.provider}:${res.model.model_id}` : '', fell_back: res.fellBack }, res.reply ? 'ok' : 'error')
    if (res.fellBack) rec.meta.fell_back = true
    if (res.model) modelUsed = `${res.model.provider}:${res.model.model_id}`
    if (!res.reply) {
      const err = providerError(res.failures)
      await d.audit({ traceId, agent: agent.agent, tool: '', outcome: 'error', detail: { degraded: true, errors: res.errors, ...errorDetail(err) } })
      yield errorEvent(err)
      yield end(true)
      return
    }
    tokensIn += res.reply.tokensIn; tokensOut += res.reply.tokensOut
    cost += costUsd(res.reply.tokensIn, res.reply.tokensOut, res.model!.cost_in_per_m, res.model!.cost_out_per_m)
    if (!res.reply.toolCalls.length) { yield* finish(res.reply.content, asked); return }
    messages.push({ role: 'assistant', content: res.reply.content, toolCalls: res.reply.toolCalls })
    for (const call of res.reply.toolCalls) {
      const item = forItem(call.name, call.args, asked, agent.allowed_tools, !!s.compare)
      if ('refuse' in item) { yield { type: 'token', text: item.refuse }; yield end(); return }
      const full = yield* execTool(item.tool, item.args)
      if (!full) return
      const shown = forModel(full, d.tools[item.tool].def)
      seen.push(shown)
      if (full.row_count === 0 && (full.note || d.tools[item.tool].whenEmpty)) { yield* finish(full.note || d.tools[item.tool].whenEmpty!, asked, true); return }
      messages.push({ role: 'tool', name: call.name, tool_call_id: call.id, content: JSON.stringify(shown) })
    }
  }

  function end(degraded = false): ChatEvent {
    return { type: 'end', traceId, tokensIn, tokensOut, costUsd: cost, latencyMs: now() - t0, model: modelUsed, degraded }
  }
}
