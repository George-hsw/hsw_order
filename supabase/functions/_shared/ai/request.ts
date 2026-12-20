// The unified, versioned request contract (V10): every analytical request, whether it was read by rules (mode A), by the model-assisted reader (mode B) or by the structured
// semantic planner (mode C), text or voice, is represented as ONE BusinessRequest before anything is executed, and is checked against what actually ran.
//
// What it never carries: who the person is, their roles, or which stores they may see. Those are decided by the server from the sign-in. A request may NAME a store ("Bravo")
// but only as a selector, which the server resolves against the stores that person is allowed to see; a name outside that set is rejected, never widened.
// Pure: no database, no model. Runtime validation is strict: unknown keys, wrong types and out-of-range values are rejected, so nothing a model writes can add a field.
import type { Constraints, ItemFilter } from './constraints.ts'
import { typedPlan } from './constraints.ts'

export const REQUEST_VERSION = 1

export const DOMAINS = ['sales', 'inventory', 'orders', 'purchasing', 'promotions', 'stocktake', 'quotes', 'labels', 'operations', 'analytics', 'planner', 'help', 'conversation'] as const
export type Domain = (typeof DOMAINS)[number]
export const OBJECTIVE_KINDS = ['read', 'recommend', 'draft', 'order', 'reminder', 'explain', 'chat'] as const
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number]
export const METRICS = ['sales', 'units', 'stock_on_hand', 'on_order', 'cover_weeks', 'weekly_rate', 'reorder_qty', 'cost', 'budget_spend', 'count', 'trend'] as const
export type Metric = (typeof METRICS)[number]
export const DIMENSIONS = ['item', 'vendor', 'category', 'division', 'store', 'week'] as const
export type Dimension = (typeof DIMENSIONS)[number]
export const SELECTOR_KINDS = ['item_prefix', 'item_code', 'description', 'vendor', 'category', 'division', 'store'] as const
export type SelectorKind = (typeof SELECTOR_KINDS)[number]
export const FILTER_FIELDS = ['stock_on_hand', 'cover_weeks', 'on_order', 'units', 'sales'] as const
export const OPERATORS = ['lt', 'lte', 'gt', 'gte', 'eq'] as const
export const EXCLUSIONS = ['on_order', 'zero_sales', 'blocked'] as const
export const ACTIONS = ['draft_order', 'add_to_order', 'reminder'] as const
export const OUTPUTS = ['summary', 'table', 'chart', 'voice'] as const

export interface Selector { kind: SelectorKind; value: string }
export interface Filter { field: (typeof FILTER_FIELDS)[number]; op: (typeof OPERATORS)[number]; value: number }
export interface Reference { phrase: string; resolvedTo?: string }
export interface Objective {
  id: string
  kind: ObjectiveKind
  domain: Domain
  metrics: Metric[]
  dimensions: Dimension[]
  selectors: Selector[]
  filters: Filter[]
  exclusions: (typeof EXCLUSIONS)[number][]
  /** Whole completed weeks looked back, and an optional comparison period. */
  period?: { weeks: number; compare?: 'previous' | 'last_year' }
  sort?: { by: Metric; dir: 'asc' | 'desc' }
  rank?: number
  /** A spending limit in whole cents (computed from dollars the person typed; never written by a model's arithmetic). */
  budgetCents?: number
  forecastWeeks?: number
  output?: (typeof OUTPUTS)[number]
  /** Ids of objectives that must have succeeded first. */
  dependsOn: string[]
  action?: { type: (typeof ACTIONS)[number]; qty?: number; itemCode?: string; vendor?: string; when?: string }
  /** A save, an order or a reminder is only ever prepared; the person confirms it. Always true for an action. */
  needsConfirmation: boolean
  /** True when the answer must be backed by tool evidence (every figure). Always true for a read. */
  evidenceRequired: boolean
}
export interface BusinessRequest {
  v: typeof REQUEST_VERSION
  /** What the person said, kept for the audit and for comparing the plan back to it. */
  text: string
  channel: 'text' | 'voice'
  objectives: Objective[]
  /** What is still needed before anything can run (one entry per question to ask). */
  missing: string[]
  /** Words that could mean different things in the person's data. */
  ambiguity: { term: string; options: string[] }[]
  references: Reference[]
}

const MAX_OBJECTIVES = 4
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const SAFE = /^[A-Za-z0-9][A-Za-z0-9 .&'’/-]{0,59}$/
const inEnum = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)
const onlyKeys = (o: Record<string, unknown>, allowed: string[], where: string, errs: string[]) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) errs.push(`${where}: unknown field “${k}”`) }
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export type Validated = { ok: true; request: BusinessRequest } | { ok: false; errors: string[] }

