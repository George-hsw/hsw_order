// The real read-only tools. Each runs against a database client made from the CALLER's JWT, so Row Level Security limits every query to
// the stores that person may see, the same as the app itself. store_id arrives from the signed session (checkToolArgs forces it).
// Each tool lists the only fields the cloud model may see (modelFields); the screen gets the full rows.
import { OFFER_SELECT, shelfPrice, type OfferRow } from './offers.ts'
import { AFTER_WEEKS, byVendor, promoBuys } from './promo.ts'
import { fitBudget, fitRestock, toCents } from './budget.ts'
import { STRATEGIES, STRATEGY_WORDS, allocateAcrossSuppliers, orderByStrategy } from './purchasing.ts'
import type { Strategy } from './purchasing.ts'
import type { Tool } from './orchestrator.ts'
import type { Session, ToolResult } from './types.ts'
import { MAX_LINES, planOrder } from './order/context.ts'
import { noOrderReason } from './order/vendorRules.ts'
import type { Candidate, Rule } from './order/context.ts'
import { compareWeeks, itemMovers, salesTrend } from './analyst.ts'
import { DEFAULT_COVER, MIN_WEEKS, RATE_WEEKS, coverFor, itemOutlook, storeOutlook } from './outlook.ts'
import { QUOTE_TYPES, STATUSES, enrich, lineCodes, stockCheck, summariseDocs } from './quotes.ts'
import type { DocRow } from './quotes.ts'
import { briefText, buildBrief } from './planner.ts'
import { TZ, labelFor, parseWhen, zonedToUtc } from './when.ts'
import { MAX_AGE_MS } from './policy.ts'
import { MONTHS, monthOfWeek } from './period.ts'
import { buildReport, parseReport, reportText } from './report.ts'
import { niceDate } from './calendar.ts'
import { propose } from './actions.ts'
import type { ActionRef } from './actions.ts'
import { buildInsightTools } from './insightTools.ts'
import { buildItemTools, resolveWindow } from './itemTools.ts'
import type { Ask, Dimensions } from './report.ts'
import { NEEDS_ORDERING } from './plan.ts'
import { itemsIn } from './catalogue.ts'
import { LABEL_HELP, LABEL_HELP_GENERAL, QUOTE_HELP, QUOTE_HELP_GENERAL } from './help.ts'
import type { Help } from './help.ts'

// deno-lint-ignore no-explicit-any
export interface Db { from(table: string): any; rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: any; error: { message: string } | null }> }

/** Pure helpers from the app's analytics module, handed in so this file has no import outside _shared. */
export interface AnalyticsFns {
  findings(events: AppEventRow[], now?: Date, windowHours?: number): { severity: string; who: string; title: string; detail: string; at: string }[]
  byStore(events: AppEventRow[]): { store_id: string; events: number; users: number; copied: number; last: string }[]
}
export interface AppEventRow { id: number; at: string; email: string; store_id: string | null; session_id: string; kind: string; detail: Record<string, unknown>; device: string; device_id: string }

type Row = Record<string, unknown>
async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(error.message)
  return data
}
const num = (v: unknown) => Number(v) || 0
const money = (n: number) => (Math.round(n * 100) / 100).toString()
const nowIso = () => new Date().toISOString()
/** Every row, not just the first page: the database hands back at most 1,000 at a time, and a store can hold more items than that. */
async function allRows<T>(query: () => unknown): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    // deno-lint-ignore no-explicit-any
    const q = query() as any
    const page = await ok<T[]>(q.range ? q.range(from, from + 999) : q)
    out.push(...page)
    if (!q.range || page.length < 1000) break
  }
  return out
}
export const LABELS = [
  { name: 'Shelf strip', size: '58 x 25 mm', per_sheet: 33 },
  { name: 'Hook', size: '45 x 30 mm', per_sheet: 36 },
  { name: 'Clearance', size: '52 x 74 mm', per_sheet: 9 },
  { name: 'Clearance strip', size: '70 x 28 mm', per_sheet: 18 },
]
const asNumber = (v: unknown) => (typeof v === 'number' ? v : undefined)

