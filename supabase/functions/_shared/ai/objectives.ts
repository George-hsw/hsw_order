// A request that asks for several things ("check which products are running low, exclude anything already ordered, recommend purchases within $2,000 and remind me tomorrow
// to review the draft") is several objectives, each taken on its own: its own lookup, preview, confirmation and status. Neither is ever folded into the other's text, so an order
// can never end up as the wording of a reminder, and a reminder can never imply that something it depends on was done when it was not.
// Pure: no database, no model. It splits, classifies, links dependencies and says "it" out loud; what each part may do is still decided by the tools, the policy and the confirmation
// that every part goes through.
import { itemToOrder, keywordRoute, splitQuestion } from './router.ts'

export type ObjectiveKind = 'read' | 'recommend' | 'draft' | 'order' | 'reminder'
export interface Objective {
  kind: ObjectiveKind
  text: string
  /** Index of the objective this one needs to have succeeded first, when it refers to its result ("the draft", "it") or is a budgeted recommendation made from a list. */
  dependsOn?: number
  /** Set by the semantic planner: the typed operation and arguments already resolved for this part. */
  step?: import('./understand.ts').Step
}
export interface Objectives {
  /** The objectives in the order the person gave them. */
  parts: Objective[]
  /** The item an order objective names, so "it" in a reminder can be said out loud. */
  item: string
}

const REMIND = /\b(?:remind me|set\s+(?:me\s+)?(?:a\s+|an\s+)?reminder|add\s+(?:a\s+|an\s+)?reminder|make\s+(?:me\s+)?(?:a\s+|an\s+)?reminder)\b/i
const STARTS_CLAUSE = /^(?:please\s+)?(?:check|show|find|list|which|what|how|recommend|suggest|exclude|leave|skip|only|just|put|add|order|re-?order|draft|prepare|create|make|build|remind|set|give|tell|buy|work out|and)\b/i
const MODIFIER = /^(?:and\s+)?(?:exclude|leave\s+out|skip|without|except|not\s+(?:the|any|anything)|ignoring|only|just|within|under|up to|no more than|budget)\b/i
const BUDGET = /\$\s?\d[\d,]*(?:\.\d{1,2})?/
const LOW = /\b(?:running (?:low|out|short)|run(?:ning)? out|low (?:on )?stock|(?:needs?|need to be) (?:re-?)?order(?:ed|ing)?|what (?:should|do) (?:i|we) (?:re-?)?order)\b/i
const REFERS = /\b(?:it|that|them|those|these|the draft|the order|the list|the recommendation|the purchases?)\b/i

const classify = (clause: string): ObjectiveKind | 'modifier' => {
  if (REMIND.test(clause)) return 'reminder'
  if (MODIFIER.test(clause.trim())) return 'modifier'
  if (itemToOrder(clause)) return 'order'
  if (/\b(?:draft|prepare|create|make|build|put together)\b[^.?]*\border\b/i.test(clause)) return 'draft'
  if (/\b(?:recommend|suggest|buy|purchases?|what to (?:buy|order))\b/i.test(clause)) return 'recommend'
  return 'read'
}

/** Clause boundaries: a comma, semicolon, "and", "then" or "also", where what follows starts like a new instruction. */
function clauses(text: string): string[] {
  const cuts: number[] = []
  const re = /\s*(?:,|;)\s*(?:(?:and|then|also)\s+)?|\s+(?:and then|and also|and|then|also|plus)\s+/gi
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    const rest = text.slice(at + m[0].length)
    if (rest.length >= 4 && STARTS_CLAUSE.test(rest)) cuts.push(at, at + m[0].length)
  }
  if (!cuts.length) return [text]
  const out: string[] = []; let from = 0
  for (let i = 0; i < cuts.length; i += 2) { out.push(text.slice(from, cuts[i]).trim()); from = cuts[i + 1] }
  out.push(text.slice(from).trim())
  return out.filter((c) => c.length >= 3)
}