/** Strict runtime validation of anything claiming to be a BusinessRequest (a model's output, a stored copy). Returns a clean copy built field by field. */
export function validateBusinessRequest(raw: unknown, now: { text?: string; channel?: 'text' | 'voice' } = {}): Validated {
  const errs: string[] = []
  if (!isObj(raw)) return { ok: false, errors: ['the request is not an object'] }
  onlyKeys(raw, ['v', 'text', 'channel', 'objectives', 'missing', 'ambiguity', 'references'], 'request', errs)
  if (raw.v !== undefined && raw.v !== REQUEST_VERSION) errs.push(`unsupported version ${String(raw.v)}`)
  const objectives: Objective[] = []
  const list = arr(raw.objectives)
  if (!list.length) errs.push('at least one objective is needed')
  if (list.length > MAX_OBJECTIVES) errs.push(`at most ${MAX_OBJECTIVES} objectives`)
  const ids = new Set<string>()
  list.slice(0, MAX_OBJECTIVES).forEach((o, i) => {
    const w = `objective ${i + 1}`
    if (!isObj(o)) { errs.push(`${w}: not an object`); return }
    onlyKeys(o, ['id', 'kind', 'domain', 'metrics', 'dimensions', 'selectors', 'filters', 'exclusions', 'period', 'sort', 'rank', 'budgetCents', 'forecastWeeks', 'output', 'dependsOn', 'action', 'needsConfirmation', 'evidenceRequired'], w, errs)
    const id = typeof o.id === 'string' && /^[a-z0-9_]{1,12}$/.test(o.id) ? o.id : `o${i + 1}`
    if (ids.has(id)) errs.push(`${w}: duplicate id`)
    ids.add(id)
    if (!inEnum(OBJECTIVE_KINDS, o.kind)) errs.push(`${w}: kind must be one of ${OBJECTIVE_KINDS.join(', ')}`)
    if (!inEnum(DOMAINS, o.domain)) errs.push(`${w}: domain must be one of ${DOMAINS.join(', ')}`)
    const metrics = arr(o.metrics).filter((m): m is Metric => { const ok = inEnum(METRICS, m); if (!ok) errs.push(`${w}: unknown metric`); return ok }).slice(0, 6)
    const dimensions = arr(o.dimensions).filter((m): m is Dimension => { const ok = inEnum(DIMENSIONS, m); if (!ok) errs.push(`${w}: unknown dimension`); return ok }).slice(0, 3)
    const selectors: Selector[] = []
    for (const s of arr(o.selectors).slice(0, 6)) {
      if (!isObj(s) || !inEnum(SELECTOR_KINDS, s.kind) || typeof s.value !== 'string' || !SAFE.test(s.value.trim())) { errs.push(`${w}: a selector is not valid`); continue }
      onlyKeys(s, ['kind', 'value'], `${w} selector`, errs)
      selectors.push({ kind: s.kind, value: s.value.trim() })
    }
    const filters: Filter[] = []
    for (const f of arr(o.filters).slice(0, 6)) {
      if (!isObj(f) || !inEnum(FILTER_FIELDS, f.field) || !inEnum(OPERATORS, f.op) || typeof f.value !== 'number' || !Number.isFinite(f.value) || Math.abs(f.value) > 1e9) { errs.push(`${w}: a filter is not valid`); continue }
      onlyKeys(f, ['field', 'op', 'value'], `${w} filter`, errs)
      filters.push({ field: f.field, op: f.op, value: f.value })
    }
    const exclusions = arr(o.exclusions).filter((x): x is (typeof EXCLUSIONS)[number] => { const ok = inEnum(EXCLUSIONS, x); if (!ok) errs.push(`${w}: unknown exclusion`); return ok }).slice(0, 3)
    let period: Objective['period']
    if (o.period !== undefined) {
      const p = o.period
      if (!isObj(p) || typeof p.weeks !== 'number' || !Number.isInteger(p.weeks) || p.weeks < 1 || p.weeks > 26 || (p.compare !== undefined && p.compare !== 'previous' && p.compare !== 'last_year')) errs.push(`${w}: the period must be 1 to 26 whole weeks`)
      else { onlyKeys(p, ['weeks', 'compare'], `${w} period`, errs); period = { weeks: p.weeks, ...(p.compare ? { compare: p.compare as 'previous' | 'last_year' } : {}) } }
    }
    let sort: Objective['sort']
    if (o.sort !== undefined) {
      const s = o.sort
      if (!isObj(s) || !inEnum(METRICS, s.by) || (s.dir !== 'asc' && s.dir !== 'desc')) errs.push(`${w}: the sort is not valid`)
      else sort = { by: s.by, dir: s.dir }
    }
    const rank = o.rank === undefined ? undefined : typeof o.rank === 'number' && Number.isInteger(o.rank) && o.rank >= 1 && o.rank <= 50 ? o.rank : (errs.push(`${w}: rank must be 1 to 50`), undefined)
    const budgetCents = o.budgetCents === undefined ? undefined : typeof o.budgetCents === 'number' && Number.isInteger(o.budgetCents) && o.budgetCents > 0 && o.budgetCents <= 1e9 ? o.budgetCents : (errs.push(`${w}: the budget must be a positive whole number of cents`), undefined)
    const forecastWeeks = o.forecastWeeks === undefined ? undefined : typeof o.forecastWeeks === 'number' && Number.isInteger(o.forecastWeeks) && o.forecastWeeks >= 1 && o.forecastWeeks <= 26 ? o.forecastWeeks : (errs.push(`${w}: forecast weeks must be 1 to 26`), undefined)
    const output = o.output === undefined ? undefined : inEnum(OUTPUTS, o.output) ? o.output : (errs.push(`${w}: unknown output`), undefined)
    const dependsOn = arr(o.dependsOn).filter((x): x is string => typeof x === 'string' && /^[a-z0-9_]{1,12}$/.test(x)).slice(0, 3)
    let action: Objective['action']
    if (o.action !== undefined) {
      const a = o.action
      if (!isObj(a) || !inEnum(ACTIONS, a.type)) errs.push(`${w}: unknown action`)
      else {
        onlyKeys(a, ['type', 'qty', 'itemCode', 'vendor', 'when'], `${w} action`, errs)
        action = { type: a.type,
          ...(typeof a.qty === 'number' && Number.isInteger(a.qty) && a.qty > 0 && a.qty <= 100000 ? { qty: a.qty } : {}),
          ...(typeof a.itemCode === 'string' && /^[A-Za-z0-9]{2,12}$/.test(a.itemCode) ? { itemCode: a.itemCode.toUpperCase() } : {}),
          ...(typeof a.vendor === 'string' && /^[A-Za-z0-9]{1,12}$/.test(a.vendor) ? { vendor: a.vendor.toUpperCase() } : {}),
          ...(typeof a.when === 'string' && a.when.length <= 60 ? { when: a.when } : {}) }
      }
    }
    if (inEnum(OBJECTIVE_KINDS, o.kind) && inEnum(DOMAINS, o.domain)) {
      const acting = ['draft', 'order', 'reminder'].includes(o.kind)
      objectives.push({ id, kind: o.kind, domain: o.domain, metrics, dimensions, selectors, filters, exclusions,
        ...(period ? { period } : {}), ...(sort ? { sort } : {}), ...(rank ? { rank } : {}), ...(budgetCents ? { budgetCents } : {}), ...(forecastWeeks ? { forecastWeeks } : {}), ...(output ? { output } : {}),
        dependsOn, ...(action ? { action } : {}),
        // These two are not the model's to decide: an action always needs the person's confirmation, a read always needs evidence.
        needsConfirmation: acting, evidenceRequired: o.kind === 'read' || o.kind === 'recommend' })
    }
  })
  for (const o of objectives) for (const d of o.dependsOn) if (!ids.has(d) || d === o.id) errs.push(`${o.id}: depends on an objective that does not exist`)
  const missing = arr(raw.missing).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200).slice(0, 4)
  const ambiguity: BusinessRequest['ambiguity'] = []
  for (const a of arr(raw.ambiguity).slice(0, 3)) {
    if (isObj(a) && typeof a.term === 'string' && SAFE.test(a.term)) ambiguity.push({ term: a.term, options: arr(a.options).filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, 4) })
    else errs.push('an ambiguity entry is not valid')
  }
  const references: Reference[] = []
  for (const r of arr(raw.references).slice(0, 4)) {
    if (isObj(r) && typeof r.phrase === 'string' && r.phrase.length <= 60) references.push({ phrase: r.phrase, ...(typeof r.resolvedTo === 'string' && SAFE.test(r.resolvedTo) ? { resolvedTo: r.resolvedTo } : {}) })
    else errs.push('a reference is not valid')
  }
  if (errs.length) return { ok: false, errors: errs.slice(0, 10) }
  const text = typeof raw.text === 'string' && raw.text.length <= 500 ? raw.text : (now.text ?? '')
  const channel = raw.channel === 'voice' || raw.channel === 'text' ? raw.channel : (now.channel ?? 'text')
  return { ok: true, request: { v: REQUEST_VERSION, text, channel, objectives, missing, ambiguity, references } }
}

