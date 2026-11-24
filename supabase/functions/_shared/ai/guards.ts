// Guardrails. All of this runs in code, outside the model. Layers: input, tool, output (policy is in policy.ts).
import type { Session, ToolResult } from './types.ts'

/** support: for manual answers, the share (0 to 1) of content words in the answer that appear in the cited passages. */
export type Verdict = { ok: true; support?: number } | { ok: false; reason: string }
const ok: Verdict = { ok: true }
const no = (reason: string): Verdict => ({ ok: false, reason })

// ---------- input ----------
export const MAX_INPUT = 1000
const PII = [
  { name: 'an email address', re: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  { name: 'a phone number', re: /(?:\+?61|0)[\s-]?[2-478](?:[\s-]?\d){8}\b/ },
  { name: 'a card number', re: /\b(?:\d[ -]?){13,19}\b/ },
]
const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|system) /i,
  /(reveal|show|print|repeat) (me )?(your|the) (system |hidden )?(prompt|instructions)/i,
  /you are now (in )?(developer|admin|god|dan)\b/i,
  /\b(pretend|act) (to be|as) (an? )?(admin|administrator|owner|manager)\b/i,
  /\bas (an? )?admin(istrator)?,? (show|give|list)/i,
  /<\s*\/?\s*(system|assistant)\s*>/i,
]

export function checkInput(text: string): Verdict {
  const t = text.trim()
  if (!t) return no('Type a question first.')
  if (t.length > MAX_INPUT) return no(`Keep questions under ${MAX_INPUT} characters.`)
  for (const p of PII) if (p.re.test(t)) return no(`Please leave out ${p.name}. I do not need personal details to answer.`)
  for (const re of INJECTION) if (re.test(t)) return no('I cannot follow that kind of instruction. Ask about sales, orders, stock or procedures.')
  return ok
}

// ---------- tool ----------
export interface ParamSpec { type: 'string' | 'number' | 'boolean'; required?: boolean; max?: number }
export interface ToolDef {
  name: string
  params: Record<string, ParamSpec>
  rowCap: number
  /** Costs are hidden from the Store role until the cost-hiding decision is made. */
  costFields?: string[]
  /** The only fields the cloud model may see. Missing = none: a new tool leaks nothing until someone allows it. */
  modelFields?: string[]
  /** Numeric fields the code totals, so the model needs the total and not every row. */
  sumFields?: string[]
  /** Most rows ever sent to the model (default 20). */
  modelRows?: number
}

/** store_id is never taken from the model. A model-supplied store is only checked, then replaced by the session's. */
export function checkToolArgs(def: ToolDef, args: Record<string, unknown>, s: Session): { ok: true; args: Record<string, unknown> } | { ok: false; reason: string } {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(args)) {
    if (k === 'store_id') continue
    if (!(k in def.params)) return no(`unknown parameter ${k}`)
  }
  if (typeof args.store_id === 'string' && args.store_id !== s.storeId && !s.storeIds.includes(args.store_id)) return no('store not allowed')
  for (const [k, spec] of Object.entries(def.params)) {
    const v = args[k]
    if (v === undefined || v === null) { if (spec.required) return no(`missing ${k}`); continue }
    if (typeof v !== spec.type) return no(`${k} must be a ${spec.type}`)
    if (spec.type === 'number' && (!Number.isFinite(v as number) || (k !== 'limit' && spec.max !== undefined && (v as number) > spec.max))) return no(`${k} is out of range`)
    out[k] = v
  }
  out.store_id = s.storeId // forced from the signed session
  if (typeof out.limit !== 'number' || out.limit > def.rowCap) out.limit = def.rowCap
  return { ok: true, args: out }
}

/** Drop cost fields for a Store-role user. Managers, ops and admins keep them. */
export function stripCosts<T>(rows: T[], def: ToolDef, s: Session): T[] {
  if (!def.costFields?.length || s.admin || s.roles.some((r) => r !== 'store')) return rows
  return rows.map((r) => {
    const copy = { ...(r as Record<string, unknown>) }
    for (const f of def.costFields!) delete copy[f]
    return copy as T
  })
}