const resolveIt = (clause: string, item: string) => clause.replace(/\b(?:it|that|those|them)\b(?!\s+(?:on|at|by|in|next|this|tomorrow|today))/i, `the ${item} order`)

/**
 * A request that only asks (several lookups, no order, draft or reminder). Each clause is its own objective with its own metric, selection, period, grouping and output, because each runs as its
 * own question; a clause that points back ("those", "them", "it", "the decline") depends on the one before and is the only one that builds on its answer. Taken only when it is not already the
 * ordinary two-part question for two different areas, and only when at least two clauses are lookups George can place: otherwise the usual handling stands. A clause nothing can answer is reported as such, never dropped.
 */
function readsOnly(text: string, parts: Objective[]): Objectives | null {
  if (parts.length > 6 || !parts.every((p) => p.kind === 'read' || p.kind === 'recommend')) return null
  if (parts.length < 3 && splitQuestion(text)) return null
  if (parts.filter((p) => keywordRoute(p.text) !== null).length < 2) return null // a part the keywords cannot place is still its own question (and says so if it cannot be answered), but two real lookups must anchor the split
  parts.forEach((p, i) => { if (i > 0 && REFERS.test(p.text)) p.dependsOn = i - 1 })
  return { parts, item: '' }
}

/** Splits a request into its objectives when it holds at least two and at least one of them acts (an order, a draft, a recommendation with money, or a reminder beside one of those). */
export function splitObjectives(q: string): Objectives | null {
  const text = q.trim()
  if (text.length < 12 || text.length > 500) return null
  const raw = clauses(text)
  if (raw.length < 2) return null
  const parts: Objective[] = []
  let afterReminder = false
  for (const c of raw) {
    const k = classify(c)
    // What follows "remind me ..." is, unless it puts an item on an order, the rest of the reminder's own words ("remind me to call Pat and check sales").
    if (afterReminder && k !== 'order') { parts[parts.length - 1].text += `, ${c}`; continue }
    if (k === 'modifier') { if (!parts.length) return null; parts[parts.length - 1].text += `, ${c}`; continue }
    parts.push({ kind: k, text: c })
    afterReminder = k === 'reminder'
  }
  if (parts.length < 2) return null
  const acts = parts.some((p) => p.kind === 'order' || p.kind === 'draft' || (p.kind === 'recommend' && BUDGET.test(p.text)))
  if (!acts) return readsOnly(text, parts)
  // A reminder alone with nothing to order beside it is the usual single reminder (and a read with a reminder is two topics, left to the usual handling).
  if (parts.every((p) => p.kind === 'reminder' || p.kind === 'read')) return null

  const orderIdx = parts.findIndex((p) => p.kind === 'order')
  const item = orderIdx >= 0 ? itemToOrder(parts[orderIdx].text)!.item_code : ''
  parts.forEach((p, i) => {
    if (p.kind === 'reminder') {
      const refers = REFERS.test(p.text) // read before "it" is replaced by the item's name
      if (item) p.text = resolveIt(p.text, item)
      const prev = [...parts.slice(0, i).keys()].reverse().find((j) => ['order', 'draft', 'recommend'].includes(parts[j].kind))
      if (prev !== undefined && refers) p.dependsOn = prev
    } else if (p.kind === 'draft' || p.kind === 'recommend') {
      const prev = i > 0 && parts[i - 1].kind === 'read' ? i - 1 : undefined
      if (prev !== undefined) p.dependsOn = prev
    }
  })
  // A budgeted recommendation or draft after a "running low" check is one chain: the check becomes a reorder list (same exclusions), the recommendation drafts from that list within the money.
  parts.forEach((p, i) => {
    const dep = p.dependsOn !== undefined ? parts[p.dependsOn] : null
    if ((p.kind === 'draft' || p.kind === 'recommend') && BUDGET.test(p.text) && dep && dep.kind === 'read' && LOW.test(dep.text)) {
      const mods = dep.text.split(/,\s*/).slice(1)
      dep.text = `what should I reorder${mods.length ? `, ${mods.join(', ')}` : ''}`
      p.text = `prepare a draft within a budget of ${p.text.match(BUDGET)![0].replace(/\s/g, '')}`
      p.kind = 'draft'; void i
    }
  })
  return { parts, item }
}