// ---------- the typed constraints (the engine every mode shares) <-> the contract ----------

const SELECTOR_OF = (f: ItemFilter): Selector => (f.op === 'starts_with' ? { kind: 'item_prefix', value: f.value.toUpperCase() } : { kind: 'description', value: f.value })

/** The single-objective request a set of constraints stands for. Modes A and B build their request this way; it is stored with the trace. */
export function requestFromConstraints(c: Constraints, text: string, channel: 'text' | 'voice' = 'text'): BusinessRequest {
  const intent = c.intent ?? 'sales'
  const domain: Domain = intent === 'sales' || intent === 'series' ? 'sales' : intent === 'reorder' ? 'purchasing' : 'inventory'
  const metrics: Metric[] = intent === 'sales' ? ['sales', 'units'] : intent === 'series' ? ['sales', 'trend'] : intent === 'reorder' ? ['reorder_qty', 'weekly_rate'] : ['stock_on_hand', 'on_order', ...(c.coverBelow !== undefined || c.coverAbove !== undefined || c.overstock ? ['cover_weeks' as const] : [])]
  const selectors: Selector[] = [...c.items.map(SELECTOR_OF), ...c.exactCodes.map((v) => ({ kind: 'item_code' as const, value: v })), ...(c.vendor ? [{ kind: 'vendor' as const, value: c.vendor }] : [])]
  const filters: Filter[] = []
  if (c.stock) filters.push({ field: 'stock_on_hand', op: c.stock.op, value: c.stock.n })
  if (c.coverBelow !== undefined) filters.push({ field: 'cover_weeks', op: 'lt', value: c.coverBelow })
  if (c.coverAbove !== undefined) filters.push({ field: 'cover_weeks', op: 'gt', value: c.coverAbove })
  if (c.onOrderOnly) filters.push({ field: 'on_order', op: 'gt', value: 0 })
  if (c.overstock) filters.push({ field: 'cover_weeks', op: 'gt', value: 26 })
  if (c.zeroSales) filters.push({ field: 'units', op: 'eq', value: 0 })
  const exclusions: (typeof EXCLUSIONS)[number][] = []
  if (c.excludeOnOrder) exclusions.push('on_order')
  const obj: Objective = {
    id: 'o1', kind: 'read', domain, metrics, dimensions: c.groupBy ? [c.groupBy] : intent === 'series' ? ['week'] : [], selectors, filters, exclusions,
    ...(c.weeks !== undefined ? { period: { weeks: c.weeks } } : {}), dependsOn: [], needsConfirmation: false, evidenceRequired: true,
  }
  return { v: REQUEST_VERSION, text: text.slice(0, 500), channel, objectives: [obj], missing: [], ambiguity: c.ambiguous.map((term) => ({ term, options: ['an item-code range', 'a description word', 'a supplier'] })), references: [] }
}