/** A draft line without anything that says what it cost or saved: what a Store-role person's draft keeps (the Order screen looks the store's own cost up when the line is added). */
const withoutCosts = <T extends object>(l: T): T => { const c = { ...l } as Record<string, unknown>; for (const k of ['unit_cost', 'normal_cost', 'saving_each', 'total_saving', 'promo_cost']) delete c[k]; if (typeof c.why === 'string' && /\$\d/.test(c.why)) c.why = ''; return c as T }
/** The same content, whatever order its keys came back in (the database keeps JSON keys in its own order). */
const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v))
/** How long the promo scan may keep reading vendors beyond the first few (tests shorten it). */
export const promoBudget = { ms: 6000 }
/** requestId: the request these tools are running for. When given, every proposal and draft is written through the database functions that refuse it once the request was cancelled or replaced (migration 132). */
export function buildTools(db: Db, analytics?: AnalyticsFns, requestId?: string): Record<string, Tool> {
  /** For a code that is not an item: close ones to ask about (the same letters, ending in the same digits). '' when the code is an item or nothing is close. */
  const didYouMean = async (code: string): Promise<string> => {
    const [, letters, digits] = code.match(/^([A-Z]+)(\d+)$/) ?? []
    if (!letters || (await ok<Row[]>(db.from('items').select('code').eq('code', code).limit(1))).length) return ''
    const near = await ok<Row[]>(db.from('items').select('code,description').ilike('code', `${letters}%${digits}`).eq('blocked', false).order('code', { ascending: true }).limit(5))
    return near.length ? `I could not find item ${code}. Did you mean:\n${near.map((n) => `- ${n.code} ${n.description}`).join('\n')}\nSend your question again with the right code.` : ''
  }

  // ---------- Sales ----------
  const WEEK_COLS = 'fy,week,ty_sales,ly_sales,ty_trans,basket,qty_sold,gp_ty'
  const cents = (n: number) => Math.round(n * 100) / 100
  const weekRows = async (store: unknown, limit: number): Promise<Row[]> => {
    if (store) return ok<Row[]>(db.from('store_week').select(WEEK_COLS).eq('store_id', store).order('fy', { ascending: false }).order('week', { ascending: false }).limit(limit))
    // The whole business: every store the person may read (row-level security), added up week by week.
    const all = await allRows<Row>(() => db.from('store_week').select(WEEK_COLS).order('fy', { ascending: false }).order('week', { ascending: false }).order('store_name', { ascending: true }))
    const weeks = new Map<string, Row>()
    for (const r of all) {
      const key = `${r.fy}-${r.week}`
      const t = weeks.get(key) ?? { fy: r.fy, week: r.week, ty_sales: 0, ly_sales: 0, ty_trans: 0, basket: 0, qty_sold: 0, gp_ty: 0 }
      for (const k of ['ty_sales', 'ly_sales', 'ty_trans', 'qty_sold', 'gp_ty']) t[k] = cents(num(t[k]) + num(r[k]))
      t.basket = num(t.ty_trans) ? cents(num(t.ty_sales) / num(t.ty_trans)) : 0
      weeks.set(key, t)
    }
    return [...weeks.values()].slice(0, limit)
  }
  const itemWeek = (store: unknown, w: Row): Promise<Row[]> =>
    allRows<Row>(() => (store ? db.rpc('store_item_sales', { p_store: store, p_fy: w.fy, p_week: w.week }) : db.rpc('ai_business_item_sales', { p_fy: w.fy, p_week: w.week })))
  /** One store's rows, or every row the person may read when the question is about the whole business. */
  // deno-lint-ignore no-explicit-any
  const inStore = (q: any, store: unknown) => (store ? q.eq('store_id', store) : q)
  /** When one store's stock is from. */
  const stockAsOf = async (store: unknown): Promise<string | null> =>
    ((await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', store).eq('ok', true).order('finished_at', { ascending: false }).limit(1)))[0]?.finished_at as string) ?? null
  /**
   * Which of several stores have stock recent enough to add up. The others are left out and counted, so one late sync does not stop the whole
   * answer and is never passed off as new. The date is the oldest of those used; when none is recent, the newest there is (which is then refused).
   */
  const recentStock = async (only: string[]): Promise<{ use: Set<string>; left: number; as_of: string | null }> => {
    const runs = await ok<Row[]>(db.from('sync_runs').select('store_id,finished_at').eq('ok', true).order('finished_at', { ascending: false }).limit(1000))
    const latest = new Map<string, string>()
    for (const r of runs) if (r.store_id && !latest.has(String(r.store_id))) latest.set(String(r.store_id), String(r.finished_at))
    const fresh = only.filter((id) => latest.has(id) && Date.now() - Date.parse(latest.get(id)!) <= MAX_AGE_MS.stock)
    const times = (fresh.length ? fresh : only).map((id) => latest.get(id)).filter((t): t is string => !!t).sort()
    return { use: new Set(fresh.length ? fresh : only), left: fresh.length ? only.length - fresh.length : 0, as_of: (fresh.length ? times[0] : times[times.length - 1]) ?? null }
  }
  const leftOut = (n: number) => (n > 0 ? ` ${n} store${n === 1 ? ' is' : 's are'} left out: stock not synced recently.` : '')
  // As of the end of the week reported. (report_uploads is admin-only, but sales_weeks is readable by anyone who works in a store.)
  const salesAsOf = async (w: Row | undefined): Promise<string | null> => {
    if (!w) return null
    const r = await ok<Row[]>(db.from('sales_weeks').select('week_end').eq('fy', w.fy).eq('week', w.week).limit(1))
    return r[0]?.week_end ? new Date(`${r[0].week_end}T23:59:59Z`).toISOString() : null
  }

  /** The loaded weeks (newest first) a period covers, with the numbers an answer needs to name it. */
  const weeksFor = async (store: unknown, a: Record<string, unknown>): Promise<{ weeks: Row[]; latest: Row | undefined; label: Record<string, number> }> => {
    const recent = await weekRows(store, 26)
    const kind = String(a.period ?? (a.week === 'previous' ? 'previous' : 'week'))
    let weeks = recent.slice(0, 1), month = 0, current = 0
    if (kind === 'previous') weeks = recent.slice(1, 2)
    else if (kind === 'weeks') weeks = recent.slice(0, Math.max(1, Math.min(num(a.weeks) || 4, 13)))
    else if (kind === 'month' || kind === 'last_month' || kind === 'named') {
      const [y, m] = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' }).split('-').map(Number)
      month = kind === 'named' ? num(a.month) : kind === 'month' ? m : m === 1 ? 12 : m - 1
      const year = month > m ? y - 1 : y // the latest time that month came round
      current = month === m ? 1 : 0
      const ends = await ok<Row[]>(db.from('sales_weeks').select('fy,week,week_end').order('week_end', { ascending: false }).limit(60))
      const wanted = new Set(ends.filter((e) => { if (!e.week_end) return false; const x = monthOfWeek(String(e.week_end)); return x.month === month && x.year === year }).map((e) => `${e.fy}-${e.week}`))
      weeks = recent.filter((w) => wanted.has(`${w.fy}-${w.week}`))
    }
    return { weeks, latest: recent[0], label: { week: num(weeks[0]?.week), from_week: num(weeks[weeks.length - 1]?.week), weeks: weeks.length, month, current, span: kind === 'weeks' ? 1 : 0, loaded: recent.length ? 1 : 0 } }
  }
  /** "week 21", "November so far (weeks 19 to 21)", "the last 4 weeks (weeks 18 to 21)". */
  const periodName = (s: Record<string, number> | undefined): string => {
    const x = s ?? {}
    const range = x.weeks > 1 ? `weeks ${x.from_week} to ${x.week}` : `week ${x.week}`
    if (x.month) return `${MONTHS[x.month - 1]}${x.current ? ' so far' : ''} (${range})`
    if (x.span && x.weeks > 1) return `the last ${x.weeks} weeks (${range})`
    return range
  }
  const REPORT_FIELDS = ['key', 'label', 'share_pct', 'prev_sales', 'change', 'change_pct', 'items']
  /** The categories, divisions and statuses that exist, read once per request. */
  let dims: Promise<Dimensions> | undefined
  const dimensions = () => (dims ??= allRows<Row>(() => db.rpc('ai_sales_dimensions')).then((rows) => {
    const of = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => String(r.value))
    return { category: of('category'), division: of('division'), status: of('status') }
  }))
  /** The report the words ask for, null when they ask for none. */
  const reportFor = async (a: Record<string, unknown>, s: Session): Promise<ToolResult | null> => {
    if (typeof a.words !== 'string' || typeof a.item_code === 'string') return null
    const parsed = parseReport(a.words, await dimensions())
    // Stores named side by side are compared, whatever else was or was not asked.
    const asked: ReturnType<typeof parseReport> = s.compare && !(parsed && 'unknown' in parsed) ? { ...(parsed ?? { lowest: false }), by: 'store' } : parsed
    if (!asked) return null
    if ('unknown' in asked) return { rows: [{ ask: asked.unknown }], as_of: nowIso(), row_count: 1 }
    return runReport(a, asked, s)
  }
  const runReport = async (a: Record<string, unknown>, ask: Ask, s: Session): Promise<ToolResult> => {
    const p = await weeksFor(a.store_id, a)
    if (!p.latest) return { rows: [], as_of: null, row_count: 0 }
    if (!p.weeks.length) return { rows: [{ ask: noWeeks(p.label) }], as_of: nowIso(), row_count: 1 }
    const wk = (w: Row) => num(w.fy) * 100 + num(w.week)
    // The same number of weeks just before, compared only when item sales are loaded for every one of them.
    const recent = await weekRows(a.store_id, 26)
    const oldest = recent.findIndex((w) => wk(w) === wk(p.weeks[p.weeks.length - 1]))
    const before = oldest < 0 ? [] : recent.slice(oldest + 1, oldest + 1 + p.weeks.length)
    // Whole stores come from the weekly store results, the same figures as the Sales screen; anything filtered comes from item sales.
    const wholeStores = ask.by === 'store' && !ask.vendor && !ask.category && !ask.division && !ask.status
    const loaded = wholeStores ? [] : await Promise.all(before.map((w) => ok<Row[]>(inStore(db.from('sales_item_week').select('wk').eq('wk', wk(w)), a.store_id).limit(1))))
    const comparable = before.length === p.weeks.length && loaded.every((r) => r.length > 0)
    let data = wholeStores ? await storeTotals(a.store_id, p.weeks.map(wk), comparable ? before.map(wk) : []) : await allRows<Row>(() => db.rpc('ai_sales_report', { p_by: ask.by, p_weeks: p.weeks.map(wk), p_prev: comparable ? before.map(wk) : [], p_store: a.store_id ?? null, p_vendor: ask.vendor ?? null, p_category: ask.category ?? null, p_division: ask.division ?? null, p_status: ask.status ?? null }))
    const compare = ask.by === 'store' ? s.compare : undefined
    if (compare) data = data.filter((r) => compare.includes(String(r.key)))
    const x = p.label
    const again = x.month ? `in ${MONTHS[x.month - 1]}` : x.span && x.weeks > 1 ? `for the last ${x.weeks} weeks` : wk(p.weeks[0]) !== wk(p.latest) ? 'the week before' : ''
    const names = compare?.map((id) => s.stores?.find((st) => st.id === id)?.name).filter(Boolean).join(' and ')
    const built = buildReport(ask, data, comparable, periodName(x), names ? `${names}${again ? ` ${again}` : ''}` : again, !a.store_id)
    // Item sales do not always add up to the store results (some sales carry no item detail): said, so two totals are never a puzzle.
    if (!wholeStores && !ask.vendor && !ask.category && !ask.division && !ask.status && ask.by !== 'store') {
      const results = cents(p.weeks.reduce((t, w) => t + num(w.ty_sales), 0))
      const detail = built.summary.total_sales
      if (results > 0 && Math.abs(results - detail) > results * 0.01) {
        const money = (v: number) => `$${v.toLocaleString('en-AU', { maximumFractionDigits: 2 })}`
        built.report.insights.unshift(`These add up item sales, ${money(detail)}. The store results for the same period are ${money(results)}.`)
      }
    }
    return { ...built, summary: { ...p.label, ...built.summary }, as_of: await salesAsOf(p.latest), row_count: built.rows.length }
  }
  const storeTotals = async (store: unknown, now: number[], before: number[]): Promise<Row[]> => {
    const rows = await allRows<Row>(() => inStore(db.from('store_week').select('fy,week,store_id,store_name,ty_sales,qty_sold'), store).order('fy', { ascending: false }).order('week', { ascending: false }).order('store_name', { ascending: true }))
    const stores = new Map<string, Row>()
    for (const r of rows) {
      const w = num(r.fy) * 100 + num(r.week), current = now.includes(w)
      if (!current && !before.includes(w)) continue
      const key = String(r.store_id ?? r.store_name)
      const t = stores.get(key) ?? { key, label: r.store_name, qty: 0, net_sales: 0, prev_qty: 0, prev_sales: 0, items: 0 }
      t[current ? 'qty' : 'prev_qty'] = num(t[current ? 'qty' : 'prev_qty']) + num(r.qty_sold)
      t[current ? 'net_sales' : 'prev_sales'] = cents(num(t[current ? 'net_sales' : 'prev_sales']) + num(r.ty_sales))
      stores.set(key, t)
    }
    return [...stores.values()]
  }
  /** The words of a report answer, or of the question sent back; undefined when the result is not a report. */
  const reportAnswer = (r: ToolResult): string | undefined => {
    const first = r.rows[0] as Row | undefined
    if (first?.ask) return String(first.ask)
    return r.report ? reportText(r.rows as Row[], r.summary ?? {}, r.report, r.as_of) : undefined
  }
  const noWeeks = (s: Record<string, number> | undefined) => `I have no sales loaded for ${s?.month ? `${MONTHS[s.month - 1]}${s.current ? ' yet' : ''}` : 'that period'}.`

  const get_sales_report: Tool = {
    def: { name: 'get_sales_report', params: { week: { type: 'string' }, period: { type: 'string' }, weeks: { type: 'number', max: 13 }, month: { type: 'number', max: 12 }, words: { type: 'string' } }, rowCap: 200, costFields: ['gp_ty'], modelFields: ['fy', 'week', 'ty_sales', 'ly_sales', 'ty_trans', 'basket', 'qty_sold', 'qty', 'net_sales', 'ask', ...REPORT_FIELDS], modelRows: 20 },
    spec: { name: 'get_sales_report', description: 'Weekly sales for the store: this year and last year sales, transactions, basket, units. week is "latest" (default) or "previous".', parameters: { type: 'object', properties: { week: { type: 'string', enum: ['latest', 'previous'] }, period: { type: 'string', enum: ['week', 'previous', 'month', 'last_month', 'named', 'weeks'] }, weeks: { type: 'number' }, month: { type: 'number' }, words: { type: 'string' } } } },
    freshness: 'sales',
    whole: 'sales',
    run: async (a, s): Promise<ToolResult> => {
      const report = await reportFor(a, s)
      if (report) return report
      const p = await weeksFor(a.store_id, a)
      let rows = p.weeks
      if (rows.length > 1) { // several weeks become one row of totals
        const sum = (k: string) => Math.round(p.weeks.reduce((t, w) => t + num(w[k]), 0) * 100) / 100
        const trans = sum('ty_trans')
        rows = [{ fy: p.weeks[0].fy, week: p.weeks[0].week, ty_sales: sum('ty_sales'), ly_sales: sum('ly_sales'), ty_trans: trans, basket: trans ? Math.round((sum('ty_sales') / trans) * 100) / 100 : 0, qty_sold: sum('qty_sold'), gp_ty: sum('gp_ty') }]
      }
      // How fresh the DATA is: asking about an older period does not make it stale.
      return { rows, as_of: await salesAsOf(p.latest), row_count: rows.length, summary: p.label }
    },
    // Only what was asked: the sales figure, unless the question is about transactions or units.
    template: (r, question) => {
      const said = reportAnswer(r)
      if (said) return said
      const w = r.rows[0] as Row | undefined
      if (!w) return r.summary?.loaded ? noWeeks(r.summary) : 'There are no sales figures loaded for your store yet.'
      const when = periodName(r.summary)
      if (/\b(transactions?|customers?)\b/i.test(question)) return `In ${when} you had ${w.ty_trans} transactions. Data as of ${r.as_of}.`
      if (/\bunits?\b|\bhow many items\b/i.test(question)) return `In ${when} you sold ${w.qty_sold} units. Data as of ${r.as_of}.`
      return `In ${when} you sold $${money(num(w.ty_sales))}. The same ${num(r.summary?.weeks) > 1 ? 'weeks' : 'week'} last year was $${money(num(w.ly_sales))}. Data as of ${r.as_of}.`
    },
  }

  /**
   * Sales of a FILTERED set of items over the last N completed trading weeks. The filter, the stock limits and the weeks all reach the database;
   * nothing is narrowed or widened afterwards. The totals cover every match (the database adds them up before any row limit), the weeks come
   * from the calendar by date, and every week without an item upload for this store is named, never replaced by an older one.
   */
  const sales_by_items: Tool = {
    def: { name: 'sales_by_items', params: { prefix: { type: 'string' }, description: { type: 'string' }, weeks: { type: 'number', max: 26 }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number', max: 1 }, no_sales: { type: 'number', max: 1 } }, rowCap: 200, modelFields: ['item_code', 'description', 'qty', 'net_sales', 'inventory', 'qty_on_po'], modelRows: 20 },
    spec: { name: 'sales_by_items', description: 'Sales (net sales and units) of the store\'s items that match a filter, over the last N completed weeks (default 8, at most 26): prefix = the item code starts with these letters or digits; description = words in the item description; stock_below / stock_at_most = current stock limit; exclude_on_order = 1 leaves out items with stock on order; no_sales = 1 lists matching items that sold nothing. Totals cover every match. Use for any question that limits the items (starting with ELF, containing bamboo).', parameters: { type: 'object', properties: { prefix: { type: 'string' }, description: { type: 'string' }, weeks: { type: 'number' }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number' }, no_sales: { type: 'number' } } } },
    freshness: 'sales',
    templateOnly: true, // the filter, the weeks and every figure are worked out and checked by code
    filters: ['prefix', 'description'],
    noCache: true, // the last N completed weeks move with the calendar, and stock moves with each sync
    // The whole business (admins and people who see all sales) adds up every store they may read; a stock limit is one store's, so it asks which store.
    whole: 'sales', needsStore: (a) => a.stock_below !== undefined || a.stock_at_most !== undefined || !!a.exclude_on_order || !!a.no_sales,
    run: async (a): Promise<ToolResult> => {
      const store = a.store_id ? String(a.store_id) : null
      const asked = Math.min(Math.max(Math.trunc(num(a.weeks) || 8), 1), 26)
      const prefix = typeof a.prefix === 'string' && a.prefix ? a.prefix.toUpperCase() : null
      const words = typeof a.description === 'string' && a.description ? a.description : null
      const below = typeof a.stock_below === 'number' ? a.stock_below : null
      const atMost = typeof a.stock_at_most === 'number' ? a.stock_at_most : null
      const noOrder = !!a.exclude_on_order, zero = !!a.no_sales
      const win = await resolveWindow(db, { ok, num, cents, stockAsOf }, store, asked)
      const covered = win.ev.keys, missing = win.ev.missing
      const filters = [
        ...(prefix ? [{ field: 'item_code', op: 'starts_with', value: prefix }] : []), ...(words ? [{ field: 'description', op: 'contains', value: words }] : []),
        ...(below !== null ? [{ field: 'stock', op: 'lt', value: String(below) }] : []), ...(atMost !== null ? [{ field: 'stock', op: 'lte', value: String(atMost) }] : []),
        ...(noOrder ? [{ field: 'on_order', op: 'eq', value: '0' }] : []), ...(zero ? [{ field: 'sales', op: 'none', value: '0' }] : []),
      ]
      const weeksEv = win.ev
      const asOf = win.asOf
      // A stock limit, items on order, or "no sales" read the store's current stock, so they are only answered from a recent sync.
      const needsStock = below !== null || atMost !== null || noOrder || zero
      const synced = needsStock && store ? await stockAsOf(store) : null
      if (needsStock && (!synced || Date.now() - Date.parse(synced) > MAX_AGE_MS.stock)) {
        return { rows: [], as_of: asOf, row_count: 0, summary: { total_sales: 0, total_qty: 0, matched: 0, shown: 0, weeks_asked: asked, weeks_covered: covered.length, weeks_missing: missing.length, stock_stale: 1 }, evidence: { tool: 'sales_by_items', filters: [...filters, ...(synced ? [{ field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : [])], weeks: weeksEv, matched: 0, shown: 0, totals: { net_sales: 0, units: 0 } } }
      }
      // "Nothing sold" can only be said when every week was loaded; otherwise the answer is that the history is incomplete.
      if (!covered.length || (zero && missing.length)) return { rows: [], as_of: asOf, row_count: 0, summary: { total_sales: 0, total_qty: 0, matched: 0, shown: 0, weeks_asked: asked, weeks_covered: covered.length, weeks_missing: missing.length }, evidence: { tool: 'sales_by_items', filters, weeks: weeksEv, matched: 0, shown: 0, totals: { net_sales: 0, units: 0 } } }
      // A database without the migration (or with a stale schema cache) answers 'function not found': that is its own, specific outcome, not a retry-later one.
      const data = await ok<Row[]>(db.rpc('ai_item_sales_filtered', { p_weeks: weeksEv.keys, p_store: store, p_prefix: prefix, p_description: words, p_stock_below: below, p_stock_at_most: atMost, p_exclude_on_order: noOrder, p_no_sales: zero, p_limit: 200 })).catch((e: unknown) => { throw /could not find the function|PGRST202|does not exist/i.test(String((e as Error)?.message)) ? Object.assign(new Error('ai_item_sales_filtered is not installed'), { unavailable: 'missing' }) : e })
      // What came back is held to what was asked: a row outside the filter means the lookup is not trusted at all.
      for (const r of data) {
        const code = String(r.item_code), desc = String(r.description ?? '')
        if (prefix && !code.toUpperCase().startsWith(prefix)) throw new Error(`filter check: ${code} does not start with ${prefix}`)
        if (words && !desc.toLowerCase().includes(words.toLowerCase())) throw new Error(`filter check: ${code} does not contain the words asked for`)
        if (below !== null && !(r.inventory !== null && num(r.inventory) < below)) throw new Error(`filter check: ${code} is not below ${below}`)
        if (atMost !== null && !(r.inventory !== null && num(r.inventory) <= atMost)) throw new Error(`filter check: ${code} is above ${atMost}`)
        if (noOrder && num(r.qty_on_po) !== 0) throw new Error(`filter check: ${code} is on order`)
      }
      const matched = data.length ? num(data[0].matched) : 0
      const totalSales = data.length ? cents(num(data[0].total_sales)) : 0, totalQty = data.length ? num(data[0].total_qty) : 0
      // Every match is added up by the database: where all matches are shown, the rows must add up to the totals.
      if (matched === data.length && (Math.abs(cents(data.reduce((t, r) => t + num(r.net_sales), 0)) - totalSales) > 0.005 || Math.abs(data.reduce((t, r) => t + num(r.qty), 0) - totalQty) > 0.0005)) throw new Error('reconciliation: the rows do not add up to the totals')
      const rows = data.map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), qty: num(r.qty), net_sales: cents(num(r.net_sales)), inventory: r.inventory === null ? null : num(r.inventory), qty_on_po: r.qty_on_po === null ? null : num(r.qty_on_po) }))
      return { rows, as_of: asOf, row_count: rows.length, summary: { total_sales: totalSales, total_qty: totalQty, matched, shown: rows.length, weeks_asked: asked, weeks_covered: covered.length, weeks_missing: missing.length }, evidence: { tool: 'sales_by_items', filters, weeks: weeksEv, matched, shown: rows.length, totals: { net_sales: totalSales, units: totalQty } } }
    },
    template: (r) => {
      const ev = r.evidence
      if (!ev) return ''
      const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      const units = (n: number) => n.toLocaleString('en-AU', { maximumFractionDigits: 3 })
      const f = (field: string, op?: string) => ev.filters.find((x) => x.field === field && (!op || x.op === op))
      const who = [
        f('item_code') ? `a code starting with ${f('item_code')!.value}` : '', f('description') ? `“${f('description')!.value}” in the description` : '',
        f('stock', 'lt') ? `fewer than ${f('stock', 'lt')!.value} on hand` : '', f('stock', 'lte') ? `${f('stock', 'lte')!.value} or fewer on hand` : '', f('on_order') ? 'nothing on order' : '',
      ].filter(Boolean)
      const scope = `items with ${who.join(' and ') || 'no filter'}`
      const w = ev.weeks
      const gap = w.missing.length ? ` Not loaded: ${w.missing.map((m) => `${niceDate(m.from)} to ${niceDate(m.to)}`).join('; ')}, so ${w.missing.length === 1 ? 'that week is' : 'those weeks are'} left out and nothing there is counted as zero.` : ''
      if (r.summary?.stock_stale) { const at = f('stock_synced'); return `This store's stock was ${at ? `last synced on ${niceDate(at.value)}, too long ago` : 'not synced recently'} to limit by stock or items on order. Ask again after the next sync, or ask without the stock limit.` }
      if (!w.covered) return `I have no item sales loaded for the last ${w.asked} completed weeks, so I cannot work out sales for ${scope}.${gap}`
      const when = `${niceDate(w.from)} to ${niceDate(w.to)}, ${w.covered} of ${w.asked} completed weeks`
      if (f('sales', 'none')) {
        if (w.missing.length) return `Not every week is loaded (${when}), so I cannot say which ${scope} sold nothing.${gap}`
        return ev.matched ? `${ev.matched} ${scope} had no sales in ${when}:\n${(r.rows as Row[]).slice(0, 10).map((x) => `- ${x.item_code} ${x.description}${x.inventory === null ? '' : `, ${units(num(x.inventory))} on hand`}`).join('\n')}` : `Every ${scope} sold in ${when}.`
      }
      if (!ev.matched) return `I found no sales for ${scope} in ${when}. Check the spelling, or tell me if you meant something else.${gap}`
      const top = (r.rows as Row[]).slice(0, 5).map((x) => `- ${x.item_code} ${x.description}: ${money(num(x.net_sales))}, ${units(num(x.qty))} units`)
      return [`Sales of ${scope}, ${when}: ${money(ev.totals.net_sales)} net sales and ${units(ev.totals.units)} units across ${ev.matched} item${ev.matched === 1 ? '' : 's'}.`, ...top, ev.matched > top.length ? 'Largest first; the totals include every match.' : '', gap, `Data as of ${niceDate(r.as_of ? r.as_of.slice(0, 10) : null)}.`].filter(Boolean).join('\n')
    },
  }

  const avg_sales: Tool = {
    def: { name: 'avg_sales', params: { weeks: { type: 'number', max: 52 } }, rowCap: 52, modelFields: ['fy', 'week', 'ty_sales'], modelRows: 13 },
    spec: { name: 'avg_sales', description: 'Average weekly sales for the store over the last N loaded weeks (default 13).', parameters: { type: 'object', properties: { weeks: { type: 'number' } } } },
    freshness: 'sales',
    whole: 'sales',
    run: async (a): Promise<ToolResult> => {
      const n = Math.min(asNumber(a.weeks) ?? 13, 52)
      const rows = await weekRows(a.store_id, n)
      const avg = rows.length ? rows.reduce((t, r) => t + num(r.ty_sales), 0) / rows.length : 0
      return { rows, as_of: await salesAsOf(rows[0]), row_count: rows.length, summary: { weeks: rows.length, average_weekly_sales: Math.round(avg * 100) / 100 } }
    },
    template: (r) => (r.summary?.weeks ? `You are averaging $${money(r.summary.average_weekly_sales)} a week over the last ${r.summary.weeks} weeks. Data as of ${r.as_of}.` : 'There are no sales figures loaded for your store yet.'),
  }

  const get_item_sales: Tool = {
    def: { name: 'get_item_sales', params: { item_code: { type: 'string' }, order: { type: 'string' }, measure: { type: 'string' }, period: { type: 'string' }, weeks: { type: 'number', max: 13 }, month: { type: 'number', max: 12 }, words: { type: 'string' } }, rowCap: 200, modelFields: ['item_code', 'description', 'qty', 'net_sales', 'store_rank', 'inventory', 'ask', ...REPORT_FIELDS], modelRows: 20 },
    spec: { name: 'get_item_sales', description: 'Item sales for the store over a period: the top 10 items by units or sales value (order "lowest" for the 10 lowest among the items that sold), or one item by item_code.', parameters: { type: 'object', properties: { item_code: { type: 'string' }, order: { type: 'string', enum: ['highest', 'lowest'] }, measure: { type: 'string', enum: ['units', 'value'] }, period: { type: 'string', enum: ['week', 'previous', 'month', 'last_month', 'named', 'weeks'] }, weeks: { type: 'number' }, month: { type: 'number' }, words: { type: 'string' } } } },
    freshness: 'sales',
    whole: 'sales',
    templateOnly: true, // the ranking, the period and the measure are all worked out by code
    run: async (a, s): Promise<ToolResult> => {
      const report = await reportFor(a, s)
      if (report) return report
      const p = await weeksFor(a.store_id, a)
      if (!p.latest) return { rows: [], as_of: null, row_count: 0 }
      const perWeek = await Promise.all(p.weeks.map((w) => itemWeek(a.store_id, w)))
      const totals = new Map<string, Row>()
      for (const week of perWeek) for (const r of week) { // newest week first, so stock and rank are the latest ones
        const t = totals.get(String(r.item_code))
        if (!t) totals.set(String(r.item_code), { ...r })
        else { t.qty = num(t.qty) + num(r.qty); t.net_sales = Math.round((num(t.net_sales) + num(r.net_sales)) * 100) / 100 }
      }
      let rows = [...totals.values()]
      if (rows.length && p.weeks.length > 1) for (const r of rows) delete r.store_rank // a one-week rank says nothing about several weeks
      const one = typeof a.item_code === 'string'
      if (one) rows = rows.filter((r) => r.item_code === a.item_code)
      if (one && !rows.length) { const ask = await didYouMean(String(a.item_code)).catch(() => ''); if (ask) return { rows: [{ ask }], as_of: nowIso(), row_count: 1 } }
      const lowest = a.order === 'lowest' && !one
      const byValue = a.measure === 'value'
      if (!one) rows = rows.filter((r) => num(r.qty) > 0) // returns and items with no sale are neither "sold most" nor "sold least"
      const [first, second] = byValue ? ['net_sales', 'qty'] : ['qty', 'net_sales']
      rows.sort((x, y) => (num(x[first]) - num(y[first]) || num(x[second]) - num(y[second])) * (lowest ? 1 : -1))
      const tied = rows.length ? rows.filter((r) => num(r[first]) === num(rows[0][first])).length : 0
      rows = rows.slice(0, 10)
      return { rows, as_of: await salesAsOf(p.latest), row_count: rows.length, summary: { ...p.label, lowest: lowest ? 1 : 0, by_value: byValue ? 1 : 0, tied } }
    },
    // One item when one was asked about, the top three when several were. Ties are said, not hidden.
    template: (r, question) => {
      const said = reportAnswer(r)
      if (said) return said
      const rows = r.rows as Row[]
      const s = r.summary ?? {}
      const code = itemsIn(question)[0]
      if (code && s.weeks) {
        const x = rows[0]
        return x ? `In ${periodName(s)} you sold ${x.qty} of ${x.description || code} (${code}) for $${money(num(x.net_sales))}. Data as of ${r.as_of}.` : `I have no sales for ${code} in ${periodName(s)}. Data as of ${r.as_of}.`
      }
      if (!rows.length) return s.loaded && !s.weeks ? noWeeks(s) : 'I do not have item sales for that in that period.'
      const when = periodName(s)
      const one = (x: Row) => `${x.description || x.item_code} (${x.item_code}), ${x.qty} sold for $${money(num(x.net_sales))}`
      const list = rows.slice(0, 3).map((x) => `- ${one(x)}`).join('\n')
      const lowest = s.lowest === 1, byValue = s.by_value === 1
      const what = byValue ? `${lowest ? 'lowest' : 'top'} by sales value` : lowest ? 'least sold' : 'most sold'
      if (lowest && !byValue && num(s.tied) > 1) return `In ${when}, ${s.tied} items sold only ${rows[0].qty} each, the fewest of the items that sold. They include:\n${list}\nData as of ${r.as_of}.`
      const many = rows.length > 1 && /\b(items|products|sellers|top \d+)\b/i.test(question)
      if (many) return `Your ${what} items in ${when}:\n${list}\nData as of ${r.as_of}.`
      return `In ${when} your ${what} item was ${one(rows[0])}${num(s.tied) > 1 ? `. ${num(s.tied) - 1} more sold the same number` : ''}. Data as of ${r.as_of}.`
    },
  }

  // ---------- Orders ----------
  /** What needs ordering, by the same rule as the Order screen and the bell (order_needs), added up by vendor. */
  const needs = async (store: unknown, s: Session): Promise<ToolResult> => {
    const ids = store ? [String(store)] : s.storeIds
    const all = await ok<Row[]>(db.rpc('order_needs', { p_stores: ids }))
    const recent = store ? null : await recentStock([...new Set(all.map((r) => String(r.store_id)))])
    const found = recent ? all.filter((r) => recent.use.has(String(r.store_id))) : all
    const vendors = new Map<string, Row & { stores: Set<string> }>()
    for (const r of found) {
      const v = vendors.get(String(r.vendor_no)) ?? { vendor_no: String(r.vendor_no), items: 0, units: 0, cost: 0, held: 0, customers: 0, stores: new Set<string>() }
      for (const k of ['items', 'units', 'cost', 'held', 'customers']) v[k] = cents(num(v[k]) + num(r[k]))
      if (num(r.units) > 0) v.stores.add(String(r.store_id))
      vendors.set(String(r.vendor_no), v)
    }
    const rows = [...vendors.values()].filter((v) => num(v.units) > 0 || num(v.held) > 0).sort((x, y) => num(y.units) - num(x.units)).map(({ stores, ...v }): Row => ({ ...v, stores: stores.size }))
    const total = (k: string) => cents(rows.reduce((t, r) => t + num(r[k]), 0))
    return { rows: rows.slice(0, 20), exact: true, as_of: recent ? (all.length ? recent.as_of : nowIso()) : await stockAsOf(store), row_count: Math.min(rows.length, 20), summary: { vendors: rows.length, need_items: total('items'), need_units: total('units'), held: total('held'), customer_units: total('customers'), left_out_stores: recent?.left ?? 0 } }
  }
  const needsText = (r: ToolResult): string => {
    const t = r.summary ?? {}
    if (!r.rows.length) return `Nothing needs ordering right now by the Order screen’s rule.${leftOut(num(t.left_out_stores))} Data as of ${r.as_of}.`
    const lines = (r.rows as Row[]).slice(0, 5).map((v) => `- Vendor ${v.vendor_no}: ${v.units} units over ${v.items} item${num(v.items) === 1 ? '' : 's'}${num(v.held) > 0 ? `, ${v.held} to check` : ''}`)
    const more = num(t.vendors) > 5 ? ' The largest are:' : ''
    return [`Yes: ${t.vendors} vendor${t.vendors === 1 ? ' has' : 's have'} something to order, ${t.need_units} units over ${t.need_items} item lines.${more}`, ...lines, num(t.held) > 0 ? '“To check” lines would last a long time at one box, so they are left for you to decide.' : '', 'Open the Order screen to review and order them.', leftOut(num(t.left_out_stores)).trim(), `Data as of ${r.as_of}.`].filter(Boolean).join('\n')
  }
  const get_orders: Tool = {
    def: { name: 'get_orders', params: { status: { type: 'string' }, words: { type: 'string' } }, rowCap: 20, costFields: ['cost'], modelFields: ['status', 'nav_ref', 'created_at', 'ordered_at', 'lines', 'units', 'vendor_no', 'items', 'cost', 'held', 'customers'], sumFields: ['units'] },
    spec: { name: 'get_orders', description: 'Stock orders for the store, newest first. status is open, copied, ordered or received (optional).', parameters: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'copied', 'ordered', 'received'] }, words: { type: 'string' } } } },
    freshness: 'orders',
    whole: 'all',
    run: async (a, s): Promise<ToolResult> => {
      if (typeof a.words === 'string' && NEEDS_ORDERING.test(a.words)) return needs(a.store_id, s)
      let q = inStore(db.from('order_summaries').select('status,nav_ref,created_at,ordered_at,lines,units,cost'), a.store_id)
      if (typeof a.status === 'string') q = q.eq('status', a.status)
      const rows = await ok<Row[]>(q.order('created_at', { ascending: false }).limit(num(a.limit) || 20))
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
    whenEmpty: 'You have no stock orders like that right now.',
    template: (r) => (r.exact ? needsText(r) : r.row_count ? `You have ${r.row_count} matching order${r.row_count === 1 ? '' : 's'}, ${r.summary?.total_units ?? 0} units in total. Data as of ${r.as_of}.` : 'No matching orders.'),
  }

  const get_stock: Tool = {
    def: { name: 'get_stock', params: { item_code: { type: 'string' } }, rowCap: 20, costFields: ['store_cost', 'normal_cost'], modelFields: ['item_code', 'actual_stock', 'qty_on_po', 'moq', 'cost_promo_until', 'ask'], modelRows: 20 },
    spec: { name: 'get_stock', description: "Current stock for the store: one item by item_code, or the 20 lowest-stock items. actual_stock is the inventory in LS. store_cost is what this store pays the vendor it orders from, ex GST (0 = no cost in LS for that vendor). cost_promo_until, when set, means that cost is a purchasing promotion ending that day, and normal_cost is the cost after it.", parameters: { type: 'object', properties: { item_code: { type: 'string' } } } },
    freshness: 'stock',
    whole: 'all',
    needsStore: (a) => typeof a.item_code !== 'string', // one item can be added up across stores; a lowest-stock list is one store's
    run: async (a): Promise<ToolResult> => {
      const raw = await allRows<Row>(() => {
        const q = inStore(db.from('store_stock').select('store_id,item_code,inventory,qty_on_po,moq,store_cost,cost_promo_until,normal_cost'), a.store_id)
        return typeof a.item_code === 'string' ? q.eq('item_code', a.item_code).order('store_id', { ascending: true }) : q.order('item_code', { ascending: true })
      })
      if (!a.store_id) {
        const recent = await recentStock(raw.map((r) => String(r.store_id)))
        const used = raw.filter((r) => recent.use.has(String(r.store_id)))
        if (!used.length) return { rows: [], as_of: nowIso(), row_count: 0 }
        const total = (f: (r: Row) => number) => used.reduce((t, r) => t + f(r), 0)
        const row = { item_code: String(used[0].item_code), actual_stock: total((r) => num(r.inventory)), qty_on_po: total((r) => num(r.qty_on_po)) }
        return { rows: [row], as_of: recent.as_of, row_count: 1, summary: { stores: used.length, left_out_stores: recent.left } }
      }
      if (!raw.length && typeof a.item_code === 'string') { const ask = await didYouMean(a.item_code).catch(() => ''); if (ask) return { rows: [{ ask }], as_of: nowIso(), row_count: 1 } }
      // actual stock = inventory minus the size of Qty. Sold not Posted (migration 044): worked out here by code, never by the model
      const rows = raw.map((r) => ({ item_code: r.item_code, actual_stock: num(r.inventory), qty_on_po: r.qty_on_po, moq: r.moq, store_cost: r.store_cost,
        ...(r.cost_promo_until ? { cost_promo_until: r.cost_promo_until, normal_cost: r.normal_cost } : {}) })) // a purchasing promotion (migration 106)
        .sort((x, y) => x.actual_stock - y.actual_stock).slice(0, a.item_code ? 1 : 20)
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      return { rows, as_of: (sync[0]?.finished_at as string) ?? null, row_count: rows.length }
    },
    template: (r) => {
      if (!r.rows.length) return 'I could not find that item in your store\'s stock.'
      if ((r.rows[0] as Row).ask) return String((r.rows[0] as Row).ask)
      if (r.row_count === 1) { const s = r.rows[0] as Row; return `${s.item_code}: ${s.actual_stock} in stock${r.summary?.stores ? ` across ${r.summary.stores} stores` : ''}, ${s.qty_on_po} on order.${leftOut(num(r.summary?.left_out_stores))} Data as of ${r.as_of}.` }
      return ''
    },
  }

  // ---------- Analytics (admin) ----------
  const events = async (days: number): Promise<AppEventRow[]> =>
    ok<AppEventRow[]>(db.from('app_events').select('id,at,email,store_id,session_id,kind,detail,device,device_id').gte('at', new Date(Date.now() - days * 864e5).toISOString()).order('at', { ascending: false }).limit(5000))
  const flagged_logins: Tool = {
    whole: 'none',
    def: { name: 'flagged_logins', params: { hours: { type: 'number', max: 168 } }, rowCap: 50, modelFields: ['severity', 'title', 'at'] },
    spec: { name: 'flagged_logins', description: 'Flagged sign-in findings (new device, overnight, bursts, far-away places) for the last N hours (default 24).', parameters: { type: 'object', properties: { hours: { type: 'number' } } } },
    freshness: 'orders',
    run: async (a): Promise<ToolResult> => {
      if (!analytics) throw new Error('analytics not available')
      const hours = Math.min(asNumber(a.hours) ?? 24, 168)
      const rows = analytics.findings(await events(Math.ceil(hours / 24) + 1), new Date(), hours).slice(0, 50)
      return { rows, as_of: nowIso(), row_count: rows.length, summary: { hours } }
    },
    templateOnly: true, // the counting and the layout are code's: one line for each kind of flag, most serious first
    whenEmpty: 'No sign-ins were flagged in that time.',
    template: (r) => {
      const kinds = new Map<string, { n: number; at: string }>()
      for (const x of r.rows as Row[]) { // already most serious first
        const k = kinds.get(String(x.title)) ?? { n: 0, at: '' }
        kinds.set(String(x.title), { n: k.n + 1, at: String(x.at) > k.at ? String(x.at) : k.at })
      }
      const hours = num(r.summary?.hours) || 24
      const when = hours > 24 ? `${Math.round(hours / 24)} days` : `${hours} hours`
      const lines = [...kinds].map(([title, k]) => `- ${title}: ${k.n}, latest ${labelFor(Date.parse(k.at))}`)
      return `${r.rows.length} flag${r.rows.length === 1 ? '' : 's'} across all stores in the last ${when}:\n${lines.join('\n')}\nOpen Analytics to see who.`
    },
  }
  const analytics_by_store: Tool = {
    whole: 'none',
    def: { name: 'analytics_by_store', params: { days: { type: 'number', max: 90 } }, rowCap: 50, modelFields: ['store', 'events', 'users', 'copied'] },
    spec: { name: 'analytics_by_store', description: 'App usage by store for the last N days (default 7): events, people, orders copied.', parameters: { type: 'object', properties: { days: { type: 'number' } } } },
    freshness: 'orders',
    run: async (a): Promise<ToolResult> => {
      if (!analytics) throw new Error('analytics not available')
      const stores = await ok<Row[]>(db.from('stores_basic').select('id,name'))
      const name = new Map(stores.map((s) => [s.id as string, s.name as string]))
      const rows = analytics.byStore(await events(Math.min(asNumber(a.days) ?? 7, 90))).map((r) => ({ ...r, store: name.get(r.store_id) ?? 'Unknown' }))
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
  }

  // ---------- Catalogue search (used to match a described photo or a half-remembered name to item codes) ----------
  const find_items: Tool = {
    whole: 'none',
    def: { name: 'find_items', params: { query: { type: 'string', required: true } }, rowCap: 10, modelFields: ['code', 'description', 'price', 'rrp', 'offer', 'offer_until', 'member_price', 'member_offer'], modelRows: 10 },
    spec: { name: 'find_items', description: "Search the item catalogue by words from the name, an item code or a barcode. Returns up to 10 active items with code, description and price: today's shelf price including GST. When an LS offer is on, price is the offer price and rrp, offer and offer_until are given. member_price is for members only, never the shelf price: say the member must be added on the POS.", parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    freshness: 'default',
    run: async (a): Promise<ToolResult> => {
      // Only letters, digits, spaces and dashes reach the filter, so a question cannot inject filter syntax.
      const words = String(a.query ?? '').replace(/[^A-Za-z0-9 -]/g, ' ').split(/\s+/).filter((w) => w.length > 1).slice(0, 6)
      if (!words.length) return { rows: [], as_of: nowIso(), row_count: 0 }
      let q = db.from('items').select('code,description,price,barcode').eq('blocked', false)
      for (const w of words) q = q.or(`description.ilike.%${w}%,code.ilike.%${w}%,barcode.eq.${w}`)
      const found = await ok<Row[]>(q.limit(10))
      // Today's LS offers for these items (as the caller, so the same rows the app shows). If they cannot be read, the RRP is the price.
      const offers = found.length ? await ok<OfferRow[]>(db.from('offer_lines').select(OFFER_SELECT).in('item_code', found.map((r) => String(r.code)))).catch(() => [] as OfferRow[]) : []
      const day = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
      const rows = found.map((r) => ({ code: r.code, description: r.description, ...shelfPrice(r.price == null ? null : num(r.price), offers.filter((o) => o.item_code === r.code), day) }))
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
  }


  // ---------- Order supporter: a DRAFT for the person to confirm. Nothing is ordered here. ----------
  /** One item the person named, as a one-line draft. A code that is not in the catalogue is never guessed: close ones are offered. */
  /** Saves a draft for the person to confirm, once: asking again for the same thing within half an hour finds the draft that is already waiting instead of piling up copies. */
  const saveDraft = async (store: unknown, payload: Record<string, unknown>): Promise<Row[]> => {
    const recent = await (async () => ok<Row[]>(db.from('ai_drafts').select('id,payload').eq('store_id', store).eq('kind', 'order').eq('status', 'draft').gte('created_at', new Date(Date.now() - 30 * 60000).toISOString()).order('created_at', { ascending: false }).limit(10)))().catch(() => [] as Row[]) // finding an earlier draft is only a convenience: if it cannot be read, a new one is saved
    const want = canon(payload)
    const same = (Array.isArray(recent) ? recent : []).find((r) => canon(r.payload) === want)
    if (same) return [{ id: same.id }]
    if (requestId) { const r = await db.rpc('ai_draft_save_for', { p_request: requestId, p_store: store, p_payload: payload }); if (r.error) throw new Error(String(r.error.message ?? 'draft not saved')); return [{ id: r.data }] }
    return ok<Row[]>(db.from('ai_drafts').insert({ store_id: store, kind: 'order', payload }).select('id'))
  }
  /** The recorded proposal behind a draft: the vendor and the item and quantity of each line (nothing else, so no cost), for the person's own tap to confirm. */
  const orderAction = async (store: unknown, vendor: string, lines: { item_code: string; qty: number }[]): Promise<{ action?: ActionRef }> => {
    const a = await propose(db, 'order_draft', String(store), { vendor_no: vendor, lines: lines.map((l) => ({ item_code: String(l.item_code), qty: Math.trunc(Number(l.qty)) })) }, Date.now(), requestId)
    return a ? { action: a } : {}
  }
  const draftItem = async (store: unknown, code: string, wanted: number, as_of: string | null, sees: boolean): Promise<ToolResult> => {
    const say = (ask: string): ToolResult => ({ rows: [{ ask }], as_of, row_count: 1 })
    const [stock, items] = await Promise.all([
      ok<Row[]>(db.from('store_stock').select('vendor_no,moq,store_cost,inventory,qty_on_po,po_blocked').eq('store_id', store).eq('item_code', code).limit(1)),
      ok<Row[]>(db.from('items').select('description,division,status,blocked').eq('code', code).limit(1)),
    ])
    const s = stock[0], item = items[0]
    if (!item) return say((await didYouMean(code)) || `I could not find item ${code}. Check the code and try again.`)
    const vendor = String(s?.vendor_no ?? '')
    if (!s || !vendor) return say(`${code} ${item.description} has no vendor in your store’s stock list, so I cannot add it to an order.`)
    const why = item.blocked || s.po_blocked ? 'It is blocked for ordering.' : noOrderReason(vendor, String(item.status ?? ''))
    if (why) return say(`${code} ${item.description} cannot be ordered. ${why}`)
    const open = await ok<Row[]>(db.from('orders').select('id').eq('store_id', store).eq('vendor_no', vendor).in('status', ['open', 'copied']).limit(1))
    const had = open[0] ? num((await ok<Row[]>(db.from('order_lines').select('qty').eq('order_id', open[0].id).eq('item_code', code).limit(1)))[0]?.qty) : 0
    const moq = num(s.moq) || 1
    const qty = wanted > 0 ? Math.floor(wanted) : moq
    const reason = `You asked for this item. ${num(s.inventory)} in stock, ${num(s.qty_on_po)} on order, box of ${moq}.${had ? ` ${had} already in this order: adding makes ${had + qty}.` : ''}`
    const lines = [{ item_code: code, description: String(item.description ?? ''), vendor_no: vendor, division: String(item.division ?? ''), qty, unit_cost: num(s.store_cost), why: reason, rules: [] as string[] }]
    const saved = await saveDraft(store, { vendor_no: vendor, lines: sees ? lines : lines.map(withoutCosts), skipped: 0, tags: [] }) // no costs in the draft row of a person who may not see them (they can read their own drafts)
    return { rows: lines, as_of, row_count: 1, summary: { one_item: 1, in_order: had }, draft: { id: String(saved[0].id), kind: 'order', store_id: String(store), vendor_no: vendor, skipped: 0, tags: [], ...(await orderAction(store, vendor, lines)) } }
  }

  const draft_order: Tool = {
    def: { name: 'draft_order', params: { vendor_no: { type: 'string' }, item_code: { type: 'string' }, qty: { type: 'number', max: 9999 } }, rowCap: MAX_LINES, costFields: ['unit_cost'], modelFields: ['item_code', 'qty', 'ask'], modelRows: MAX_LINES },
    spec: { name: 'draft_order', description: 'Prepare a draft order for one vendor from sales, stock and this store\'s own ordering rules. It only prepares a draft that the person must confirm. Needs vendor_no, or item_code (and qty if the person gave one) to put one named item on an order.', parameters: { type: 'object', properties: { vendor_no: { type: 'string' }, item_code: { type: 'string' }, qty: { type: 'number' } } } },
    freshness: 'stock',
    noCache: true, // saves a draft each time
    whenEmpty: 'There is nothing to draft. Either that vendor needs nothing right now, or I need its number: say "draft an order for vendor" and then the number.',
    templateOnly: true,
    run: async (a, s): Promise<ToolResult> => {
      const sees = !!(s.admin || s.roles.some((r) => r !== 'store'))
      const vendor = typeof a.vendor_no === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(a.vendor_no.trim()) ? a.vendor_no.trim() : ''
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      const as_of = (sync[0]?.finished_at as string) ?? null
      const code = typeof a.item_code === 'string' ? a.item_code.trim().toUpperCase() : ''
      if (/^[A-Z0-9-]{3,20}$/.test(code)) return draftItem(a.store_id, code, num(a.qty), as_of, sees)
      if (!vendor) return { rows: [], as_of, row_count: 0 }
      const inputs = await ok<Row[]>(db.rpc('ai_order_inputs', { p_store: a.store_id, p_vendor: vendor }))
      if (!inputs.length) return { rows: [], as_of, row_count: 0 }
      const [ctx, themeRows, zRows, ruleRows] = await Promise.all([
        ok<Row[]>(db.from('ai_store_context').select('tags').eq('store_id', a.store_id).limit(1)),
        ok<Row[]>(db.from('ai_item_themes').select('match_kind,match_value,theme').limit(2000)),
        ok<Row[]>(db.from('order_settings').select('value').eq('key', 'safety_z').limit(1)).catch(() => [] as Row[]), // 0 (no buffer) if the setting is not there yet
        ok<Row[]>(db.from('ai_order_rules').select('id,name,store_tag,theme,boost_pct,months,min_sold_weeks,active,store_id').eq('active', true).or(`store_id.is.null,store_id.eq.${a.store_id}`).limit(200)),
      ])
      const tags = ((ctx[0]?.tags as string[] | undefined) ?? []).map(String)
      const themesOf = (code: string, category: string, division: string) => themeRows.filter((t) => (t.match_kind === 'item' && t.match_value === code) || (t.match_kind === 'category' && category && t.match_value === category) || (t.match_kind === 'division' && division && t.match_value === division)).map((t) => String(t.theme))
      const rules: Rule[] = ruleRows.map((r) => ({ id: String(r.id), name: String(r.name), store_tag: String(r.store_tag ?? ''), theme: String(r.theme ?? ''), boost_pct: num(r.boost_pct), months: ((r.months as number[] | null) ?? []).map(Number), min_sold_weeks: num(r.min_sold_weeks), active: true }))
      const cands: Candidate[] = inputs.map((r) => ({
        item_code: String(r.item_code), description: String(r.description ?? ''), vendor_no: vendor, division: String(r.division ?? ''),
        series: ((r.series as number[]) ?? []).map(Number), storeUnits: ((r.store_units as number[]) ?? []).map(Number),
        inventory: num(r.inventory), onOrder: num(r.on_order), transferIn: num(r.transfer_in), inOrder: num(r.in_order), waiting: num(r.waiting), moq: num(r.moq) || 1, unitCost: num(r.store_cost),
        themes: themesOf(String(r.item_code), String(r.category ?? ''), String(r.division ?? '')),
      }))
      const { lines, skipped } = planOrder(cands, { weeks: num(inputs[0].cover_weeks) || DEFAULT_COVER, storeTags: tags, month: new Date().getMonth() + 1, safetyZ: num(zRows[0]?.value) }, rules)
      if (!lines.length) return { rows: [], as_of, row_count: 0 }
      const saved = await saveDraft(a.store_id, { vendor_no: vendor, lines: sees ? lines : lines.map(withoutCosts), skipped, tags })
      const units = lines.reduce((t, l) => t + l.qty, 0)
      return { rows: lines, as_of, row_count: lines.length, summary: { lines: lines.length, units, left_out: skipped }, draft: { id: String(saved[0].id), kind: 'order', store_id: String(a.store_id), vendor_no: vendor, skipped, tags, ...(await orderAction(a.store_id, vendor, lines)) } }
    },
    template: (r) => {
      const x = r.rows[0] as Row | undefined
      if (x?.ask) return String(x.ask)
      if (r.summary?.one_item) return `I have drafted ${x!.qty} x ${x!.item_code}.${r.summary.in_order ? ` Your order already has ${r.summary.in_order}.` : ''} Tap Add to my order and it waits on that vendor’s order until you place it. Nothing is added until you do. Data as of ${r.as_of}.`
      return `I have prepared a draft order of ${r.summary?.lines ?? r.row_count} lines (${r.summary?.units ?? 0} units) for you to look over.${r.summary?.left_out ? ` ${r.summary.left_out} smaller lines were left out to keep it short.` : ''} Nothing is ordered until you tap Add to my order. Data as of ${r.as_of}.`
    },
  }

  // ---------- Best promo buys: items on a purchasing promotion worth stocking up on (promo.ts), as a DRAFT for one vendor ----------
  const PROMO_VENDORS = 6 // how many vendors' promotions are always worked out when none is named
  const PROMO_MAX_VENDORS = 60 // and the most, however long it takes (the time budget stops it earlier)
  const PROMO_AT_ONCE = 3 // and how many of those reads run together
  const promo_buys: Tool = {
    def: { name: 'promo_buys', params: { vendor_no: { type: 'string' }, budget: { type: 'number', max: 10_000_000 } }, rowCap: MAX_LINES, costFields: ['unit_cost', 'normal_cost', 'saving_each', 'total_saving', 'why'], modelFields: ['item_code', 'description', 'qty', 'sold_13', 'in_stock', 'on_order', 'forecast', 'until', 'ask'], modelRows: MAX_LINES },
    spec: { name: 'promo_buys', description: 'The best items to buy while their purchase cost is on promotion: for each, the saving against the normal cost, units sold in the last 13 weeks, stock on hand and on order, and a forecast to the end of the promotion plus 8 weeks, with a suggested quantity rounded to the box. Ranked by total saving. Prepares a draft for one vendor (vendor_no, else the one that saves most) that the person must confirm.', parameters: { type: 'object', properties: { vendor_no: { type: 'string' }, budget: { type: 'number', description: 'A purchase budget in dollars: the buys are fitted to it' } } } },
    freshness: 'stock',
    noCache: true, // saves a draft each time
    whenEmpty: 'Nothing on a purchasing promotion needs buying for your store right now: either none of your items are on a promotional cost, or your stock already covers them.',
    templateOnly: true,
    run: async (a, s): Promise<ToolResult> => {
      // What this role may see of the costs: rows are stripped by the orchestrator (costFields), and the totals and the note are held to the same rule here.
      const sees = !!(s.admin || s.roles.some((r) => r !== 'store'))
      const asked = typeof a.vendor_no === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(a.vendor_no.trim()) ? a.vendor_no.trim().toUpperCase() : ''
      const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      const as_of = (sync[0]?.finished_at as string) ?? null
      // The store's promotional costs: only its own vendor's cost is ever stored (the sync), so another vendor's price never reaches here.
      const promo = await allRows<Row>(() => db.from('store_stock').select('item_code,vendor_no,store_cost,normal_cost,cost_promo_until').eq('store_id', a.store_id).gte('cost_promo_until', today).gt('store_cost', 0).order('item_code', { ascending: true }))
      const byCode = new Map(promo.map((r) => [String(r.item_code), r]))
      // Vendors with the most items on promotion first. Each one costs a read of the store's 13 weeks of sales, so with many suppliers on promotion
      // at once working them all out together ran past the time allowed and the answer failed. A named vendor is the only one read; otherwise the
      // few with the most promo items are read, a few at a time, and the rest are named so they can be asked for.
      const counts = new Map<string, number>()
      for (const r of promo) { const v = String(r.vendor_no ?? ''); if (v) counts.set(v, (counts.get(v) ?? 0) + 1) }
      const ranked = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([v]) => v)
      if (!ranked.length) return { rows: [], as_of, row_count: 0 }
      // A named vendor is the only one read. Otherwise EVERY eligible vendor is read, a few at a time, until the time budget is spent: the best buy is the best of all the vendors read, and any left
      // unread when the budget runs out are named (never silently dropped), so a vendor beyond the first few can still win.
      const wanted = asked ? (counts.has(asked) ? [asked] : []) : ranked.slice(0, PROMO_MAX_VENDORS)
      const vendors: string[] = []
      const inputs: Row[] = []
      const started = Date.now()
      for (let i = 0; i < wanted.length; i += PROMO_AT_ONCE) {
        if (i >= PROMO_VENDORS && Date.now() - started > promoBudget.ms) break // always the first few; then only while there is time
        const batch = wanted.slice(i, i + PROMO_AT_ONCE)
        inputs.push(...(await Promise.all(batch.map((v) => ok<Row[]>(db.rpc('ai_order_inputs', { p_store: a.store_id, p_vendor: v }))))).flat().filter((r) => byCode.has(String(r.item_code))))
        vendors.push(...batch)
      }
      const unread = asked ? [] : ranked.filter((v) => !vendors.includes(v))
      // (The facts are the same ones the Order supporter drafts from: ai_order_inputs, 13 weeks of sales, stock, on order, in the open order, MOQ; promo items only.)
      const statuses = new Map<string, string>()
      const codes = inputs.map((r) => String(r.item_code))
      for (let i = 0; i < codes.length; i += 200) for (const r of await ok<Row[]>(db.from('items').select('code,status').in('code', codes.slice(i, i + 200)))) statuses.set(String(r.code), String(r.status ?? ''))
      const buys = promoBuys(inputs.filter((r) => !noOrderReason(String(r.vendor_no), statuses.get(String(r.item_code)) ?? '')).map((r) => {
        const p = byCode.get(String(r.item_code))!
        return {
          item_code: String(r.item_code), description: String(r.description ?? ''), vendor_no: String(r.vendor_no), division: String(r.division ?? ''),
          series: ((r.series as number[]) ?? []).map(Number), inventory: num(r.inventory), on_order: num(r.on_order), transfer_in: num(r.transfer_in), in_order: num(r.in_order), moq: num(r.moq) || 1,
          promo_cost: num(p.store_cost), normal_cost: p.normal_cost == null ? null : num(p.normal_cost), until: String(p.cost_promo_until),
        }
      }), today)
      const totals = byVendor(buys)
      const vendor = asked || totals[0]?.vendor_no || ''
      let lines = buys.filter((b) => b.vendor_no === vendor).slice(0, MAX_LINES)
      if (!lines.length) return { rows: [], as_of, row_count: 0 }
      // A purchase budget (dollars asked for, whole cents inside): the best saving per dollar first, whole boxes, never over. Only a role that sees costs can be told what is spent.
      const budgetAsked = Number(a.budget) > 0
      let fit: ReturnType<typeof fitBudget> | null = null
      if (budgetAsked && sees) {
        fit = fitBudget(lines.map((l) => ({ item_code: l.item_code, qty: l.qty, box: l.box, unit_cost_cents: toCents(l.unit_cost), saving_each_cents: toCents(l.saving_each) })), toCents(Number(a.budget)))
        const take = new Map(fit.chosen.map((c) => [c.item_code, c.qty]))
        lines = lines.filter((l) => take.has(l.item_code)).map((l) => ({ ...l, qty: take.get(l.item_code)!, total_saving: Math.round(l.saving_each * take.get(l.item_code)! * 100) / 100 }))
        if (!lines.length) return { rows: [], as_of, row_count: 0, summary: { budget: fit.budget_cents / 100, nothing_fits: 1 } }
      }
      const others = totals.filter((t) => t.vendor_no !== vendor)
      // Saving the draft is separate from the recommendation: if it fails, the recommendation is still right and is still shown, with a plain line saying there is no draft to add from.
      const saved = await saveDraft(a.store_id, { vendor_no: vendor, lines: sees ? lines : lines.map(withoutCosts), skipped: 0, tags: [] }).catch(() => null)
      const units = lines.reduce((t, l) => t + l.qty, 0)
      const saving = Math.round(lines.reduce((t, l) => t + l.total_saving, 0) * 100) / 100
      return {
        rows: lines, as_of, row_count: lines.length, summary: { lines: lines.length, units, ...(saved?.[0] ? {} : { draft_failed: 1 }), ...(sees ? { total_saving: saving } : {}), ...(fit ? { budget: fit.budget_cents / 100, spent: fit.spent_cents / 100, cut_back: fit.chosen.filter((c) => c.cut_back).length, left_out: fit.left_out.length } : budgetAsked ? { budget_hidden: 1 } : {}), other_vendors: others.length, after_weeks: AFTER_WEEKS, vendors_eligible: ranked.length, vendors_checked: vendors.length },
        ...(others.length || unread.length ? { note: [
          others.length ? `Other vendors with promo buys: ${others.slice(0, 5).map((t) => `${t.vendor_no} (${t.lines} item${t.lines === 1 ? '' : 's'}${sees ? `, save $${t.total_saving.toFixed(2)}` : ''})`).join(', ')}${others.length > 5 ? ` and ${others.length - 5} more` : ''}.` : '',
          unread.length ? `Also on promotion, not worked out here: ${unread.slice(0, 8).join(', ')}${unread.length > 8 ? ` and ${unread.length - 8} more` : ''}.` : '',
          'Ask for "best promo buys for" a vendor to draft theirs.',
        ].filter(Boolean).join(' ') } : {}),
        ...(saved?.[0] ? { draft: { id: String(saved[0].id), kind: 'order', store_id: String(a.store_id), vendor_no: vendor, skipped: 0, tags: [], ...(await orderAction(a.store_id, vendor, lines)) } } : {}),
      }
    },
    template: (r) => {
      const sm = r.summary ?? {}
      const vendor = String((r.rows[0] as Row | undefined)?.vendor_no ?? '')
      const lines = sm.lines ?? r.row_count
      const partial = typeof sm.vendors_checked === 'number' && typeof sm.vendors_eligible === 'number' && sm.vendors_checked < sm.vendors_eligible
      const worth = typeof sm.total_saving === 'number' ? `saving $${num(sm.total_saving).toFixed(2)} against the normal cost, most saving first` : 'ranked by promotion value'
      return [
        partial ? `Best among the ${sm.vendors_checked} of ${sm.vendors_eligible} suppliers checked.` : '',
        `Best promo buys${vendor ? ` for ${vendor}` : ''}: ${lines} item${lines === 1 ? '' : 's'}, ${sm.units ?? 0} units, ${worth}.`,
        `Each is enough to last until its promotion ends and ${sm.after_weeks ?? AFTER_WEEKS} weeks after, from what it has sold, less what you hold.`,
        r.note ?? '',
        typeof sm.budget === 'number' && typeof sm.spent === 'number' ? `Within your $${num(sm.budget).toFixed(2)} budget: $${num(sm.spent).toFixed(2)} is spent, most saving per dollar first, in whole boxes.${num(sm.cut_back) ? ` ${sm.cut_back} line${num(sm.cut_back) === 1 ? ' was' : 's were'} cut back to fit.` : ''}${num(sm.left_out) ? ` ${sm.left_out} did not fit or could not be priced.` : ''}` : '',
        sm.budget_hidden ? 'A budget needs cost figures, which your role does not see, so I have shown the list without one.' : '',
        sm.draft_failed ? 'I could not save a draft from this, so there is no Add to my order button this time: the list is still right, and asking again will try to save it again. Nothing has been ordered.' : 'Nothing is ordered until you tap Add to my order.',
        `Data as of ${r.as_of}.`,
      ].filter(Boolean).join(' ')
    },
  }

  // ---------- Sales analyst: comparisons, trends and movers, all worked out by code (analyst.ts) ----------
  const compare_weeks: Tool = {
    whole: 'sales',
    def: { name: 'compare_weeks', params: {}, rowCap: 1, modelFields: ['fy', 'week', 'ty_sales', 'ly_sales', 'ty_trans', 'units', 'basket', 'vs_ly', 'vs_ly_pct', 'vs_ly_direction', 'prev_fy', 'prev_week', 'prev_sales', 'prev_trans', 'prev_units', 'prev_basket', 'vs_prev', 'vs_prev_pct', 'vs_prev_direction', 'trans_change', 'units_change', 'volume_effect', 'basket_effect'] },
    spec: { name: 'compare_weeks', description: 'The latest loaded week against the week before and the same week last year, with the change in dollars and percent, the change in transactions and basket, and how much of the dollar change came from more or fewer transactions (volume_effect) and from a bigger or smaller basket (basket_effect). Use for compare and why questions about sales.', parameters: { type: 'object', properties: {} } },
    freshness: 'sales',
    whenEmpty: 'There are no sales figures loaded for your store yet.',
    run: async (a): Promise<ToolResult> => {
      const rows = await weekRows(a.store_id, 2)
      if (!rows.length) return { rows: [], as_of: null, row_count: 0 }
      const { row, summary } = compareWeeks(rows[0] as never, rows[1] as never)
      return { rows: [row], as_of: await salesAsOf(rows[0]), row_count: 1, summary }
    },
  }

  const sales_trend: Tool = {
    whole: 'sales',
    def: { name: 'sales_trend', params: { weeks: { type: 'number', max: 26 } }, rowCap: 26, modelFields: ['fy', 'week', 'ty_sales', 'ly_sales', 'vs_ly_pct', 'vs_ly_direction'], modelRows: 26 },
    spec: { name: 'sales_trend', description: 'Weekly sales for the last N loaded weeks (default 8, at most 26) with the total, average, best and worst week, how many weeks rose and fell, and the change over the period. Use for trend questions.', parameters: { type: 'object', properties: { weeks: { type: 'number' } } } },
    freshness: 'sales',
    whenEmpty: 'There are no sales figures loaded for your store yet.',
    // Written by code from the approved totals alone. Used when a model narration is missing, empty or only JSON, so the screen, the chart and the voice still say the same figures.
    template: (r) => {
      const s = r.summary
      if (!s?.weeks) return ''
      const ly = s.last_year_total && s.vs_last_year_pct !== undefined ? ` That is ${Math.abs(s.vs_last_year_pct)}% ${s.vs_last_year_pct < 0 ? 'down on' : 'up on'} the same weeks last year ($${money(s.last_year_total)}).` : ''
      const asOf = r.as_of ? ` Data as of ${new Date(r.as_of).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.` : ''
      if (s.weeks < 2) return `Only 1 week of sales is loaded: $${money(s.total_sales)}.${ly}${asOf}`
      return `Sales over the last ${s.weeks} weeks were $${money(s.total_sales)}, averaging $${money(s.average_weekly_sales)} a week. The best week was week ${s.highest_week} at $${money(s.highest_week_sales)} and the lowest was week ${s.lowest_week} at $${money(s.lowest_week_sales)}. Sales rose in ${s.weeks_up} and fell in ${s.weeks_down} of the weeks.${ly}${asOf}`
    },
    run: async (a): Promise<ToolResult> => {
      const n = Math.max(2, Math.min(Math.floor(asNumber(a.weeks) ?? 8), 26))
      const rows = await weekRows(a.store_id, n)
      if (!rows.length) return { rows: [], as_of: null, row_count: 0 }
      const t = salesTrend(rows as never)
      return { rows: t.rows, as_of: await salesAsOf(rows[0]), row_count: t.rows.length, summary: t.summary }
    },
  }

  const item_movers: Tool = {
    whole: 'sales',
    def: { name: 'item_movers', params: {}, rowCap: 10, modelFields: ['item_code', 'description', 'direction', 'qty', 'prev_qty', 'qty_change', 'sales', 'prev_sales', 'sales_change'], modelRows: 10 },
    spec: { name: 'item_movers', description: 'The items whose sales rose or fell the most between the latest loaded week and the week before: units, sales and the change. Use to explain what drove a change in sales.', parameters: { type: 'object', properties: {} } },
    freshness: 'sales',
    whenEmpty: 'I do not have item sales for two weeks to compare yet.',
    run: async (a): Promise<ToolResult> => {
      const w = await weekRows(a.store_id, 2)
      if (w.length < 2) return { rows: [], as_of: null, row_count: 0 }
      const [now, prev] = await Promise.all([itemWeek(a.store_id, w[0]), itemWeek(a.store_id, w[1])])
      const slim = (rs: Row[]) => rs.map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), qty: num(r.qty), net_sales: num(r.net_sales) }))
      const m = itemMovers(slim(now), slim(prev))
      return { rows: m.rows, as_of: await salesAsOf(w[0]), row_count: m.rows.length, summary: { ...m.summary, week: num(w[0].week), prev_week: num(w[1].week) } }
    },
  }

  // ---------- Sales outlook: what to expect over the next 13 weeks. A flat carry-forward of the recent rate (no seasonal lift: only 26 weeks are loaded). ----------
  const money0 = (n: number) => Math.round(n).toLocaleString('en-AU')
  const item_outlook: Tool = {
    def: { name: 'item_outlook', params: { item_code: { type: 'string' } }, rowCap: 1, modelFields: ['item_code', 'description', 'weeks_of_history', 'recent_weeks', 'horizon_weeks', 'rate_per_week', 'recent_rate_per_week', 'trend', 'next_13_weeks', 'in_stock', 'on_order', 'stock_lasts_weeks', 'cover_target_weeks', 'suggested_order', 'moq'], modelRows: 1 },
    spec: { name: 'item_outlook', description: 'The outlook for ONE item at the store (needs item_code): units a week, units expected over the next 13 weeks, how many weeks the stock lasts, and what to order to reach the store\'s cover target. A flat outlook from recent weeks, no seasonal lift.', parameters: { type: 'object', properties: { item_code: { type: 'string' } }, required: ['item_code'] } },
    freshness: 'sales',
    whenEmpty: 'I do not have enough weeks of sales for that item to give an outlook yet (it needs at least 4).',
    run: async (a): Promise<ToolResult> => {
      const code = typeof a.item_code === 'string' && /^[A-Za-z0-9._-]{1,30}$/.test(a.item_code.trim()) ? a.item_code.trim() : ''
      if (!code) return { rows: [], as_of: null, row_count: 0, note: 'Which item? Give me its code (for example ABC123) and I will work out its outlook.' }
      const cal = await weekRows(a.store_id, 26) // the weeks this store has results for, newest first
      if (!cal.length) return { rows: [], as_of: null, row_count: 0, note: 'There are no weeks of sales loaded for your store yet, so I cannot give an outlook for any item.' }
      const first = await ok<Row[]>(db.from('sales_item_week').select('fy,week').eq('store_id', a.store_id).order('fy', { ascending: true }).order('week', { ascending: true }).limit(1))
      const rows = await ok<Row[]>(db.from('sales_item_week').select('fy,week,qty').eq('store_id', a.store_id).eq('item_code', code).order('fy', { ascending: false }).order('week', { ascending: false }).limit(26))
      const from = first[0] ? num(first[0].fy) * 100 + num(first[0].week) : 0
      const qty = new Map(rows.map((r) => [num(r.fy) * 100 + num(r.week), num(r.qty)]))
      // Every loaded week counts, so a week with no row is a week with nothing sold; weeks before item sales were loaded are left out.
      const history = [...cal].reverse().filter((w) => num(w.fy) * 100 + num(w.week) >= from).map((w) => qty.get(num(w.fy) * 100 + num(w.week)) ?? 0)
      const [stock, item, prefs, sync] = await Promise.all([
        ok<Row[]>(db.from('store_stock').select('inventory,qty_on_po,transfer_in,moq,vendor_no').eq('store_id', a.store_id).eq('item_code', code).limit(1)),
        ok<Row[]>(db.from('items').select('description').eq('code', code).limit(1)),
        ok<Row[]>(db.from('store_prefs').select('cover_weeks').eq('store_id', a.store_id).limit(1)),
        ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1)),
      ])
      if (!stock[0]) return { rows: [], as_of: null, row_count: 0, note: `${code} is not on this store's stock list, so I have no outlook for it. Check the code, or ask for an item the store ranges.` }
      const s0 = stock[0]
      // head office's weeks for this item's vendor (its lead time) win over the store's own target, as on the Order screen; before migration 065 there is no table
      const vendorWeeks = typeof s0.vendor_no === 'string' && s0.vendor_no ? num((await ok<Row[]>(db.from('vendor_cover').select('cover_weeks').eq('vendor_no', s0.vendor_no).limit(1)).catch(() => []))[0]?.cover_weeks) : 0
      const o = itemOutlook({ code, description: String(item[0]?.description ?? ''), history, inventory: num(s0.inventory), on_order: num(s0.qty_on_po), transfer_in: num(s0.transfer_in), moq: num(s0.moq) || 1, cover_target: coverFor(vendorWeeks || num(prefs[0]?.cover_weeks) || DEFAULT_COVER, history.length) })
      if (!o) return { rows: [], as_of: null, row_count: 0, note: `${code} has only ${Math.min(history.length, RATE_WEEKS)} ${history.length === 1 ? 'week' : 'weeks'} of sales loaded here, and an outlook needs at least ${MIN_WEEKS}, so I will not guess one.` }
      // the older of the two sources is how fresh the whole answer is
      const salesAt = await salesAsOf(cal[0]); const stockAt = (sync[0]?.finished_at as string) ?? null
      const asOf = salesAt && stockAt ? (salesAt < stockAt ? salesAt : stockAt) : salesAt ?? stockAt
      return { rows: [o.row], as_of: asOf, row_count: 1, summary: o.summary }
    },
    template: (r) => {
      const x = r.rows[0] as Row | undefined
      if (!x) return 'I do not have enough weeks of sales for that item to give an outlook yet (it needs at least 4).'
      const lasts = x.stock_lasts_weeks === null ? 'It is not selling, so the stock does not run down.' : `With ${num(x.in_stock)} in stock and ${num(x.on_order)} on order, that lasts about ${x.stock_lasts_weeks} ${x.stock_lasts_weeks === 1 ? 'week' : 'weeks'}.`
      const order = num(x.suggested_order) > 0 ? `To hold ${x.cover_target_weeks} weeks you would order ${x.suggested_order} (it comes in boxes of ${x.moq}).` : `That already covers your target of ${x.cover_target_weeks} weeks, so nothing needs ordering.`
      const trend = x.trend === 'up' ? ` The last 4 weeks are running higher, at ${x.recent_rate_per_week} a week.` : x.trend === 'down' ? ` The last 4 weeks are running lower, at ${x.recent_rate_per_week} a week.` : ''
      return `${x.item_code}${x.description ? `, ${x.description}` : ''}: expect about ${x.rate_per_week} sales a week (the average of the last ${x.weeks_of_history} weeks), so about ${x.next_13_weeks} sold over the next 13 weeks.${trend} ${lasts} ${order} This carries the recent rate forward with no seasonal lift. Data as of ${r.as_of}.`
    },
  }

  const sales_outlook: Tool = {
    whole: 'sales',
    def: { name: 'sales_outlook', params: {}, rowCap: 1, modelFields: ['weeks_of_history', 'recent_weeks', 'horizon_weeks', 'average_weekly_sales', 'recent_average_weekly_sales', 'trend', 'next_13_weeks_sales'], modelRows: 1 },
    spec: { name: 'sales_outlook', description: 'The store\'s sales outlook for the next 13 weeks: the recent weekly average carried forward, and whether the last 4 weeks run above or below it. Flat, no seasonal lift.', parameters: { type: 'object', properties: {} } },
    freshness: 'sales',
    whenEmpty: 'I do not have enough weeks of sales loaded to give an outlook yet (it needs at least 4).',
    run: async (a): Promise<ToolResult> => {
      const weeks = await weekRows(a.store_id, 13)
      const o = storeOutlook(weeks as never)
      if (!o) return { rows: [], as_of: null, row_count: 0 }
      return { rows: o.rows, as_of: await salesAsOf(weeks[0]), row_count: 1, summary: o.summary }
    },
    template: (r) => {
      const x = r.rows[0] as Row | undefined
      if (!x) return 'I do not have enough weeks of sales loaded to give an outlook yet (it needs at least 4).'
      const t = x.trend === 'up' ? ' The last 4 weeks are running above that average.' : x.trend === 'down' ? ' The last 4 weeks are running below that average.' : ''
      return `Your sales have averaged $${money0(num(x.average_weekly_sales))} a week over the last ${x.weeks_of_history} weeks, so about $${money0(num(x.next_13_weeks_sales))} over the next 13 weeks if that continues.${t} This carries the recent average forward with no seasonal lift. Data as of ${r.as_of}.`
    },
  }

  // ---------- Quote supporter: lookups only. What is saved, what is owed, what is in stock now. It promises nothing. ----------
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
  const DOC_COLS = 'id,doc_type,doc_number,status,total_cents,due_date,created_at,fulfilment,archived_at,customer_name,valid_until:payload->>validUntil,customer_ref:payload->>customerRef'
  /** An archived invoice (123) is out of every list, count and total, as it is in Documents and Reports. */
  const live = (r: Row) => !r.archived_at
  const asDoc = (r: Row): DocRow => ({ id: String(r.id), doc_type: String(r.doc_type), doc_number: String(r.doc_number), status: String(r.status), total_cents: num(r.total_cents), due_date: (r.due_date as string) ?? null, created_at: String(r.created_at ?? ''), fulfilment: (r.fulfilment as string) ?? null, customer_name: String(r.customer_name ?? ''), payload: { validUntil: String(r.valid_until ?? ''), lines: Array.isArray(r.lines) ? (r.lines as never) : [] } })
  const payments = async (store: unknown, ids?: string[]): Promise<{ document_id: string; amount_cents: number; kind?: string; paid_on?: string }[]> => {
    const query = () => { const q = inStore(db.from('payments').select('document_id,amount_cents,kind,paid_on'), store); return ids ? q.in('document_id', ids) : q }
    const found = store ? await ok<Row[]>(query().limit(5000)) : await allRows<Row>(() => query().order('id', { ascending: true }))
    return found.map((p) => ({ document_id: String(p.document_id), amount_cents: num(p.amount_cents), kind: String(p.kind ?? ''), paid_on: String(p.paid_on ?? '') }))
  }
  /** A document number as people say it ("1042") or as saved ("QUO-ALP-1042"). Only letters, digits and dashes reach the filter. */
  const findDoc = async (store: unknown, wanted: unknown, extra = ''): Promise<Row | null> => {
    const n = typeof wanted === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(wanted.trim()) ? wanted.trim() : ''
    if (!n) return null
    const rows = await ok<Row[]>(db.from('documents').select(DOC_COLS + extra).eq('store_id', store).in('doc_type', [...QUOTE_TYPES]).or(`doc_number.eq.${n},doc_number.ilike.%-${n}`).limit(1))
    return rows[0] ?? null
  }
  const STATUS_WORD: Record<string, string> = { open: 'open', part_paid: 'part paid', paid: 'paid', void: 'void' }
  const FULFIL_WORD: Record<string, string> = { to_order: 'still to be ordered', ordered: 'ordered', arrived: 'arrived', collected: 'collected' }
  const docFields = ['doc_type', 'doc_number', 'status', 'total', 'paid', 'balance', 'created_at', 'due_date', 'valid_until', 'fulfilment', 'overdue', 'expired']
  /** Which of these documents hold an item from one supplier: the supplier this store buys the item from, else the item's own (as Documents shows it). */
  const fromSupplier = async (store: unknown, raw: Row[], supplier: string): Promise<Set<string>> => {
    const codesOf = (r: Row) => lineCodes({ lines: Array.isArray(r.lines) ? (r.lines as never) : [] }).map((l) => l.code)
    const codes = [...new Set(raw.flatMap(codesOf))]
    const own = new Map<string, string>(), at = new Map<string, string>()
    for (let n = 0; n < codes.length; n += 150) { // in batches, so a long list of items still fits in one request
      const part = codes.slice(n, n + 150)
      const [items, stock] = await Promise.all([
        ok<Row[]>(db.from('items').select('code,vendor_no').in('code', part)),
        store ? ok<Row[]>(db.from('store_stock').select('item_code,vendor_no').eq('store_id', store).in('item_code', part)) : Promise.resolve([] as Row[]),
      ])
      for (const i of items) own.set(String(i.code).toUpperCase(), String(i.vendor_no ?? '').toUpperCase())
      for (const s of stock) if (s.vendor_no) at.set(String(s.item_code).toUpperCase(), String(s.vendor_no).toUpperCase())
    }
    return new Set(raw.filter((r) => codesOf(r).some((c) => (at.get(c) ?? own.get(c)) === supplier)).map((r) => String(r.id)))
  }

  const find_quotes: Tool = {
    whole: 'all',
    def: { name: 'find_quotes', params: { status: { type: 'string' }, doc_type: { type: 'string' }, only: { type: 'string' }, customer: { type: 'string' }, supplier: { type: 'string' } }, rowCap: 20, modelFields: [...docFields, 'ask'], modelRows: 20 },
    spec: { name: 'find_quotes', description: 'Saved quotes, tax invoices and customer orders for the store, newest first. Optional: status (open, part_paid, paid, void), doc_type (Quote, Tax Invoice, Customer Order), only (overdue, expired or unpaid), customer (part of a name), supplier (a supplier number: only documents holding an item from that supplier). Customer names are never shown to the model.', parameters: { type: 'object', properties: { status: { type: 'string', enum: [...STATUSES] }, doc_type: { type: 'string', enum: [...QUOTE_TYPES] }, only: { type: 'string', enum: ['overdue', 'expired', 'unpaid'] }, customer: { type: 'string' }, supplier: { type: 'string' } } } },
    freshness: 'orders',
    whenEmpty: 'I could not find any saved documents that match.',
    run: async (a): Promise<ToolResult> => {
      const supplier = typeof a.supplier === 'string' && /^[A-Za-z0-9-]{2,20}$/.test(a.supplier.trim()) ? a.supplier.trim().toUpperCase() : ''
      if (a.supplier !== undefined && !supplier) return { rows: [{ ask: 'Which supplier? Give me the supplier number.' }], as_of: nowIso(), row_count: 1 }
      let q = inStore(db.from('documents').select(supplier ? DOC_COLS + ',lines:payload->lines' : DOC_COLS), a.store_id).in('doc_type', typeof a.doc_type === 'string' && (QUOTE_TYPES as readonly string[]).includes(a.doc_type) ? [a.doc_type] : [...QUOTE_TYPES])
      if (typeof a.status === 'string' && (STATUSES as readonly string[]).includes(a.status)) q = q.eq('status', a.status)
      const who = typeof a.customer === 'string' ? a.customer.replace(/[^A-Za-z0-9' -]/g, ' ').trim().slice(0, 40) : ''
      if (who.length >= 2) q = q.ilike('customer_name', `%${who}%`)
      const raw = (await ok<Row[]>(q.order('created_at', { ascending: false }).limit(200))).filter(live)
      const keep = supplier ? await fromSupplier(a.store_id, raw, supplier) : null
      const docs = raw.map(asDoc).filter((d) => !keep || keep.has(d.id))
      const pays = docs.length ? await payments(a.store_id, docs.map((d) => d.id)) : []
      let rows = docs.map((d) => enrich(d, pays, today()))
      if (a.only === 'overdue') rows = rows.filter((r) => r.overdue)
      else if (a.only === 'expired') rows = rows.filter((r) => r.expired)
      else if (a.only === 'unpaid') rows = rows.filter((r) => (r.status === 'open' || r.status === 'part_paid') && r.doc_type !== 'Quote')
      const all = rows.length
      rows = rows.slice(0, 20)
      const sum = (k: string) => Math.round(rows.reduce((t, r) => t + (r[k] as number), 0) * 100) / 100
      return { rows, as_of: nowIso(), row_count: rows.length, summary: { matching: all, total_value: sum('total'), balance_owing: sum('balance') } }
    },
    template: (r) => {
      const rows = r.rows as Row[]
      if (!rows.length) return ''
      if (rows[0].ask) return String(rows[0].ask)
      const list = rows.slice(0, 5).map((d) => `${d.doc_type} ${d.doc_number} (${STATUS_WORD[String(d.status)] ?? d.status}, $${money(num(d.total))}${num(d.balance) > 0 ? `, $${money(num(d.balance))} owing` : ''})`).join('; ')
      return `I found ${r.summary?.matching ?? rows.length} matching document${(r.summary?.matching ?? rows.length) === 1 ? '' : 's'}${rows.length < (r.summary?.matching ?? 0) ? `, showing the newest ${rows.length}` : ''}: ${list}. Data as of ${r.as_of}.`
    },
  }

  const get_quote: Tool = {
    def: { name: 'get_quote', params: { doc_number: { type: 'string', required: true } }, rowCap: 1, modelFields: [...docFields, 'reference', 'line_count', 'items', 'payments'] }, // reference: what staff typed in the invoice's Customer reference box (an order number, say)
    spec: { name: 'get_quote', description: 'One saved quote, tax invoice or customer order by its number (for example 1042): status, total, paid, balance owing, dates, the customer reference typed on an invoice, the item codes and quantities, and the payments recorded. Needs doc_number.', parameters: { type: 'object', properties: { doc_number: { type: 'string' } }, required: ['doc_number'] } },
    freshness: 'orders',
    whenEmpty: 'I could not find that quote or invoice in your store. Check the number and try again.',
    run: async (a): Promise<ToolResult> => {
      const r = await findDoc(a.store_id, a.doc_number, ',lines:payload->lines')
      if (!r) return { rows: [], as_of: nowIso(), row_count: 0 }
      const doc = asDoc(r)
      const pays = await payments(a.store_id, [doc.id])
      const lines = lineCodes({ lines: doc.payload?.lines })
      const row = { ...enrich(doc, pays, today()), reference: String(r.customer_ref ?? '').trim().slice(0, 80), line_count: lines.length, items: lines.map((l) => ({ code: l.code, qty: l.qty })), payments: pays.map((p) => ({ kind: p.kind, amount: Math.round(p.amount_cents) / 100, paid_on: p.paid_on })) }
      return { rows: [row], as_of: nowIso(), row_count: 1 }
    },
    template: (r) => {
      const d = r.rows[0] as Row | undefined
      if (!d) return ''
      const bits = [`${d.doc_type} ${d.doc_number} is ${d.doc_type === 'Customer Order' && d.fulfilment ? FULFIL_WORD[String(d.fulfilment)] ?? d.status : STATUS_WORD[String(d.status)] ?? d.status}`,
        `The total is $${money(num(d.total))}, $${money(num(d.paid))} has been paid and $${money(num(d.balance))} is owing`,
        d.created_at ? `It was saved on ${d.created_at}` : '', d.valid_until ? `The saved valid-until date is ${d.valid_until}` : '', d.due_date ? `The due date is ${d.due_date}` : '', d.reference ? `The customer reference is ${d.reference}` : '',
        d.overdue ? 'It is overdue' : '', d.expired ? 'The quote has passed its valid-until date' : ''].filter(Boolean)
      return `${bits.join('. ')}. Data as of ${r.as_of}.`
    },
  }

  const quote_summary: Tool = {
    whole: 'all',
    def: { name: 'quote_summary', params: {}, rowCap: 12, modelFields: ['doc_type', 'status', 'count', 'total'], modelRows: 12 },
    spec: { name: 'quote_summary', description: 'Counts and values of the store\'s quotes, invoices and customer orders: open quotes and their value, expired quotes, unpaid and overdue invoices and the balance owing, customer orders still to be ordered.', parameters: { type: 'object', properties: {} } },
    freshness: 'orders',
    whenEmpty: 'There are no saved quotes or invoices yet.',
    run: async (a): Promise<ToolResult> => {
      const saved = () => inStore(db.from('documents').select(DOC_COLS), a.store_id).in('doc_type', [...QUOTE_TYPES])
      const docs = (a.store_id ? await ok<Row[]>(saved().limit(2000)) : await allRows<Row>(() => saved().order('id', { ascending: true }))).filter(live).map(asDoc)
      if (!docs.length) return { rows: [], as_of: nowIso(), row_count: 0 }
      const s = summariseDocs(docs, await payments(a.store_id), today())
      return { rows: s.rows, as_of: nowIso(), row_count: s.rows.length, summary: s.summary }
    },
    template: (r) => {
      const s = r.summary
      if (!s) return ''
      return `You have ${s.quotes_open} open quote${s.quotes_open === 1 ? '' : 's'} worth $${money(s.quotes_open_value)} (${s.quotes_expired} past the saved valid-until date), and ${s.invoices_unpaid} unpaid invoice${s.invoices_unpaid === 1 ? '' : 's'} with $${money(s.invoices_unpaid_balance)} owing, of which ${s.invoices_overdue} ${s.invoices_overdue === 1 ? 'is' : 'are'} overdue ($${money(s.invoices_overdue_balance)}). ${s.customer_orders_to_order} customer order${s.customer_orders_to_order === 1 ? ' is' : 's are'} still to be ordered. Data as of ${r.as_of}.`
    },
  }

  const check_quote_stock: Tool = {
    def: { name: 'check_quote_stock', params: { doc_number: { type: 'string', required: true } }, rowCap: 20, modelFields: ['item_code', 'needed', 'actual_stock', 'qty_on_po', 'known', 'enough'], modelRows: 20 },
    spec: { name: 'check_quote_stock', description: 'For one saved quote or customer order by number: each item line, how many are needed, the store\'s stock now and on order, and whether the stock shown covers it. It is a snapshot, never a promise. Needs doc_number.', parameters: { type: 'object', properties: { doc_number: { type: 'string' } }, required: ['doc_number'] } },
    freshness: 'stock',
    whenEmpty: 'I could not find that document, or it has no item lines, in your store. Check the number and try again.',
    run: async (a): Promise<ToolResult> => {
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      const as_of = (sync[0]?.finished_at as string) ?? null
      const r = await findDoc(a.store_id, a.doc_number, ',lines:payload->lines')
      const lines = r ? lineCodes({ lines: Array.isArray(r.lines) ? (r.lines as never) : [] }) : []
      if (!lines.length) return { rows: [], as_of, row_count: 0 }
      const raw = await ok<Row[]>(db.from('store_stock').select('item_code,inventory,qty_on_po').eq('store_id', a.store_id).in('item_code', lines.map((l) => l.code)).limit(100))
      const stock = raw.map((s) => ({ item_code: String(s.item_code), actual_stock: num(s.inventory), qty_on_po: num(s.qty_on_po) }))
      const c = stockCheck(lines, stock)
      return { rows: c.rows, as_of, row_count: c.rows.length, summary: c.summary }
    },
    template: (r) => {
      const s = r.summary
      if (!s) return ''
      return `Of ${s.lines} item line${s.lines === 1 ? '' : 's'} on that document, the stock shown now covers ${s.lines - s.short_lines} and does not cover ${s.short_lines}${s.unknown_lines ? ` (${s.unknown_lines} not found in your store's stock list)` : ''}. Data as of ${r.as_of}.`
    },
  }

  // ---------- Planner: what to do today, and reminders (in the app only; George never saves one, the person does) ----------
  const dayEnd = () => { const d = today(); return zonedToUtc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 23, 59) }
  const reminderRows = async (limit: number): Promise<{ id: string; text: string; due_at: string }[]> =>
    (await ok<Row[]>(db.from('ai_reminders').select('id,text,due_at').is('done_at', null).order('due_at', { ascending: true }).limit(limit))).map((r) => ({ id: String(r.id), text: String(r.text), due_at: String(r.due_at) }))

  const typed = buildItemTools(db, { ok, num, cents, stockAsOf })
  // "Prepare a draft" after a reorder recommendation: exactly the lines and quantities that were just recommended (the same lookup, run again), for ONE vendor, and within a budget when
  // one was given. The money is worked out in whole cents by code (budget.ts); nothing here is ordered until the person's own tap confirms the recorded proposal.
  const baseReorder = typed.reorder_for_items
  const reorderDraft: Tool = {
    ...baseReorder,
    def: { ...baseReorder.def, params: { ...baseReorder.def.params, draft: { type: 'number', max: 1 }, multi: { type: 'number', max: 1 }, budget: { type: 'number', max: 10_000_000 }, strategy: { type: 'string' }, priority: { type: 'string' } }, costFields: ['unit_cost'], modelFields: [...(baseReorder.def.modelFields ?? []), 'qty', 'ask'] },
    spec: { ...baseReorder.spec, description: baseReorder.spec.description + ' With draft=1 (and an optional budget in dollars) it prepares a draft order from exactly those recommended lines, for the person to confirm.', parameters: { ...baseReorder.spec.parameters, properties: { ...(baseReorder.spec.parameters as { properties: Record<string, unknown> }).properties, draft: { type: 'number' }, multi: { type: 'number', description: '1 together with draft and a budget: spend the one budget across ALL the suppliers of the recommended lines and prepare one draft for each (only when the person asked for drafts for each supplier)' }, budget: { type: 'number' }, strategy: { type: 'string', description: 'how a limited budget is served, only when the person said how: urgent (running out soonest first, the default), savings (biggest promotional saving first), demand (fastest sellers first), balanced (one line from each supplier in turn), priority (the items named in priority first)' }, priority: { type: 'string', description: 'with strategy=priority: the item codes the person wants served first, comma separated' } } } as typeof baseReorder.spec.parameters },
    run: async (a, s): Promise<ToolResult> => {
      const res = await baseReorder.run(a, s)
      if (!a.draft) return res
      const say = (ask: string): ToolResult => ({ ...res, rows: [{ ask }], row_count: 1, summary: { ...res.summary, drafted: 0 } })
      const sees = !!(s.admin || s.roles.some((r) => r !== 'store'))
      const budgetAsked = Number(a.budget) > 0
      const strategyAsked = a.strategy !== undefined && String(a.strategy) !== ''
      if (strategyAsked && !(STRATEGIES as string[]).includes(String(a.strategy))) return say(`I can spend a budget in these ways: ${STRATEGIES.map((x) => `${x} (${STRATEGY_WORDS[x]})`).join('; ')}. Tell me which one.`)
      const strat = (strategyAsked ? String(a.strategy) : 'urgent') as Strategy
      const priority = String(a.priority ?? '').split(/[,\s]+/).filter(Boolean)
      if (strat === 'priority' && !priority.length) return say('Which items should be served first? Give me their item codes.')
      const rows = (res.rows as Row[]).filter((r) => r.verdict === 'order' && num(r.suggested_order) > 0)
      if (res.summary?.stock_stale || res.summary?.history_short || res.summary?.no_weeks || !rows.length) return say(res.summary?.stock_stale || res.summary?.history_short || res.summary?.no_weeks ? (baseReorder.template?.(res, '') ?? '') : 'Nothing in that list needs ordering right now, so there is nothing to draft.')
      if (budgetAsked && !sees) return say('A budget needs cost figures, which your role does not see, so I have not prepared a draft against one. Ask again without a budget and I will draft the whole recommendation.')
      const vendors = [...new Set(rows.map((r) => String(r.vendor_no ?? '')))]
      // Several suppliers, when the person asked for drafts across them: ONE budget spent across all of them (promotional lines first, then the least stock left), and one draft with its
      // own confirmation for each supplier. Nothing is combined into a single order, and each draft stands or falls on its own.
      if (a.multi && vendors.length > 1) {
        if (!budgetAsked) return say('Tell me the most you want to spend in total, and I will share it across the suppliers and prepare one draft for each.')
        const codes = rows.map((r) => String(r.item_code))
        const stock = await ok<Row[]>(db.from('store_stock').select('item_code,store_cost,cost_promo_until,normal_cost').eq('store_id', a.store_id).in('item_code', codes))
        const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
        const info = new Map(stock.map((x) => [String(x.item_code), { cost: num(x.store_cost), promo: x.cost_promo_until != null && String(x.cost_promo_until) >= today, normal: x.normal_cost == null ? 0 : num(x.normal_cost) }]))
        const plan = allocateAcrossSuppliers(rows.map((r) => ({ item_code: String(r.item_code), vendor_no: String(r.vendor_no ?? ''), qty: num(r.suggested_order), box: num(r.moq) || 1, unit_cost_cents: info.get(String(r.item_code))?.cost ? toCents(info.get(String(r.item_code))!.cost) : null, weeks_left: r.stock_lasts_weeks == null ? null : num(r.stock_lasts_weeks), promo: !!info.get(String(r.item_code))?.promo, saving_each_cents: info.get(String(r.item_code))?.promo && info.get(String(r.item_code))!.normal > info.get(String(r.item_code))!.cost ? toCents(info.get(String(r.item_code))!.normal) - toCents(info.get(String(r.item_code))!.cost) : null, rate_per_week: r.rate_per_week == null ? null : num(r.rate_per_week) })), toCents(Number(a.budget)), strat, priority)
        if (!plan.vendors.length) return { ...res, rows: [], row_count: 0, summary: { ...res.summary, drafted: 0, budget: plan.budget_cents / 100, nothing_fits: 1 } }
        const byCode = new Map(rows.map((r) => [String(r.item_code), r]))
        const drafts: NonNullable<ToolResult['draft']>[] = []
        const allLines: Row[] = []
        for (const v of plan.vendors) {
          const lines = v.lines.map((c) => { const r = byCode.get(c.item_code)!; return { item_code: c.item_code, description: String(r.description ?? ''), vendor_no: v.vendor_no, division: '', qty: c.qty, unit_cost: c.cost_cents / c.qty / 100, why: `Recommended: ${num(r.in_stock)} on hand, ${num(r.on_order)} on order, selling about ${num(r.rate_per_week)} a week${info.get(c.item_code)?.promo ? ', on a promotional cost' : ''}.${c.cut_back ? ' Cut back to fit your total budget.' : ''}` } })
          const saved = await saveDraft(a.store_id, { vendor_no: v.vendor_no, lines: sees ? lines : lines.map(withoutCosts), skipped: 0, tags: [] })
          drafts.push({ id: String(saved[0].id), kind: 'order', store_id: String(a.store_id), vendor_no: v.vendor_no, skipped: 0, tags: [], ...(await orderAction(a.store_id, v.vendor_no, lines)) })
          allLines.push(...lines)
        }
        const units = plan.vendors.reduce((n, v) => n + v.units, 0)
        const supplierList = plan.vendors.map((v) => `${v.vendor_no} ${v.lines.length} ${v.lines.length === 1 ? 'line' : 'lines'}`).join(', ')
        return { ...res, rows: allLines, row_count: allLines.length, summary: { drafted: plan.vendors.length, multi: 1, lines: allLines.length, units, left_out: plan.left_out.length, ...(sees ? { spent: plan.spent_cents / 100 } : {}), budget: plan.budget_cents / 100 }, draft: drafts[0], drafts, note: `${supplierList}. Budget served as: ${plan.strategy.says}.` } as ToolResult
      }
      if (vendors.length !== 1 || !vendors[0]) return say(vendors.length > 1 ? `These items come from ${vendors.length} suppliers (${vendors.map((v) => v || 'none on record').join(', ')}) and a draft order is for one supplier. Say "draft an order for vendor" and the number to draft that supplier's lines.` : 'These items have no supplier in your store’s stock list, so I cannot draft an order for them.')
      const vendor = vendors[0]
      const codes = rows.map((r) => String(r.item_code))
      const stock = await ok<Row[]>(db.from('store_stock').select('item_code,store_cost,moq').eq('store_id', a.store_id).in('item_code', codes))
      const costOf = new Map(stock.map((x) => [String(x.item_code), num(x.store_cost)]))
      // most urgent first: the fewest weeks of stock left, then by code, so the same question always spends the same money the same way
      const urgentFirst = [...rows].sort((x, y) => (x.stock_lasts_weeks == null ? 1e9 : num(x.stock_lasts_weeks)) - (y.stock_lasts_weeks == null ? 1e9 : num(y.stock_lasts_weeks)) || String(x.item_code).localeCompare(String(y.item_code)))
      // another way of serving the budget (demand, priority, ...) when the person asked for one; savings and balanced need promotional costs or several suppliers, so for one supplier's plain restock they fall back to urgency and say so
      const rowOf = new Map(rows.map((r) => [String(r.item_code), r]))
      const ordered = strat === 'demand' || strat === 'priority' ? orderByStrategy(rows.map((r) => ({ item_code: String(r.item_code), vendor_no: vendor, qty: num(r.suggested_order), box: num(r.moq) || 1, unit_cost_cents: null, weeks_left: r.stock_lasts_weeks == null ? null : num(r.stock_lasts_weeks), promo: false, rate_per_week: r.rate_per_week == null ? null : num(r.rate_per_week) })), strat, priority).map((l) => rowOf.get(l.item_code)!) : urgentFirst
      const servedAs = strat === 'demand' || strat === 'priority' || strat === 'urgent' ? STRATEGY_WORDS[strat].replace(' (items on a promotional cost first)', '') : `${STRATEGY_WORDS.urgent.replace(' (items on a promotional cost first)', '')} (${strat} needs ${strat === 'savings' ? 'a promotional cost' : 'several suppliers'}, so it does not apply to one supplier's restock)`
      const plan = budgetAsked ? fitRestock(ordered.map((r) => ({ item_code: String(r.item_code), qty: num(r.suggested_order), box: num(r.moq) || 1, unit_cost_cents: costOf.get(String(r.item_code)) ? toCents(costOf.get(String(r.item_code))!) : null })), toCents(Number(a.budget))) : null
      const qtyOf = new Map(plan ? plan.chosen.map((c) => [c.item_code, c.qty]) : ordered.map((r) => [String(r.item_code), num(r.suggested_order)]))
      const lines = ordered.filter((r) => (qtyOf.get(String(r.item_code)) ?? 0) > 0).map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), vendor_no: vendor, division: '', qty: qtyOf.get(String(r.item_code))!, unit_cost: costOf.get(String(r.item_code)) ?? 0, why: `Recommended: ${num(r.in_stock)} on hand, ${num(r.on_order)} on order, selling about ${num(r.rate_per_week)} a week.${plan && qtyOf.get(String(r.item_code))! < num(r.suggested_order) ? ' Cut back to fit your budget.' : ''}`, rules: [] as string[] }))
      if (!lines.length) return { ...res, rows: [], row_count: 0, summary: { ...res.summary, drafted: 0, budget: toCents(Number(a.budget)) / 100, nothing_fits: 1 } }
      const saved = await saveDraft(a.store_id, { vendor_no: vendor, lines: sees ? lines : lines.map(withoutCosts), skipped: plan ? plan.left_out.length : 0, tags: [] })
      const units = lines.reduce((t, l) => t + l.qty, 0)
      const spent = lines.reduce((t, l) => t + toCents(l.unit_cost) * l.qty, 0)
      return { ...res, rows: lines, row_count: lines.length, summary: { drafted: 1, lines: lines.length, units, left_out: plan ? plan.left_out.length : 0, ...(sees ? { spent: spent / 100 } : {}), ...(plan ? { budget: plan.budget_cents / 100 } : {}) }, ...(plan && strategyAsked ? { note: `Budget served as: ${servedAs}.` } : {}), draft: { id: String(saved[0].id), kind: 'order', store_id: String(a.store_id), vendor_no: vendor, skipped: plan ? plan.left_out.length : 0, tags: [], ...(await orderAction(a.store_id, vendor, lines)) } }
    },
    template: (r, q) => {
      const x = r.rows[0] as Row | undefined
      if (x?.ask) return String(x.ask)
      if (r.summary?.multi) { const sm = r.summary; const ds = (r.drafts ?? []) as { vendor_no: string }[]; return `I have prepared ${ds.length} separate draft orders, one for each of ${ds.map((d) => d.vendor_no).join(', ')} (${sm.lines} lines, ${sm.units} units), costing $${num(sm.spent).toFixed(2)} of your $${num(sm.budget).toFixed(2)} total budget. Check each one and confirm it on its own; nothing is ordered until you do.${sm.left_out ? ` ${sm.left_out} ${sm.left_out === 1 ? 'line' : 'lines'} did not fit the budget and ${sm.left_out === 1 ? 'is' : 'are'} not in any draft.` : ''} ${typeof r.note === 'string' && /Budget served as/.test(r.note) ? r.note.slice(r.note.indexOf('Budget served as')) + ' This is the order the lines were taken in, not a claim that it is the best possible spend.' : ''}`.trim() }
      if (!r.summary?.drafted) return r.summary?.nothing_fits ? `Nothing in that list fits a budget of $${num(r.summary.budget).toFixed(2)}, so I have not drafted anything.` : (baseReorder.template?.(r, q) ?? '')
      const sm = r.summary
      return `I have prepared a draft order of ${sm.lines} ${sm.lines === 1 ? 'line' : 'lines'} (${sm.units} units) for vendor ${(r.draft as { vendor_no: string }).vendor_no}${typeof sm.budget === 'number' && typeof sm.spent === 'number' ? `, costing $${num(sm.spent).toFixed(2)} of your $${num(sm.budget).toFixed(2)} budget` : ''}.${sm.left_out ? ` ${sm.left_out} ${sm.left_out === 1 ? 'line' : 'lines'} did not fit the budget and ${sm.left_out === 1 ? 'was' : 'were'} left out.` : ''}${typeof r.note === 'string' && /Budget served as/.test(r.note) ? ` ${r.note} This is the order the lines were taken in, not a claim that it is the best possible spend.` : ''} Nothing is ordered until you tap Add to my order. Data as of ${r.as_of ? niceDate(String(r.as_of).slice(0, 10)) : 'unknown'}.`
    },
  }
  typed.reorder_for_items = reorderDraft
  const daily_brief: Tool = {
    def: { name: 'daily_brief', params: {}, rowCap: 10, modelFields: ['area', 'priority', 'text'], modelRows: 10 },
    spec: { name: 'daily_brief', description: 'What needs attention today for this person and store: overdue invoices, reminders that are due, customer orders to order, quotes past or near their valid-until date, stock orders left open, items with no stock, and a notable change in sales. Chosen and worded by code.', parameters: { type: 'object', properties: {} } },
    noCache: true, // reads this person's private reminders: the shared cache key has no user in it, so nothing here may be cached
    freshness: 'orders',
    templateOnly: true,
    run: async (a, sess): Promise<ToolResult> => {
      const nowMs = Date.now(), t = today()
      const skipped: string[] = []
      const [docs, pays, openOrders, stock, sync, weeks, rem] = await Promise.allSettled([
        (async () => (await ok<Row[]>(db.from('documents').select(DOC_COLS).eq('store_id', a.store_id).in('doc_type', [...QUOTE_TYPES]).limit(2000))).filter(live))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => payments(a.store_id))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => ok<Row[]>(db.from('order_summaries').select('status,created_at').eq('store_id', a.store_id).eq('status', 'open').limit(500)))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => allRows<Row>(() => db.from('store_stock').select('inventory').eq('store_id', a.store_id).order('item_code', { ascending: true })))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1)))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => weekRows(a.store_id, 2))(), // a failing source (even one that throws at once) is named in the list, never fatal
        (async () => reminderRows(50))(), // a failing source (even one that throws at once) is named in the list, never fatal
      ])
      const got = <T,>(r: PromiseSettledResult<T>, name: string): T | null => { if (r.status === 'fulfilled') return r.value; skipped.push(name); return null }
      const d = got(docs, 'quotes and invoices'), p = got(pays, 'quotes and invoices') ?? []
      const rows = d ? d.map(asDoc).map((x) => enrich(x, p, t)) : []
      const in3 = new Date(Date.parse(`${t}T00:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10)
      const overdue = rows.filter((r) => r.overdue)
      const stockOk = sync.status === 'fulfilled' && sync.value[0]?.finished_at && nowMs - Date.parse(String(sync.value[0].finished_at)) <= (MAX_AGE_MS.stock ?? 0)
      const st = got(stock, 'stock')
      if (st && !stockOk) skipped.push('stock (the last sync is old)')
      const wk = got(weeks, 'sales')
      const asOfSales = wk && wk[0] ? await salesAsOf(wk[0]) : null
      const salesOk = !!asOfSales && nowMs - Date.parse(asOfSales) <= (MAX_AGE_MS.sales ?? 0)
      if (wk && wk[0] && !salesOk) skipped.push('sales (the data is old)')
      const oo = got(openOrders, 'stock orders')
      const rm = got(rem, 'your reminders') ?? []
      // Stock-out risks come from the same typed stock tool a person would ask (so the same permissions, windows and freshness rules apply); a failure is named, not fatal.
      let risks: { item_code: string; inventory: number; cover_weeks: number | null }[] | null = null
      if (stockOk && salesOk) {
        try {
          const r = await typed.stock_by_items.run({ store_id: a.store_id, cover_below: 2, sold_only: 1, sort: 'sales' } as never, sess)
          risks = (r.rows as Row[]).filter((x) => x.cover_weeks !== null && x.cover_weeks !== undefined).map((x) => ({ item_code: String(x.item_code), inventory: num(x.inventory), cover_weeks: num(x.cover_weeks) }))
        } catch { skipped.push('stock risks') }
      }
      const cmp = wk && wk[0] && salesOk ? compareWeeks(wk[0] as never, wk[1] as never).row : null
      const brief = buildBrief({
        today: t,
        overdueInvoices: { count: overdue.length, balance: Math.round(overdue.reduce((s, r) => s + (r.balance as number), 0) * 100) / 100 },
        quotes: { expired: rows.filter((r) => r.expired).length, expiringSoon: rows.filter((r) => r.doc_type === 'Quote' && r.status === 'open' && !r.expired && typeof r.valid_until === 'string' && r.valid_until >= t && r.valid_until <= in3).length },
        customerOrdersToOrder: rows.filter((r) => r.doc_type === 'Customer Order' && r.fulfilment === 'to_order').length,
        openStockOrders: oo ? oo.filter((o) => nowMs - Date.parse(String(o.created_at)) > 3 * 864e5).length : 0,
        noStockItems: st && stockOk ? st.filter((s) => num(s.inventory) <= 0).length : null,
        sales: cmp ? { week: num(cmp.week), sales: num(cmp.ty_sales), vsPrevPct: typeof cmp.vs_prev_pct === 'number' ? cmp.vs_prev_pct : null } : null,
        reminders: rm.filter((r) => Date.parse(r.due_at) <= dayEnd()).map((r) => ({ text: r.text, overdue: Date.parse(r.due_at) < nowMs })),
        risks,
        skipped,
      })
      return { rows: brief, as_of: nowIso(), row_count: brief.length, summary: { lines: brief.filter((b) => b.area !== 'note' && b.area !== 'clear').length } }
    },
    template: (r) => briefText(r.rows as never),
  }

  const my_reminders: Tool = {
    whole: 'none',
    def: { name: 'my_reminders', params: {}, rowCap: 20, modelFields: ['text', 'due', 'overdue'], modelRows: 20 },
    spec: { name: 'my_reminders', description: 'The person\'s own open reminders, earliest first, with when each is due and whether it is late.', parameters: { type: 'object', properties: {} } },
    noCache: true, // reads this person's private reminders: the shared cache key has no user in it, so nothing here may be cached
    freshness: 'orders',
    templateOnly: true,
    whenEmpty: 'You have no open reminders.',
    run: async (): Promise<ToolResult> => {
      const nowMs = Date.now()
      const rows = (await reminderRows(20)).map((r) => ({ id: r.id, text: r.text, due: labelFor(Date.parse(r.due_at)), overdue: Date.parse(r.due_at) < nowMs }))
      return { rows, as_of: nowIso(), row_count: rows.length, summary: { open: rows.length, late: rows.filter((r) => r.overdue).length } }
    },
    template: (r) => `You have ${r.row_count} open reminder${r.row_count === 1 ? '' : 's'}${r.summary?.late ? `, ${r.summary.late} late` : ''}:\n${(r.rows as Row[]).map((x) => `- ${x.text} (${x.due}${x.overdue ? ', late' : ''})`).join('\n')}`,
  }

  const draft_reminder: Tool = {
    whole: 'none',
    def: { name: 'draft_reminder', params: { text: { type: 'string', required: true } }, rowCap: 1, modelFields: ['ask', 'text', 'due'], modelRows: 1 },
    spec: { name: 'draft_reminder', description: 'Prepare a reminder from what the person said, for example "remind me to call Pat tomorrow at 3pm". It only prepares a draft that the person must check and save. The date is worked out by code.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
    freshness: 'default',
    noCache: true, // reads the clock each time
    templateOnly: true,
    run: async (a): Promise<ToolResult> => {
      const p = parseWhen(String(a.text ?? '').slice(0, 300), Date.now())
      if (!p.text) return { rows: [{ ask: 'What should I remind you about? For example: "remind me to call Pat tomorrow at 3pm".' }], as_of: nowIso(), row_count: 1 }
      if (p.due === null) return { rows: [{ ask: 'When should I remind you? For example: tomorrow at 3pm, next Friday, or 28 Nov at 9am. I will not guess a time.' }], as_of: nowIso(), row_count: 1 }
      const text = p.text.slice(0, 200)
      const due_at = new Date(p.due).toISOString()
      // Recorded as a proposal the person's own tap can confirm (hash, version, expiry, one per request); if that cannot be recorded the card still works the way it always did.
      const action = await propose(db, 'reminder', typeof a.store_id === 'string' ? a.store_id : null, { text, due_at, label: p.label }, Date.now(), requestId)
      return { rows: [{ text, due: p.label }], as_of: nowIso(), row_count: 1, reminder: { text, due_at, label: p.label, ...(action ? { action } : {}) } }
    },
    template: (r) => {
      const x = r.rows[0] as Row | undefined
      if (!x) return ''
      if (x.ask) return String(x.ask)
      return `I can set this reminder: “${x.text}” for ${x.due}. Check it, change anything you need, and tap Save. Nothing is saved until you do.`
    },
  }

  // ---------- Labels: the four standard designs, with their size and how many fit on an A4 sheet (a test checks these equal the app's own). ----------
  const list_label_types: Tool = {
    whole: 'none',
    def: { name: 'list_label_types', params: {}, rowCap: 4, modelFields: ['name', 'size', 'per_sheet'], modelRows: 4 },
    spec: { name: 'list_label_types', description: 'The four label types a store can print, with their size and how many fit on an A4 sheet.', parameters: { type: 'object', properties: {} } },
    freshness: 'default',
    templateOnly: true,
    run: async (): Promise<ToolResult> => ({ rows: LABELS.map((x) => ({ ...x })), as_of: nowIso(), row_count: LABELS.length }),
    template: (r) => `You can print ${r.row_count} label types:\n${(r.rows as Row[]).map((x) => `- ${x.name}: ${x.size}, ${x.per_sheet} per A4 sheet`).join('\n')}`,
  }

  // ---------- Labels: what is waiting to print (the store's own list, each label type, and the price updates operations sent) ----------
  const LIST_NAME: Record<string, string> = { price: 'Price updates', '': 'Labels list', shelf: 'Shelf strip', hook: 'Hook', clearance: 'Clearance', strip: 'Clearance strip' }
  const labels_waiting: Tool = {
    def: { name: 'labels_waiting', params: {}, rowCap: 6, modelFields: ['list', 'items', 'labels', 'own_items', 'latest'], modelRows: 6 },
    spec: { name: 'labels_waiting', description: 'The labels waiting to print at the store: for each list (Price updates sent by operations, the Labels list, and each label type) how many items and labels, how many are the store\'s own items, and when the latest was added.', parameters: { type: 'object', properties: {} } },
    freshness: 'default',
    noCache: true, // the list changes as people scan and print
    templateOnly: true,
    whenEmpty: 'No labels are waiting to print in your store.',
    run: async (a): Promise<ToolResult> => {
      const got = await ok<Row[]>(db.from('label_queue').select('item_code,qty,category,custom,added_at').eq('store_id', a.store_id).order('added_at', { ascending: false }).limit(2000))
      const rows = Object.keys(LIST_NAME).flatMap((c) => {
        const mine = got.filter((g) => String(g.category ?? '') === c)
        if (!mine.length) return []
        return [{ list: LIST_NAME[c], items: mine.length, labels: mine.reduce((t, g) => t + num(g.qty), 0), own_items: mine.filter((g) => g.custom === true).length, latest: String(mine[0].added_at ?? '').slice(0, 10) }]
      })
      return { rows, as_of: nowIso(), row_count: rows.length, summary: { items: rows.reduce((t, r) => t + r.items, 0), labels: rows.reduce((t, r) => t + r.labels, 0) } }
    },
    template: (r) => {
      const rows = r.rows as Row[]
      if (!rows.length) return ''
      const n = num(r.summary?.items)
      const lines = rows.map((x) => `- ${x.list}: ${x.items} item${num(x.items) === 1 ? '' : 's'}, ${x.labels} label${num(x.labels) === 1 ? '' : 's'}${num(x.own_items) > 0 ? `, ${x.own_items} your own` : ''}${x.latest ? `, latest added ${x.latest}` : ''}`)
      return `You have ${n} item${n === 1 ? '' : 's'} waiting for labels:\n${lines.join('\n')}\nPrint them on the Labels screen.`
    },
  }

  // ---------- How the screens work: fixed words, checked against the app. No data is read, so nothing here can be wrong about a store. ----------
  const helpTool = (name: string, description: string, topics: Help[], fallback: string): Tool => ({
    whole: 'none',
    def: { name, params: { about: { type: 'string' } }, rowCap: 1, modelFields: ['topic', 'text'], modelRows: 1 },
    spec: { name, description, parameters: { type: 'object', properties: { about: { type: 'string' } } } },
    freshness: 'default',
    templateOnly: true,
    run: async (a): Promise<ToolResult> => {
      const about = typeof a.about === 'string' ? a.about.slice(0, 300) : ''
      const hit = topics.find((t) => t.re.test(about))
      return { rows: [{ topic: hit?.topic ?? 'general', text: hit?.text ?? fallback }], as_of: nowIso(), row_count: 1 }
    },
    template: (r) => String((r.rows[0] as Row | undefined)?.text ?? ''),
  })
  const label_help = helpTool('label_help', 'How the Labels screen works: adding your own item for something not on the system, price update labels sent by operations, and printing. about is the question as asked.', LABEL_HELP, LABEL_HELP_GENERAL)
  const quote_help = helpTool('quote_help', 'How quotes and invoices work on screen: the customer reference on an invoice, the remittance line, and finding customer orders by supplier. about is the question as asked.', QUOTE_HELP, QUOTE_HELP_GENERAL)

  return { list_label_types, labels_waiting, label_help, quote_help, get_sales_report, avg_sales, get_item_sales, sales_by_items, compare_weeks, sales_trend, item_movers, item_outlook, sales_outlook, get_orders, get_stock, find_items, draft_order, promo_buys, find_quotes, get_quote, quote_summary, check_quote_stock, daily_brief, my_reminders, draft_reminder, flagged_logins, analytics_by_store, ...typed, ...buildInsightTools(db, { ok, num, cents, stockAsOf }) }
}

/** Reads everything the edge function needs to know about the caller from the database, never from the request body. */
export async function sessionFor(db: Db, userId: string, email: string, requestedStore: string | null): Promise<Session | null> {
  const person = (await ok<Row[]>(db.from('app_users').select('active,is_admin,sees_all_sales,is_operations,must_change_password').eq('user_id', userId).limit(1)))[0]
  // The main admin is an admin by sign-in email, with or without the tick on their own record: ask the database, as the app and RLS do.
  const owner = (await db.rpc('is_owner')).data === true
  if (!owner && (!person || !person.active || person.must_change_password)) return null
  const admin = owner || !!person?.is_admin
  const mine = await ok<Row[]>(db.from('store_members').select('store_id,role').eq('user_id', userId))
  const roles = new Set<Session['roles'][number]>()
  for (const m of mine) roles.add(m.role === 'manager' ? 'manager' : 'store')
  if (person?.sees_all_sales) roles.add('area')
  if (person?.is_operations) roles.add('ops')
  if (admin) roles.add('admin')
  const storeIds = mine.map((m) => m.store_id as string)
  // An admin, an operations person and an area manager see every store (Row Level Security still decides what each table lets them read), so they may pick any store.
  const wide = !!(admin || person?.sees_all_sales || person?.is_operations)
  // An area manager cannot read the stores table (addresses and bank details); stores_basic gives them the names.
  const stores = wide ? (await ok<Row[]>(db.from(!admin && person?.sees_all_sales && !person?.is_operations ? 'stores_basic' : 'stores').select('id,name').eq('active', true).order('name').limit(300)).catch(() => [] as Row[])).map((r) => ({ id: String(r.id), name: String(r.name ?? '') })) : []
  if (wide) for (const st of stores) if (!storeIds.includes(st.id)) storeIds.push(st.id)
  // A requested store must look like a uuid before it is used: for an admin it goes straight into query filters.
  const wanted = requestedStore && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedStore) ? requestedStore : null
  const storeId = wanted && (admin || storeIds.includes(wanted)) ? wanted : mine[0]?.store_id ? String(mine[0].store_id) : storeIds[0] ?? null
  return { userId, email, roles: [...roles], storeIds, storeId, admin, ...(wide ? { stores, ...(mine[0]?.store_id ? { ownStoreId: String(mine[0].store_id) } : {}) } : {}) }
}
