// Guardrails. All of this runs in code, outside the model. Layers: input, tool, output (policy is in policy.ts).
import type { Session, ToolResult } from './types.ts'

export type Verdict = { ok: true } | { ok: false; reason: string }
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
  return ok
}

export const SAFE_FALLBACK = 'I could not confirm those figures against the data, so here is the data itself instead.'