/** The constraints one objective stands for: what the shared typed planner, the plan check and the evidence gate hold a plan to. */
export function constraintsOf(o: Objective): Constraints {
  const items: ItemFilter[] = []
  const exactCodes: string[] = []
  let vendor: string | undefined
  for (const s of o.selectors) {
    if (s.kind === 'item_prefix') items.push({ op: 'starts_with', value: s.value.toUpperCase(), implicit: false })
    else if (s.kind === 'description') items.push({ op: 'description_contains', value: s.value, implicit: false })
    else if (s.kind === 'item_code') exactCodes.push(s.value.toUpperCase())
    else if (s.kind === 'vendor') vendor = s.value.toUpperCase()
  }
  const f = (field: Filter['field'], op?: Filter['op']) => o.filters.find((x) => x.field === field && (!op || x.op === op))
  const stockF = f('stock_on_hand')
  const covLt = f('cover_weeks', 'lt'), covGt = f('cover_weeks', 'gt')
  const wantsOverstock = !!covGt && covGt.value === 26
  const onOrder = f('on_order', 'gt')
  const m = new Set(o.metrics)
  const intent: Constraints['intent'] = o.dimensions.includes('week') || m.has('trend') ? 'series'
    : o.domain === 'purchasing' || m.has('reorder_qty') ? 'reorder'
    : o.domain === 'inventory' || m.has('stock_on_hand') || m.has('on_order') || m.has('cover_weeks') ? 'stock'
    : o.domain === 'sales' || m.has('sales') || m.has('units') ? 'sales' : undefined
  const group = o.dimensions.find((d) => d === 'category' || d === 'division' || d === 'vendor') as Constraints['groupBy']
  return {
    items, exactCodes, ...(o.period ? { weeks: o.period.weeks } : {}),
    ...(stockF && (stockF.op === 'lt' || stockF.op === 'lte') ? { stock: { op: stockF.op, n: stockF.value } } : {}),
    excludeOnOrder: o.exclusions.includes('on_order'), zeroSales: o.filters.some((x) => x.field === 'units' && x.op === 'eq' && x.value === 0), onOrderOnly: !!onOrder, soldOnly: false,
    overstock: wantsOverstock, unsupported: [], ambiguous: [], ...(intent ? { intent } : {}), ...(group ? { groupBy: group } : {}),
    ...(covLt ? { coverBelow: covLt.value } : {}), ...(covGt && !wantsOverstock ? { coverAbove: covGt.value } : {}), ...(vendor ? { vendor } : {}),
  }
}

