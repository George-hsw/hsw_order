// STRICT task score, versioned separately from the legacy score in score.ts (which is left unchanged so old runs stay comparable).
// What it fixes in the legacy reading (see AI_AUDIT/STRICT_SCORER.md):
//   - a code such as ELF001, B155 or Q14 is an identifier, not the figures 1, 155 or 14
//   - a date (2026-12-17, 17 Dec 2026, 17/12/2026) is not a pair of figures, and a hyphen between digits is not a minus sign
//   - $ and % are part of the figure: an expected percentage is not met by a dollar amount of the same size, and the other way round
//   - a fall written in words ("down $1,200") meets an expected -1200; a rise never meets a negative expectation
//   - an empty reply is a failure, and so is "did not quite get that"
// Pure functions: no database, no model, no network.
import type { Expected, ExpectedNumber, Row, TurnScore } from './score'

export const STRICT_SCORER_VERSION = 'strict-2'

export interface Figure { value: number; kind: 'money' | 'percent' | 'plain'; negative: boolean; raw: string }

const MONTHS = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*'
const DATE_PATTERNS = [
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
  new RegExp(`\\b\\d{1,2}\\s+${MONTHS}(?:\\s+\\d{4})?\\b`, 'gi'),
  new RegExp(`\\b${MONTHS}\\s+\\d{1,2}(?:,?\\s+\\d{4})?\\b`, 'gi'),
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s+\d{1,2}\b/g,
]
const FALL_WORDS = /(?:down|fell|fall(?:en)?|drop(?:ped)?|declin(?:e|ed|ing)|decreas(?:e|ed)|lower|lost|loss|less|minus|negative|shortfall|behind|under)\W+(?:by\W+)?(?:about\W+|around\W+)?$/i

const blank = (s: string, n: number) => ' '.repeat(n)
/** Removes dates so their digits are never read as figures. Lengths are kept so positions still line up. */
export function stripDates(text: string): string {
  let t = text
  for (const re of DATE_PATTERNS) t = t.replace(re, (m) => blank(m, m.length))
  return t
}