/** One plain sentence saying what is about to happen, before any part runs. No figures: nothing here is measured. */
export const objectivesLead = (o: Objectives): string => {
  const say = (p: Objective, i: number) => `${i + 1}) ${p.kind === 'order' ? `put ${o.item || 'the item'} on an order` : p.kind === 'reminder' ? 'set the reminder' : p.kind === 'draft' ? 'prepare the draft' : p.kind === 'recommend' ? 'recommend purchases' : 'check the figures'}`
  if (o.parts.every((p) => p.kind === 'read' || p.kind === 'recommend')) return `That is ${['zero', 'one', 'two', 'three', 'four', 'five', 'six'][o.parts.length] ?? 'several'} questions, so I will answer them one at a time, each on its own: ${o.parts.map((p, i) => `${i + 1}) “${p.text.slice(0, 60)}”`).join(', ')}.`
  return `That is ${['zero', 'one', 'two', 'three', 'four', 'five', 'six'][o.parts.length] ?? 'several'} requests, so I will take them one at a time: ${o.parts.map(say).join(', ')}. Nothing is saved until you confirm each one.`
}

/** What happened to one objective, read from the events it produced. */
export type Outcome = 'done' | 'asked' | 'failed'
export interface ObjectiveEvent { type: string; tool?: string; result?: { draft?: unknown; reminder?: unknown; action?: unknown; row_count?: number } }

export function outcomeOf(events: ObjectiveEvent[]): { outcome: Outcome; prepared: boolean } {
  const ends = events.filter((e) => e.type === 'tool_end')
  const blocked = events.some((e) => e.type === 'guardrail_block' || e.type === 'error')
  const prepared = ends.some((e) => !!(e.result?.draft || e.result?.reminder || e.result?.action))
  if (ends.length && !blocked) return { outcome: 'done', prepared }
  if (!ends.length && !blocked && events.some((e) => e.type === 'token')) return { outcome: 'asked', prepared: false }
  return { outcome: 'failed', prepared: false }
}

/** An objective needs its prerequisite to have actually been prepared (a draft or a reminder is "prepared"; a lookup is "done"). */
export function prerequisiteMet(needs: ObjectiveKind, prior: { outcome: Outcome; prepared: boolean }): boolean {
  return needs === 'read' ? prior.outcome === 'done' : prior.outcome === 'done' && prior.prepared
}

/** The closing status, one line per objective, in plain words, so a reminder can never be read as proof that an order exists. */
export function statusLines(o: Objectives, results: { outcome: Outcome | 'skipped'; prepared?: boolean }[]): string {
  const onlyAsks = o.parts.every((p) => p.kind === 'read' || p.kind === 'recommend') // a request that only asks: each part is named by its own words
  const name = (p: Objective) => (p.kind === 'order' ? `the order for ${o.item}` : p.kind === 'reminder' ? 'the reminder' : p.kind === 'draft' ? 'the draft' : p.kind === 'recommend' && !onlyAsks ? 'the recommendation' : onlyAsks ? `“${p.text.slice(0, 60)}”` : 'the check')
  return o.parts.map((p, i) => {
    const r = results[i]
    const s = !r ? 'not run' : r.outcome === 'skipped' ? `not prepared, because ${name(o.parts[p.dependsOn ?? 0])} was not` : r.outcome === 'done' ? (r.prepared ? 'prepared for you to confirm, not saved or sent yet' : p.kind === 'read' ? 'done' : 'not prepared (I could not make one from that, so nothing was saved)') : r.outcome === 'asked' ? 'waiting for your answer' : 'not done'
    return `${i + 1}) ${name(p)}: ${s}`
  }).join('\n')
}