/** The tool and arguments an objective calls for. Null when no typed operation covers it (the caller then asks or says what is missing). */
export const planOf = (o: Objective): { tool: string; args: Record<string, unknown> } | null => typedPlan(constraintsOf(o))

/** A plain-English question that says exactly what the objective asks, in words the typed rules read back into the same constraints. Used for the audit and the pipeline's own checks. */
export function canonicalQuestion(o: Objective): string {
  const c = constraintsOf(o)
  const parts: string[] = []
  const what = c.intent === 'series' ? 'weekly sales' : c.intent === 'reorder' ? 'what should I reorder' : c.intent === 'stock' ? 'stock' : 'sales'
  parts.push(what)
  for (const f of c.items) parts.push(f.op === 'starts_with' ? `for items starting with ${f.value.toUpperCase()}` : `for items with ${f.value} in the description`)
  if (c.exactCodes.length) parts.push(`for ${c.exactCodes.join(' and ')}`)
  if (c.vendor) parts.push(`from vendor ${c.vendor}`)
  if (c.weeks !== undefined) parts.push(`over the last ${c.weeks} weeks`)
  if (c.stock) parts.push(`with fewer than ${c.stock.op === 'lt' ? c.stock.n : c.stock.n + 1} on hand`)
  if (c.coverBelow !== undefined) parts.push(`with under ${c.coverBelow} weeks of cover`)
  if (c.overstock) parts.push('that are overstocked')
  if (c.excludeOnOrder) parts.push('excluding anything already on order')
  if (c.onOrderOnly) parts.push('that are on order')
  if (c.groupBy) parts.push(`by ${c.groupBy}`)
  return parts.join(' ')
}

export interface Comparison { ok: boolean; issues: string[] }
/** The original request, the structured plan and the execution evidence are compared with one another: every constraint the contract holds must be in the arguments that ran. */
export function comparePlan(o: Objective, plan: { tool: string; args: Record<string, unknown> } | null): Comparison {
  const issues: string[] = []
  if (!plan) return { ok: false, issues: ['no typed operation covers this request'] }
  const a = plan.args
  const c = constraintsOf(o)
  for (const f of c.items) if ((f.op === 'starts_with' ? String(a.prefix ?? '').toUpperCase() !== f.value.toUpperCase() : String(a.description ?? '').toLowerCase() !== f.value.toLowerCase())) issues.push(`the range “${f.value}” is not in the plan`)
  if (c.exactCodes.length && !String(a.codes ?? a.item_code ?? '').toUpperCase().split(',').some((x) => c.exactCodes.includes(x))) issues.push('the item code is not in the plan')
  if (c.weeks !== undefined && a.weeks !== c.weeks) issues.push(`the period of ${c.weeks} weeks is not in the plan`)
  if (c.stock && a[c.stock.op === 'lt' ? 'stock_below' : 'stock_at_most'] !== c.stock.n) issues.push('the stock level limit is not in the plan')
  if (c.excludeOnOrder && !a.exclude_on_order) issues.push('the on-order exclusion is not in the plan')
  if (c.vendor && String(a.vendor_no ?? '').toUpperCase() !== c.vendor) issues.push('the supplier is not in the plan')
  if (c.coverBelow !== undefined && a.cover_below !== c.coverBelow) issues.push('the cover limit is not in the plan')
  return { ok: issues.length === 0, issues }
}

/** A request that has to be asked about before it can run, in one targeted question; null when it can run. */
export function questionFor(r: BusinessRequest): string | null {
  if (r.ambiguity.length) { const a = r.ambiguity[0]; return `“${a.term}” could mean ${a.options.join(' or ')}. Which one do you want?` }
  if (r.missing.length) return r.missing[0].endsWith('?') ? r.missing[0] : `${r.missing[0]}?`
  return null
}
