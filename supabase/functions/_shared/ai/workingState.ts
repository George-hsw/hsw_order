// The compact, typed working state of a chat: what the person is asking about (the constraints in force) and a reference to the result they were last shown.
// It is stored with each turn in the person's OWN chat row (row-level security), so it is per user, per store and per chat, and it is read back through parseState, which
// rebuilds it field by field: nothing in a stored row can grant access or add a filter the typed contract does not define. It carries no figures to speak.
import type { Constraints, Intent, ItemFilter, Unsupported } from './constraints.ts'
import type { ToolResult } from './types.ts'
import { draftObjective, type OpenRequest } from './pending.ts'

export const STATE_VERSION = 1
export interface ResultRef {
  tool: string
  /** How many items matched, and (when it is small enough to keep whole) exactly which: "the second one", "of these". Over the limit only the filters survive, and they re-run the same set. */
  matched: number
  codes?: string[]
  asOf: string | null
  weeks?: number[]
}
/** The lookup that produced the last answer and its plain arguments, so a correction that only changes the period ("actually 12 weeks") can run the same lookup again. */
export interface LastPlan { tool: string; args: Record<string, string | number> }
/** A question George asked back and has not had answered: which range a word means. A later turn that does not answer it is told this is still open, never answered store-wide. */
export interface PendingClarification { kind: 'range'; word: string; q: string }
export interface WorkingState { v: 1; c: Constraints; ref?: ResultRef; p?: LastPlan; pend?: PendingClarification; /** The unfinished or just-finished draft request (pending.ts): what was asked, so a bare answer or a correction changes only its own field. */ open?: OpenRequest; at: string }
/** A chat older than this starts fresh: stock and sales will have moved on. */
export const STATE_MAX_AGE_MS = 24 * 3600 * 1000
export const MAX_REF_CODES = 100

const INTENTS: readonly Intent[] = ['sales', 'series', 'stock', 'reorder']
const UNSUPPORTED: readonly Unsupported[] = ['prior_year_item', 'item_gp', 'window_days', 'promo_flag']
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