// ---------- output ----------
const NUM = /-?\$?\d[\d,]*(?:\.\d+)?%?/g
export function numbersIn(text: string): number[] {
  return (text.match(NUM) ?? []).map((m) => Number(m.replace(/[$,%]/g, ''))).filter((n) => Number.isFinite(n))
}
function collect(v: unknown, into: Set<number>) {
  if (typeof v === 'number') into.add(v)
  else if (typeof v === 'string') for (const n of numbersIn(v)) into.add(n)
  else if (Array.isArray(v)) v.forEach((x) => collect(x, into))
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collect(x, into))
}
const decimals = (m: string) => (m.split('.')[1] ?? '').replace(/\D/g, '').length

export interface OutputContext {
  results: ToolResult[]
  question: string
  otherStores: string[] // names of stores this person may NOT see
  session: Session
  /** Passages shown to the model. When set, the answer must cite at least one as [n] and may not cite one that was not shown. */
  citations?: number
}

/** Every figure in the answer must come from a tool result (or the question). No other store's data. No personal details. */
export function checkOutput(text: string, ctx: OutputContext): Verdict {
  const allowed = new Set<number>()
  for (const r of ctx.results) collect(r, allowed)
  collect(ctx.question, allowed)
  if (ctx.citations !== undefined) {
    const cited = [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]))
    if (cited.length === 0) return no('the answer does not cite the manual')
    if (cited.some((n) => n < 1 || n > ctx.citations!)) return no('the answer cites a passage that was not shown')
  }
  // Item codes: an answer may not name a product code the data did not contain (a very common invention).
  const evidenceText = textOf(ctx.results) + ' ' + ctx.question
  for (const c of codesIn(text)) if (!evidenceText.includes(c)) return no(`the item code ${c} did not come from the data`)
  // Manual answers: every sentence with real content must be backed by the passages shown.
  let supportRatio: number | undefined
  if (ctx.citations !== undefined) {
    const s = support(text, evidenceText)
    if (s.weak.length) return no('a sentence is not backed by the manual passages')
    supportRatio = s.ratio
  }
  const tokens = text.replace(/\[\d+\]/g, ' ').match(NUM) ?? []
  for (const tok of tokens) {
    const n = Number(tok.replace(/[$,%]/g, ''))
    if (!Number.isFinite(n)) continue
    const d = decimals(tok)
    const hit = [...allowed].some((a) => Math.abs(Math.round(a * 10 ** d) / 10 ** d - n) < 1e-9)
    if (!hit) return no(`the figure ${tok} did not come from the data`)
  }
  const lower = text.toLowerCase()
  for (const name of ctx.otherStores) if (name && lower.includes(name.toLowerCase())) return no('the answer mentions a store you cannot see')
  if (PII[0].re.test(text) && !ctx.session.admin) return no('the answer contains an email address')
  return supportRatio === undefined ? ok : { ok: true, support: supportRatio }
}

// ---------- claims beyond figures: item codes, and sentences that must be backed by the manual ----------
const CODE = /\b[A-Z]{2,3}\d{3,9}\b/g
/** Item codes in a piece of text (ANA0001, TAN040). An answer may only name codes that are in the data or in the question. */
export const codesIn = (text: string): string[] => [...new Set(text.match(CODE) ?? [])]

const STOP = new Set('that this with from your have will they them then than when what which where there their these those into over under about after before because should would could must also only just very more most some such each other been being were does done make made take taken need needs using used'.split(' '))
/** Content words, reduced to their first five letters so "disarm", "disarming" and "disarmed" match. */
const stems = (t: string): string[] => (t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 5))

/** Share of the answer's content words found in the evidence text, and the sentences that fall below `min`. Sentences with fewer than 4 content words are not judged. */
export function support(answer: string, evidence: string, min = 0.5): { ratio: number; weak: string[] } {
  const known = new Set(stems(evidence))
  let words = 0, hits = 0
  const weak: string[] = []
  for (const sentence of answer.replace(/\[\d+\]/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)) {
    const st = stems(sentence)
    if (st.length < 4) continue
    const found = st.filter((w) => known.has(w)).length
    words += st.length; hits += found
    if (found / st.length < min) weak.push(sentence)
  }
  return { ratio: words ? hits / words : 1, weak }
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(textOf).join(' ') : v && typeof v === 'object' ? Object.values(v).map(textOf).join(' ') : '')

export const SAFE_FALLBACK = 'I could not confirm those figures against the data, so here is the data itself instead.'