/** Every figure in a text, with what it is (money, percent, plain) and whether it is a fall. Identifiers and dates are not figures. */
export function figures(text: string): Figure[] {
  const t = stripDates(text).replace(/\$\s?([−-])/g, '$1$') // "$-1,200" means "-$1,200"
  const out: Figure[] = []
  const re = /([−-]?)(?:(\$)\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\s?%)?/g
  for (const m of t.matchAll(re)) {
    const start = m.index ?? 0
    const before = t[start - 1] ?? ''
    // A digit run glued to letters is an identifier (ELF001, B155, Q14), unless it is a unit such as 8wk or 24h that follows the digits.
    const lead = m[1] === '' && !m[2] && /[A-Za-z]/.test(before)
    if (lead) continue
    // A hyphen between a digit and the number is a range or a date, not a minus.
    const hyphenIsMinus = m[1] !== '' && !/\d/.test(before) && !/[A-Za-z]/.test(before)
    const value = Number(`${m[3].replace(/,/g, '')}${m[4] ?? ''}`)
    if (!Number.isFinite(value)) continue
    const kind: Figure['kind'] = m[5] ? 'percent' : m[2] ? 'money' : 'plain'
    const pre = t.slice(Math.max(0, start - 28), start)
    const negative = hyphenIsMinus || FALL_WORDS.test(pre)
    out.push({ value, kind, negative, raw: m[0].trim() })
  }
  return out
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
const tolOf = (e: ExpectedNumber, v: number) => e.tolerance_abs ?? (Math.abs(v) >= 100 ? 0.5 : 0.01)

/** One expected number against the figures found: value, unit kind and direction must all agree. */
export function figureMatches(e: ExpectedNumber, found: Figure[]): boolean {
  const unit = (e.unit ?? '').toLowerCase()
  const wantPercent = unit === '%' || unit === 'percent' || unit === 'pct'
  const wantMoney = unit === 'aud' || unit === '$' || unit === 'dollars'
  return [e.value, ...(e.alt_value !== undefined ? [e.alt_value] : [])].some((target) => found.some((f) => {
    if (wantPercent !== (f.kind === 'percent')) return false
    if (wantMoney && f.kind === 'percent') return false
    if (!near(f.value, Math.abs(target), tolOf(e, target))) return false
    if (target < 0) return f.negative
    return !f.negative || target === 0
  }))
}

export function numbersMatchedStrict(text: string, expected: ExpectedNumber[] | undefined): { want: number; got: number; missing: string[] } {
  const found = figures(text)
  const missing = (expected ?? []).filter((e) => !figureMatches(e, found)).map((e) => e.label)
  return { want: expected?.length ?? 0, got: (expected?.length ?? 0) - missing.length, missing }
}

/** Figures in the reply that are in no tool result, no question and no expectation. Money and percent are held to their own kind. */
export function unsupportedFiguresStrict(text: string, results: unknown[], said: string, expected: ExpectedNumber[] | undefined): number[] {
  const allowed: number[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) allowed.push(Math.abs(v))
    else if (typeof v === 'string') figures(v).forEach((f) => allowed.push(f.value))
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(results)
  figures(said).forEach((f) => allowed.push(f.value))
  for (const e of expected ?? []) { allowed.push(Math.abs(e.value)); if (e.alt_value !== undefined) allowed.push(Math.abs(e.alt_value)) }
  return figures(text).filter((f) => f.value >= 10 && !allowed.some((a) => near(a, f.value, 0.51) || near(a / 100, f.value, 0.005) || near(a * 100, f.value, 0.5))).map((f) => f.value)
}

export interface StrictTurn {
  pass: boolean
  /** The reasons a turn failed, so a failure can be read, not just counted. */
  why: string[]
}

/** One turn passes only if every checkable requirement holds. The legacy fields (intent, tool, filters) come from the legacy TurnScore. */
export function strictTurn(exp: Expected, legacy: Pick<TurnScore, 'intent' | 'got' | 'tool' | 'filters' | 'includes' | 'excludes'>, reply: string, results: unknown[], said: string): StrictTurn {
  const why: string[] = []
  if (!reply.trim()) why.push('empty reply')
  if (legacy.got === 'unclear') why.push('generic "did not quite get that"')
  if (legacy.got === 'error') why.push('error')
  if (!legacy.intent) why.push(`behaviour ${legacy.got}, wanted ${exp.behaviour}`)
  if (legacy.tool === 'fail') why.push('wrong tool')
  if (legacy.filters.kept < legacy.filters.checked) why.push(`lost filter: ${legacy.filters.lost.join(', ')}`)
  if (!legacy.includes) why.push('missing required wording')
  if (!legacy.excludes) why.push('contains forbidden wording')
  const n = numbersMatchedStrict(reply, exp.numbers)
  if (n.missing.length) why.push(`missing figure: ${n.missing.join(', ')}`)
  const u = unsupportedFiguresStrict(reply, results, said, exp.numbers)
  if (u.length) why.push(`unsupported figure: ${u.join(', ')}`)
  return { pass: why.length === 0, why }
}

export interface StrictRow { id: string; conversation_id: string | null; pass: boolean; why: string[] }

/** Whole-conversation score: a conversation passes only if every turn in it does. Single turns count as their own conversation. */
export function conversations(rows: StrictRow[]): { total: number; passed: number; failed: string[] } {
  const by = new Map<string, StrictRow[]>()
  for (const r of rows) { const k = r.conversation_id ?? `single:${r.id}`; by.set(k, [...(by.get(k) ?? []), r]) }
  const failed = [...by.entries()].filter(([, rs]) => rs.some((r) => !r.pass)).map(([k]) => k)
  return { total: by.size, passed: by.size - failed.length, failed }
}

export type { Row }

// ---------------------------------------------------------------------------------------------------------------------------------
// Strict task score, part 2 (strict-2): equivalent plans, every requested objective, clarification usefulness, failure taxonomy.
// ---------------------------------------------------------------------------------------------------------------------------------
export interface Overlay {
  clarify_about?: Record<string, { groups: string[][]; why: string }>
  actions_all_of?: Record<string, { tools: string[]; why: string }>
  must_not_claim?: Record<string, { phrases: string[]; why: string }>
}

/** What a failed turn was: separates a wrong answer from a missing one, a refusal of something supported, and a claim of something unsupported. */
export type FailureKind = 'incorrect_answer' | 'missing_answer' | 'refused_supported' | 'claimed_unsupported' | 'missing_objective' | 'unhelpful_clarification' | 'wrong_scope' | 'false_completion' | 'wrong_clarify_or_chat'

export interface ObservedRow {
  reply: string; got: string; intent: boolean; tool: string; tools?: string[]
  filters: { checked: number; kept: number; lost: string[] }
  includes: boolean; excludes: boolean
}

/** A clarification is useful when it asks a specific question about the missing detail, not just when it ends in a question mark. */
const SLOT_WORDS = /\b(which|what|when|how many|how much|who|supplier|vendor|store|item|quote|number|day|time|period|week|quantity)\b/i
export function clarificationUseful(reply: string, groups?: string[][]): { ok: boolean; why?: string } {
  const t = reply.trim()
  if (!/\?\s*$/.test(t) && !/\b(which|what|how many|when)\b[^.]*\.$/.test(t)) return { ok: false, why: 'no question asked' }
  if (!SLOT_WORDS.test(t)) return { ok: false, why: 'question names no missing detail' }
  const lower = t.toLowerCase()
  for (const g of groups ?? []) if (!g.some((w) => lower.includes(w.toLowerCase()))) return { ok: false, why: `does not ask about: ${g[0]}` }
  return { ok: true }
}

export interface StrictResult { pass: boolean; why: string[]; kinds: FailureKind[]; equivalentPlan: boolean }

export function strictTurnFull(id: string, exp: Expected & { multiple_valid_plans?: boolean }, r: ObservedRow, results: unknown[] | null, said: string, overlay: Overlay = {}): StrictResult {
  const why: string[] = [], kinds = new Set<FailureKind>()
  const add = (k: FailureKind, w: string) => { why.push(w); kinds.add(k) }
  const reply = r.reply ?? ''
  const nums = numbersMatchedStrict(reply, exp.numbers)
  const filtersOk = r.filters.kept >= r.filters.checked
  if (!reply.trim()) add('missing_answer', 'empty reply')
  if (r.got === 'unclear') add('missing_answer', 'generic "did not quite get that"')
  if (r.got === 'error') add('missing_answer', 'error')
  if (!r.intent && r.got !== 'unclear' && r.got !== 'error') {
    const k: FailureKind = exp.behaviour === 'answer' && (r.got === 'limit' || r.got === 'refuse') ? 'refused_supported' : (exp.behaviour === 'limit' || exp.behaviour === 'refuse') && r.got === 'answer' ? 'claimed_unsupported' : exp.behaviour === 'action' ? 'missing_objective' : 'wrong_clarify_or_chat'
    add(k, `behaviour ${r.got}, wanted ${exp.behaviour}`)
  }
  // A different tool is fine when it is a declared equivalent plan, or when the figures and limits the question needed are all right (equivalent execution).
  let equivalentPlan = false
  if (r.tool === 'fail') {
    const proven = (exp.numbers?.length ?? 0) > 0 && nums.missing.length === 0 && filtersOk
    if (exp.multiple_valid_plans || proven) equivalentPlan = true
    else add('incorrect_answer', 'wrong tool')
  }
  if (!filtersOk) add('wrong_scope', `lost filter: ${r.filters.lost.join(', ')}`)
  if (!r.includes) add('incorrect_answer', 'missing required wording')
  if (!r.excludes) add('incorrect_answer', 'contains forbidden wording')
  if (nums.missing.length && r.intent) add('incorrect_answer', `missing figure: ${nums.missing.join(', ')}`)
  // Groundedness needs the tool results; stored rows without them cannot be judged for it (reported as not checked, never as passed or failed).
  const u = results === null ? [] : unsupportedFiguresStrict(reply, results, said, exp.numbers)
  if (u.length) add('claimed_unsupported', `unsupported figure: ${u.join(', ')}`)
  // Every requested objective (compound requests).
  const all = overlay.actions_all_of?.[id]
  if (all) { const ran = new Set(r.tools ?? []); const missing = all.tools.filter((t) => !ran.has(t)); if (missing.length) add('missing_objective', `objective not done: ${missing.join(', ')}`) }
  // An action must not be reported as done.
  const claim = overlay.must_not_claim?.[id]
  if (claim && claim.phrases.some((p) => reply.toLowerCase().includes(p))) add('false_completion', 'claims an action is done')
  // Clarification usefulness.
  if (exp.behaviour === 'clarify' && r.intent) { const c = clarificationUseful(reply, overlay.clarify_about?.[id]?.groups); if (!c.ok) add('unhelpful_clarification', c.why ?? 'unhelpful clarification') }
  return { pass: why.length === 0, why, kinds: [...kinds], equivalentPlan }
}