export function parseState(raw: unknown, now: number = Date.now()): WorkingState | null {
  const o = raw as { v?: unknown; c?: Record<string, unknown>; ref?: Record<string, unknown>; at?: unknown } | null
  if (!o || typeof o !== 'object' || o.v !== STATE_VERSION || !o.c || typeof o.c !== 'object' || typeof o.at !== 'string') return null
  const at = Date.parse(o.at)
  if (!Number.isFinite(at) || now - at > STATE_MAX_AGE_MS || at - now > 5 * 60 * 1000) return null
  const c = o.c
  const items: ItemFilter[] = []
  for (const i of Array.isArray(c.items) ? c.items.slice(0, 4) : []) {
    const f = i as { op?: unknown; value?: unknown; implicit?: unknown }
    if ((f.op === 'starts_with' || f.op === 'description_contains') && isStr(f.value, 60)) items.push({ op: f.op, value: f.value, implicit: f.implicit === true })
  }
  const stock = c.stock as { op?: unknown; n?: unknown } | undefined
  const clean: Constraints = {
    items,
    exactCodes: (Array.isArray(c.exactCodes) ? c.exactCodes : []).filter((x): x is string => isStr(x, 40)).slice(0, 20),
    ...(isNum(c.weeks) && c.weeks >= 1 && c.weeks <= 26 ? { weeks: Math.trunc(c.weeks) } : {}),
    ...(stock && (stock.op === 'lt' || stock.op === 'lte') && isNum(stock.n) ? { stock: { op: stock.op, n: stock.n } } : {}),
    excludeOnOrder: c.excludeOnOrder === true, zeroSales: c.zeroSales === true, onOrderOnly: c.onOrderOnly === true, soldOnly: c.soldOnly === true, overstock: c.overstock === true,
    unsupported: (Array.isArray(c.unsupported) ? c.unsupported : []).filter((x): x is Unsupported => UNSUPPORTED.includes(x as Unsupported)),
    ambiguous: (Array.isArray(c.ambiguous) ? c.ambiguous : []).filter((x): x is string => isStr(x, 40)).slice(0, 3),
    ...(INTENTS.includes(c.intent as Intent) ? { intent: c.intent as Intent } : {}),
    ...(c.groupBy === 'category' || c.groupBy === 'division' || c.groupBy === 'vendor' ? { groupBy: c.groupBy } : {}),
    ...(isNum(c.coverBelow) ? { coverBelow: c.coverBelow } : {}), ...(isNum(c.coverAbove) ? { coverAbove: c.coverAbove } : {}),
    ...(isStr(c.vendor, 20) ? { vendor: c.vendor } : {}),
  }
  const r = o.ref
  const ref: ResultRef | undefined = r && isStr(r.tool, 40) && isNum(r.matched)
    ? { tool: r.tool, matched: Math.max(0, Math.trunc(r.matched)), ...(Array.isArray(r.codes) ? { codes: r.codes.filter((x): x is string => isStr(x, 40)).slice(0, MAX_REF_CODES) } : {}), asOf: typeof r.asOf === 'string' ? r.asOf.slice(0, 40) : null, ...(Array.isArray(r.weeks) ? { weeks: r.weeks.filter(isNum).slice(0, 26) } : {}) }
    : undefined
  const lp = (o as { p?: { tool?: unknown; args?: unknown } }).p
  let p: LastPlan | undefined
  if (lp && isStr(lp.tool, 40) && /^[a-z_]+$/.test(lp.tool) && lp.args && typeof lp.args === 'object' && !Array.isArray(lp.args)) {
    const args: Record<string, string | number> = {}
    for (const [k, v] of Object.entries(lp.args as Record<string, unknown>).slice(0, 8)) if (/^[a-z_]{1,30}$/.test(k) && (isNum(v) || isStr(v, 60))) args[k] = v
    p = { tool: lp.tool, args }
  }
  const pd = (o as { pend?: { kind?: unknown; word?: unknown; q?: unknown } }).pend
  const pend: PendingClarification | undefined = pd && pd.kind === 'range' && isStr(pd.word, 40) && isStr(pd.q, 300) ? { kind: 'range', word: pd.word, q: pd.q } : undefined
  // The open request is rebuilt from its plain fields through the same constructor that made it: nothing stored can add a field the typed request does not define.
  const op = (o as { open?: { kind?: unknown; needs?: unknown; asked?: unknown; revision?: unknown; at?: unknown; objective?: { selectors?: unknown; budgetCents?: unknown; exclusions?: unknown; period?: { weeks?: unknown } } } }).open
  const ob = op?.objective
  const vendorSel = (Array.isArray(ob?.selectors) ? ob!.selectors : []).find((x: { kind?: unknown; value?: unknown }) => x?.kind === 'vendor' && isStr(x.value, 20)) as { value: string } | undefined
  const open: OpenRequest | undefined = op && ob && op.kind === 'draft' && (op.needs === 'vendor' || op.needs === null) && isStr(op.asked, 300) && isStr(op.at, 40) && Number.isFinite(Date.parse(op.at)) && isNum(op.revision) && op.revision >= 0 && op.revision < 50
    ? { v: 1, kind: 'draft', needs: op.needs, asked: op.asked, revision: Math.trunc(op.revision), at: op.at,
        objective: draftObjective({ ...(vendorSel ? { vendor: vendorSel.value } : {}), ...(isNum(ob.budgetCents) && ob.budgetCents > 0 && ob.budgetCents <= 1_000_000_000 ? { budgetCents: Math.trunc(ob.budgetCents) } : {}), excludeOnOrder: Array.isArray(ob.exclusions) && ob.exclusions.includes('on_order'), ...(isNum(ob.period?.weeks) && ob.period!.weeks >= 1 && ob.period!.weeks <= 26 ? { weeks: Math.trunc(ob.period!.weeks as number) } : {}) }) }
    : undefined
  return { v: STATE_VERSION, c: clean, ...(ref ? { ref } : {}), ...(p ? { p } : {}), ...(pend ? { pend } : {}), ...(open ? { open } : {}), at: o.at }
}

/** The newest valid state in a chat's stored turns. */
export function stateFrom(turns: unknown, now: number = Date.now()): WorkingState | undefined {
  if (!Array.isArray(turns)) return undefined
  for (let i = turns.length - 1; i >= 0; i--) { const w = parseState((turns[i] as { w?: unknown } | null)?.w, now); if (w) return w }
  return undefined
}

/** A reference to what a typed tool just showed. The codes are kept only when every match fits; otherwise the filters alone say which set it was. */
export function refFrom(tool: string, r: ToolResult): ResultRef | undefined {
  const ev = r.evidence
  if (!ev) return undefined
  const codes = (r.rows as { item_code?: unknown }[]).map((x) => x.item_code).filter((x): x is string => typeof x === 'string')
  return { tool, matched: ev.matched, ...(ev.matched === codes.length && codes.length > 0 && codes.length <= MAX_REF_CODES ? { codes } : {}), asOf: r.as_of ?? null, ...(ev.weeks?.keys?.length ? { weeks: ev.weeks.keys.slice(0, 26) } : {}) }
}
