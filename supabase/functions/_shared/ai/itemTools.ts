// Typed, read-only analytics over a FILTERED set of the store's items: the stock list, the weekly series and the reorder list (migration 126), plus the trading-calendar
// window every one of them (and sales_by_items) is answered over. Each tool applies the question's filters in the database, checks every returned row against them, reconciles
// its rows to its totals, and returns typed evidence of what was actually applied. The words of an answer are written by code from those figures; a model never sees a row.
import { MIN_WEEKS, RATE_WEEKS, DEFAULT_COVER, coverFor, itemOutlook } from './outlook.ts'
import { expectedWeeks, niceDate, resolveWeeks, weekEndDow } from './calendar.ts'
import type { CalWeek } from './calendar.ts'
import { MAX_AGE_MS } from './policy.ts'
import type { Tool } from './orchestrator.ts'
import type { Db } from './tools.ts'
import type { Evidence, ToolResult } from './types.ts'

type Row = Record<string, unknown>
export interface Helpers { ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T>; num(v: unknown): number; cents(n: number): number; stockAsOf(store: unknown): Promise<string | null> }
export type Window = Evidence['weeks']

/** The last N COMPLETED trading weeks of this store, by date. Item sales are checked per store and week, on their own, never inferred from store totals. */
export async function resolveWindow(db: Db, h: Helpers, store: string | null, asked: number): Promise<{ ev: Window; asOf: string; spans: { wk: number; from: string; to: string }[] }> {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
  // Which weekday ends a week, from the newest dated week in the calendar (HSW's run Tuesday to Monday).
  const newest = await h.ok<Row[]>(db.from('sales_weeks').select('week_end').lte('week_end', today).order('week_end', { ascending: false }).limit(1))
  const endDow = weekEndDow(newest as unknown as CalWeek[])
  const spans = expectedWeeks(today, asked, endDow)
  const cal = await h.ok<Row[]>(db.from('sales_weeks').select('fy,week,week_start,week_end').gte('week_end', spans[spans.length - 1].to).lte('week_end', spans[0].to))
  const known = resolveWeeks(today, asked, cal as unknown as CalWeek[], endDow)
  // No store: the whole business, where a week counts as loaded when any store the person may read has it.
  const present = await Promise.all(known.known.map((w) => { const q = db.from('sales_item_week').select('wk').eq('wk', w.wk); return h.ok<Row[]>((store ? q.eq('store_id', store) : q).limit(1)) }))
  const covered = known.known.filter((_, i) => present[i].length > 0)
  const missing = [...known.missing, ...known.known.filter((_, i) => !present[i].length)].sort((x, y) => (x.to < y.to ? 1 : -1))
  const ev: Window = { asked, covered: covered.length, keys: covered.map((w) => w.wk as number), from: covered.length ? covered[covered.length - 1].from : null, to: covered.length ? covered[0].to : null, missing: missing.map((w) => ({ wk: w.wk ?? 0, from: w.from, to: w.to })) }
  return { ev, asOf: covered.length ? new Date(`${covered[0].to}T23:59:59Z`).toISOString() : new Date().toISOString(), spans: covered.map((w) => ({ wk: w.wk as number, from: w.from, to: w.to })) }
}

/** What the person restricted, in the tool's own arguments. Everything is optional; a number is a number and a code is a string. */
export interface Filt {
  prefix: string | null; words: string | null; vendor: string | null; codes: string[] | null
  below: number | null; atMost: number | null; noOrder: boolean; onOrderOnly: boolean; inStock: boolean; sold: boolean; zero: boolean
  coverBelow: number | null; coverAbove: number | null
}
const CODE_LIST = /^[A-Za-z0-9._-]{1,40}(?:,[A-Za-z0-9._-]{1,40}){0,199}$/
export function readFilt(a: Record<string, unknown>): Filt {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    prefix: s(a.prefix)?.toUpperCase() ?? null, words: s(a.description), vendor: s(a.vendor_no), codes: typeof a.codes === 'string' && CODE_LIST.test(a.codes) ? a.codes.split(',').map((c) => c.toUpperCase()) : null,
    below: n(a.stock_below), atMost: n(a.stock_at_most), noOrder: !!a.exclude_on_order, onOrderOnly: !!a.on_order_only, inStock: !!a.in_stock_only, sold: !!a.sold_only, zero: !!a.no_sales,
    coverBelow: n(a.cover_below), coverAbove: n(a.cover_above),
  }
}
export const filtersEvidence = (f: Filt): Evidence['filters'] => [
  ...(f.prefix ? [{ field: 'item_code', op: 'starts_with', value: f.prefix }] : []), ...(f.words ? [{ field: 'description', op: 'contains', value: f.words }] : []),
  ...(f.vendor ? [{ field: 'vendor_no', op: 'eq', value: f.vendor }] : []), ...(f.codes ? [{ field: 'item_code', op: 'in', value: f.codes.join(',') }] : []),
  ...(f.below !== null ? [{ field: 'stock', op: 'lt', value: String(f.below) }] : []), ...(f.atMost !== null ? [{ field: 'stock', op: 'lte', value: String(f.atMost) }] : []),
  ...(f.noOrder ? [{ field: 'on_order', op: 'eq', value: '0' }] : []), ...(f.onOrderOnly ? [{ field: 'on_order', op: 'gt', value: '0' }] : []), ...(f.inStock ? [{ field: 'stock', op: 'gt', value: '0' }] : []),
  ...(f.sold ? [{ field: 'sales', op: 'some', value: '0' }] : []), ...(f.zero ? [{ field: 'sales', op: 'none', value: '0' }] : []),
  ...(f.coverBelow !== null ? [{ field: 'cover_weeks', op: 'lt', value: String(f.coverBelow) }] : []), ...(f.coverAbove !== null ? [{ field: 'cover_weeks', op: 'gt', value: String(f.coverAbove) }] : []),
]
/** The scope in words, from the evidence alone (so the sentence can only say what was applied). */
export function scopeWords(filters: Evidence['filters']): string {
  const f = (field: string, op?: string) => filters.find((x) => x.field === field && (!op || x.op === op))
  const who = [
    f('item_code', 'starts_with') ? `a code starting with ${f('item_code', 'starts_with')!.value}` : '', f('item_code', 'in') ? `one of ${f('item_code', 'in')!.value.split(',').length} chosen codes` : '',
    f('description') ? `“${f('description')!.value}” in the description` : '', f('vendor_no') ? `supplier ${f('vendor_no')!.value}` : '',
    f('stock', 'lt') ? `fewer than ${f('stock', 'lt')!.value} on hand` : '', f('stock', 'lte') ? `${f('stock', 'lte')!.value} or fewer on hand` : '', f('stock', 'gt') ? 'stock on hand' : '',
    f('on_order', 'eq') ? 'nothing on order' : '', f('on_order', 'gt') ? 'stock on order' : '',
    f('cover_weeks', 'lt') ? `under ${f('cover_weeks', 'lt')!.value} weeks of cover` : '', f('cover_weeks', 'gt') ? `more than ${f('cover_weeks', 'gt')!.value} weeks of cover` : '',
  ].filter(Boolean)
  return `items with ${who.join(' and ') || 'no filter'}`
}
/** A row that came back must satisfy every filter that was asked for. A row outside it means the lookup is not trusted at all. */
export function checkRow(f: Filt, r: Row, num: (v: unknown) => number): void {
  const code = String(r.item_code), desc = String(r.description ?? '')
  if (f.prefix && !code.toUpperCase().startsWith(f.prefix)) throw new Error(`filter check: ${code} does not start with ${f.prefix}`)
  if (f.words && !desc.toLowerCase().includes(f.words.toLowerCase())) throw new Error(`filter check: ${code} does not contain the words asked for`)
  if (f.codes && !f.codes.includes(code.toUpperCase())) throw new Error(`filter check: ${code} is not one of the codes chosen`)
  if (f.vendor && String(r.vendor_no ?? '') !== f.vendor) throw new Error(`filter check: ${code} is not from supplier ${f.vendor}`)
  if (f.below !== null && !(r.inventory !== null && num(r.inventory) < f.below)) throw new Error(`filter check: ${code} is not below ${f.below}`)
  if (f.atMost !== null && !(r.inventory !== null && num(r.inventory) <= f.atMost)) throw new Error(`filter check: ${code} is above ${f.atMost}`)
  if (f.noOrder && num(r.qty_on_po) !== 0) throw new Error(`filter check: ${code} is on order`)
  if (f.onOrderOnly && !(num(r.qty_on_po) > 0)) throw new Error(`filter check: ${code} is not on order`)
  if (f.inStock && !(num(r.inventory) > 0)) throw new Error(`filter check: ${code} has no stock`)
  if (f.coverBelow !== null && !(r.cover_weeks !== null && r.cover_weeks !== undefined && num(r.cover_weeks) < f.coverBelow)) throw new Error(`filter check: ${code} has too much cover`)
  if (f.coverAbove !== null && !((r.cover_weeks === null || r.cover_weeks === undefined) ? num(r.rate) === 0 && num(r.inventory) > 0 : num(r.cover_weeks) > f.coverAbove)) throw new Error(`filter check: ${code} has too little cover`)
}
export const missingFn = (e: unknown, name: string) => { throw /could not find the function|PGRST202|does not exist/i.test(String((e as Error)?.message)) ? Object.assign(new Error(`${name} is not installed`), { unavailable: 'missing' }) : e }

export const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const units = (n: number) => n.toLocaleString('en-AU', { maximumFractionDigits: 3 })
export const oneDp = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-AU', { maximumFractionDigits: 1 })
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const gapText = (w: Window) => (w.missing.length ? ` Not loaded: ${w.missing.map((m) => `${niceDate(m.from)} to ${niceDate(m.to)}`).join('; ')}, so ${w.missing.length === 1 ? 'that week is' : 'those weeks are'} left out and nothing there is counted as zero.` : '')
const emptyWindow = (): Window => ({ asked: 0, covered: 0, keys: [], from: null, to: null, missing: [] })
const stockStale = (synced: string | null) => !synced || Date.now() - Date.parse(synced) > MAX_AGE_MS.stock
const staleText = (synced: string | undefined) => `This store's stock was ${synced ? `last synced on ${niceDate(synced)}, too long ago` : 'not synced recently'} to answer from. Ask again after the next sync.`

export function buildItemTools(db: Db, h: Helpers): Record<string, Tool> {
  const { ok, num, cents } = h
  const base = (name: string, filters: Evidence['filters'], weeks: Window, totals: Evidence['totals'], matched: number, shown: number): Evidence => ({ tool: name, filters, weeks, matched, shown, totals })

  // ---------- stock_by_items ----------
  const stock_by_items: Tool = {
    def: {
      name: 'stock_by_items',
      params: { prefix: { type: 'string' }, description: { type: 'string' }, vendor_no: { type: 'string' }, weeks: { type: 'number', max: 26 }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number', max: 1 }, on_order_only: { type: 'number', max: 1 }, in_stock_only: { type: 'number', max: 1 }, sold_only: { type: 'number', max: 1 }, no_sales: { type: 'number', max: 1 }, cover_below: { type: 'number' }, cover_above: { type: 'number' }, codes: { type: 'string' }, sort: { type: 'string' } },
      rowCap: 200, modelFields: ['item_code', 'description', 'inventory', 'qty_on_po', 'qty', 'net_sales', 'cover_weeks'], modelRows: 20,
    },
    spec: {
      name: 'stock_by_items', description: 'The store\'s items (its current assortment, including items that never sold) that match a filter, with stock on hand, on order, weeks of cover and optionally sales: prefix = code starts with; description = words in it; vendor_no = supplier number; stock_below / stock_at_most = stock limit; exclude_on_order = 1 or on_order_only = 1; in_stock_only = 1; weeks = sales window (needed for sold_only / no_sales); sold_only = 1 items that sold; no_sales = 1 items that sold nothing; cover_below / cover_above = weeks of cover (stock plus on order divided by the weekly rate over the last 13 weeks); codes = comma-separated codes; sort = stock, cover, sales or code. Totals cover every match.',
      parameters: { type: 'object', properties: { prefix: { type: 'string' }, description: { type: 'string' }, vendor_no: { type: 'string' }, weeks: { type: 'number' }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number' }, on_order_only: { type: 'number' }, in_stock_only: { type: 'number' }, sold_only: { type: 'number' }, no_sales: { type: 'number' }, cover_below: { type: 'number' }, cover_above: { type: 'number' }, codes: { type: 'string' }, sort: { type: 'string' } } },
    },
    freshness: 'stock', templateOnly: true, filters: ['prefix', 'description'], noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id), f = readFilt(a)
      const wantsSales = f.sold || f.zero || typeof a.weeks === 'number'
      const asked = wantsSales ? Math.min(Math.max(Math.trunc(num(a.weeks) || 8), 1), 26) : 0
      const sort = ['stock', 'cover', 'sales', 'code'].includes(String(a.sort)) ? String(a.sort) : f.coverBelow !== null || f.coverAbove !== null ? 'cover' : 'stock'
      const filters = filtersEvidence(f)
      const [win, rate] = await Promise.all([asked ? resolveWindow(db, h, store, asked) : Promise.resolve({ ev: emptyWindow(), asOf: new Date().toISOString() }), resolveWindow(db, h, store, RATE_WEEKS)])
      const synced = await h.stockAsOf(store)
      const asOf = synced ?? win.asOf
      const none = (extra: Record<string, number>, ev?: Window): ToolResult => ({ rows: [], as_of: asOf, row_count: 0, summary: { matched: 0, shown: 0, ...extra }, evidence: base('stock_by_items', synced ? [...filters, { field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : filters, ev ?? win.ev, { net_sales: 0, units: 0, stock: 0 }, 0, 0) })
      if (stockStale(synced)) return none({ stock_stale: 1 })
      const needsCover = f.coverBelow !== null || f.coverAbove !== null
      // Cover is stock over a recent weekly rate: with fewer than 4 loaded weeks there is no honest rate, so no cover figure is given or filtered on.
      const rateOk = rate.ev.covered >= MIN_WEEKS
      if (needsCover && !rateOk) return none({ history_short: 1, rate_weeks: rate.ev.covered }, rate.ev)
      if (asked && !win.ev.covered) return none({ no_weeks: 1 })
      if (f.zero && win.ev.missing.length) return none({ incomplete: 1 }) // "nothing sold" is only said when every week was loaded
      const data = await ok<Row[]>(db.rpc('ai_item_assortment', { p_store: store, p_weeks: win.ev.keys, p_rate_weeks: rateOk ? rate.ev.keys : [], p_prefix: f.prefix, p_description: f.words, p_vendor: f.vendor, p_stock_below: f.below, p_stock_at_most: f.atMost, p_exclude_on_order: f.noOrder, p_on_order_only: f.onOrderOnly, p_in_stock_only: f.inStock, p_sold_only: f.sold, p_no_sales: f.zero, p_cover_below: f.coverBelow, p_cover_above: f.coverAbove, p_codes: f.codes, p_sort: sort, p_limit: 200 })).catch((e) => missingFn(e, 'ai_item_assortment'))
      const rows = data.map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), vendor_no: r.vendor_no ? String(r.vendor_no) : null, inventory: num(r.inventory), qty_on_po: num(r.qty_on_po), moq: num(r.moq) || 1, qty: num(r.qty), net_sales: cents(num(r.net_sales)), rate: rateOk ? Math.round(num(r.rate) * 1000) / 1000 : null, cover_weeks: rateOk && r.cover_weeks !== null ? Math.round(num(r.cover_weeks) * 10) / 10 : null }))
      for (const r of data) checkRow(f, { ...r, rate: rateOk ? r.rate : 0, cover_weeks: rateOk ? r.cover_weeks : null }, num)
      const matched = data.length ? num(data[0].matched) : 0
      const totals = { net_sales: data.length ? cents(num(data[0].total_sales)) : 0, units: data.length ? num(data[0].total_qty) : 0, stock: data.length ? num(data[0].total_stock) : 0 }
      if (matched === data.length && (Math.abs(rows.reduce((t, r) => t + r.inventory, 0) - totals.stock) > 0.0005 || Math.abs(cents(rows.reduce((t, r) => t + r.net_sales, 0)) - totals.net_sales) > 0.005)) throw new Error('reconciliation: the rows do not add up to the totals')
      return { rows, as_of: asOf, row_count: rows.length, summary: { matched, shown: rows.length, total_stock: totals.stock, total_sales: totals.net_sales, total_qty: totals.units, weeks_asked: asked, weeks_covered: win.ev.covered, rate_weeks: rate.ev.covered, cover_known: rateOk ? 1 : 0 }, evidence: base('stock_by_items', [...filters, ...(synced ? [{ field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : [])], asked ? win.ev : rate.ev, totals, matched, rows.length) }
    },
    template: (r) => {
      const ev = r.evidence, s = r.summary ?? {}
      if (!ev) return ''
      const scope = scopeWords(ev.filters)
      const at = ev.filters.find((x) => x.field === 'stock_synced')?.value
      if (s.stock_stale) return staleText(at)
      if (s.history_short) return `Only ${plural(num(s.rate_weeks), 'week')} of sales ${num(s.rate_weeks) === 1 ? 'is' : 'are'} loaded for this store, and weeks of cover needs at least ${MIN_WEEKS}, so I have not worked it out. Ask for the stock without cover, or ask again once more weeks are loaded.`
      if (s.no_weeks) return `I have no item sales loaded for the last ${ev.weeks.asked} completed weeks, so I cannot say which ${scopeWords(ev.filters)} sold.${gapText(ev.weeks)}`
      if (s.incomplete) return `Not every week is loaded, so I cannot say which ${scope} sold nothing.${gapText(ev.weeks)}`
      const sales = ev.weeks.asked > 0
      const win = sales ? ` Sales are for ${niceDate(ev.weeks.from)} to ${niceDate(ev.weeks.to)}, ${ev.weeks.covered} of ${ev.weeks.asked} completed weeks.` : ''
      if (!ev.matched) return `I found no ${scope} in this store's current range. Check the spelling, or tell me if you meant something else.${win}${sales ? gapText(ev.weeks) : ''}`
      const lines = (r.rows as Row[]).slice(0, 10).map((x) => {
        const bits = [`${units(num(x.inventory))} on hand`, ...(num(x.qty_on_po) > 0 ? [`${units(num(x.qty_on_po))} on order`] : []), ...(x.cover_weeks !== null && x.cover_weeks !== undefined ? [`about ${oneDp(num(x.cover_weeks))} weeks of cover`] : num(x.rate) === 0 && s.cover_known ? ['not selling, so no cover figure'] : []), ...(sales ? [`${units(num(x.qty))} sold, ${money(num(x.net_sales))}`] : [])]
        return `- ${x.item_code} ${x.description}: ${bits.join(', ')}`
      })
      const cover = s.cover_known && ev.filters.some((x) => x.field === 'cover_weeks') ? ` Cover is the stock plus what is on order, divided by the average weekly units over the last ${s.rate_weeks} loaded weeks.` : ''
      return [`${plural(ev.matched, 'item')} with ${scope.replace(/^items with /, '')}:`, ...lines, ev.matched > lines.length ? `Showing ${lines.length} of ${ev.matched}; the totals below cover every match.` : '', `${units(num(ev.totals.stock))} units on hand across ${plural(ev.matched, 'item')}.${sales ? ` Sales ${money(ev.totals.net_sales)} and ${units(ev.totals.units)} units.` : ''}${cover}${win}${sales ? gapText(ev.weeks) : ''}`, `Stock as at ${niceDate(at ?? (r.as_of ? r.as_of.slice(0, 10) : null))}.`].filter(Boolean).join('\n')
    },
  }

  // ---------- sales_series ----------
  const GROUPS = ['category', 'division', 'vendor']
  const sales_series: Tool = {
    def: {
      name: 'sales_series', params: { prefix: { type: 'string' }, description: { type: 'string' }, weeks: { type: 'number', max: 26 }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number', max: 1 }, group_by: { type: 'string' } },
      rowCap: 400, modelFields: ['week', 'group', 'net_sales', 'units'], modelRows: 30,
    },
    spec: {
      name: 'sales_series', description: 'Sales week by week (net sales and units) for the store, or for the items that match a filter, over the last N completed weeks (default 8): prefix, description, stock_below, stock_at_most, exclude_on_order as for sales_by_items; group_by = category, division or vendor for a series per group. A week with no sales shows as zero; a week that was never uploaded is named, not shown as zero. Use for "weekly trend", "by week", "chart of weekly sales".',
      parameters: { type: 'object', properties: { prefix: { type: 'string' }, description: { type: 'string' }, weeks: { type: 'number' }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number' }, group_by: { type: 'string' } } },
    },
    freshness: 'sales', templateOnly: true, filters: ['prefix', 'description'], noCache: true,
    // The whole business (admins and people who see all sales) adds up every store they may read; a stock limit is one store's, so it asks which store.
    whole: 'sales', needsStore: (a) => a.stock_below !== undefined || a.stock_at_most !== undefined || !!a.exclude_on_order,
    run: async (a): Promise<ToolResult> => {
      const store = a.store_id ? String(a.store_id) : null, f = readFilt(a)
      const asked = Math.min(Math.max(Math.trunc(num(a.weeks) || 8), 1), 26)
      const group = GROUPS.includes(String(a.group_by)) ? String(a.group_by) : 'none'
      const filters = [...filtersEvidence({ ...f, codes: null, vendor: null }), ...(group !== 'none' ? [{ field: 'group_by', op: 'eq', value: group }] : [])]
      const win = await resolveWindow(db, h, store, asked)
      const needsStock = f.below !== null || f.atMost !== null || f.noOrder
      const synced = needsStock && store ? await h.stockAsOf(store) : null
      const empty = (extra: Record<string, number>): ToolResult => ({ rows: [], as_of: win.asOf, row_count: 0, summary: { matched: 0, shown: 0, weeks_asked: asked, weeks_covered: win.ev.covered, weeks_missing: win.ev.missing.length, ...extra }, evidence: base('sales_series', synced ? [...filters, { field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : filters, win.ev, { net_sales: 0, units: 0 }, 0, 0) })
      if (needsStock && stockStale(synced)) return empty({ stock_stale: 1 })
      if (!win.ev.covered) return empty({})
      const [data, check] = await Promise.all([
        ok<Row[]>(db.rpc('ai_sales_series', { p_weeks: win.ev.keys, p_store: store, p_prefix: f.prefix, p_description: f.words, p_stock_below: f.below, p_stock_at_most: f.atMost, p_exclude_on_order: f.noOrder, p_group: group, p_codes: null })).catch((e) => missingFn(e, 'ai_sales_series')),
        // The same filters through the other query: the series must add up to its totals (a second, independent path through the database).
        ok<Row[]>(db.rpc('ai_item_sales_filtered', { p_weeks: win.ev.keys, p_store: store, p_prefix: f.prefix, p_description: f.words, p_stock_below: f.below, p_stock_at_most: f.atMost, p_exclude_on_order: f.noOrder, p_no_sales: false, p_limit: 1 })).catch((e) => missingFn(e, 'ai_item_sales_filtered')),
      ])
      // Compared before rounding (live sales carry fractions of a cent, so a total on a half cent could round either way on each side).
      const totalSales = check.length ? num(check[0].total_sales) : 0, totalQty = check.length ? num(check[0].total_qty) : 0
      const sumSales = data.reduce((t, r) => t + num(r.net_sales), 0), sumQty = data.reduce((t, r) => t + num(r.qty), 0)
      if (Math.abs(sumSales - totalSales) > 0.005 || Math.abs(sumQty - totalQty) > 0.0005) throw new Error('reconciliation: the weekly series does not add up to the total')
      // Groups: keep the largest seven and put the rest together, so a chart stays readable and the total is unchanged.
      let names = [...new Set(data.map((r) => String(r.grp ?? '')))]
      if (group !== 'none' && names.length > 8) {
        const tot = new Map(names.map((n) => [n, data.filter((r) => String(r.grp) === n).reduce((t, r) => t + num(r.net_sales), 0)]))
        const keep = new Set([...names].sort((x, y) => tot.get(y)! - tot.get(x)!).slice(0, 7))
        for (const r of data) if (!keep.has(String(r.grp))) r.grp = 'Other'
        names = [...keep, 'Other']
      }
      if (group === 'none') names = ['']
      const cell = new Map<string, { s: number; q: number; i: number }>()
      for (const r of data) { const k = `${r.wk}|${r.grp}`; const c = cell.get(k) ?? { s: 0, q: 0, i: 0 }; c.s += num(r.net_sales); c.q += num(r.qty); c.i = Math.max(c.i, num(r.items)); cell.set(k, c) }
      const spanOf = new Map<number, { from: string; to: string }>()
      const cal = await ok<Row[]>(db.from('sales_weeks').select('fy,week,week_start,week_end').in('fy', [...new Set(win.ev.keys.map((k) => Math.floor(k / 100)))]))
      for (const w of cal) spanOf.set(num(w.fy) * 100 + num(w.week), { from: String(w.week_start), to: String(w.week_end) })
      // One row per loaded week and group, oldest first; a loaded week with no sales is a real zero.
      const rows = [...win.ev.keys].sort((x, y) => x - y).flatMap((k) => names.map((g) => { const c = cell.get(`${k}|${g}`); const sp = spanOf.get(k); return { week_key: k, week_from: sp?.from ?? null, week_to: sp?.to ?? null, group: g, net_sales: cents(c?.s ?? 0), units: c?.q ?? 0, items: c?.i ?? 0 } }))
      return { rows, as_of: win.asOf, row_count: rows.length, summary: { total_sales: cents(totalSales), total_qty: totalQty, matched: check.length ? num(check[0].matched) : 0, shown: rows.length, weeks_asked: asked, weeks_covered: win.ev.covered, weeks_missing: win.ev.missing.length }, evidence: base('sales_series', synced ? [...filters, { field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : filters, win.ev, { net_sales: totalSales, units: totalQty }, check.length ? num(check[0].matched) : 0, rows.length) }
    },
    template: (r) => {
      const ev = r.evidence, s = r.summary ?? {}
      if (!ev) return ''
      const group = ev.filters.find((x) => x.field === 'group_by')?.value
      const scope = ev.filters.filter((x) => x.field !== 'group_by' && x.field !== 'stock_synced').length ? scopeWords(ev.filters.filter((x) => x.field !== 'group_by')) : 'the whole store (item sales)'
      const w = ev.weeks
      if (s.stock_stale) return staleText(ev.filters.find((x) => x.field === 'stock_synced')?.value)
      if (!w.covered) return `I have no item sales loaded for the last ${w.asked} completed weeks, so I cannot show a weekly trend for ${scope}.${gapText(w)}`
      const when = `${niceDate(w.from)} to ${niceDate(w.to)}, ${w.covered} of ${w.asked} completed weeks`
      if (!ev.matched && !ev.totals.net_sales) return `I found no sales for ${scope} in ${when}. Check the spelling, or tell me if you meant something else.${gapText(w)}`
      const weeks = new Map<number, number>(); for (const x of r.rows as Row[]) weeks.set(num(x.week_key), cents((weeks.get(num(x.week_key)) ?? 0) + num(x.net_sales)))
      const lines = [...weeks.entries()].map(([k, v]) => { const x = (r.rows as Row[]).find((y) => num(y.week_key) === k)!; return `- Week ending ${niceDate(String(x.week_to))}: ${money(v)}` })
      return [`Weekly sales of ${scope}${group ? `, by ${group}` : ''}, ${when}: ${money(ev.totals.net_sales)} net sales and ${units(ev.totals.units)} units in all.`, ...lines, gapText(w), `Data as of ${niceDate(r.as_of ? r.as_of.slice(0, 10) : null)}.`].filter(Boolean).join('\n')
    },
  }

  // ---------- reorder_for_items ----------
  const MAX_ASSESSED = 60
  const reorder_for_items: Tool = {
    def: {
      name: 'reorder_for_items', params: { prefix: { type: 'string' }, description: { type: 'string' }, vendor_no: { type: 'string' }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number', max: 1 }, sold_only: { type: 'number', max: 1 }, weeks: { type: 'number', max: 26 }, codes: { type: 'string' } },
      rowCap: MAX_ASSESSED, modelFields: ['item_code', 'description', 'suggested_order', 'moq', 'in_stock', 'on_order', 'rate_per_week', 'verdict'], modelRows: 30,
    },
    spec: {
      name: 'reorder_for_items', description: 'What to reorder, for ONLY the items that match a filter (prefix, description, vendor_no, stock_below, stock_at_most, exclude_on_order, sold_only with weeks, or a comma-separated list of codes): for each, the recent weekly rate, stock and on-order, the store\'s cover target and the suggested quantity in whole boxes. Worked out by the same arithmetic as the Order screen. A flat estimate from recent weeks, with no seasonal lift.',
      parameters: { type: 'object', properties: { prefix: { type: 'string' }, description: { type: 'string' }, vendor_no: { type: 'string' }, stock_below: { type: 'number' }, stock_at_most: { type: 'number' }, exclude_on_order: { type: 'number' }, sold_only: { type: 'number' }, weeks: { type: 'number' }, codes: { type: 'string' } } },
    },
    freshness: 'stock', templateOnly: true, filters: ['prefix', 'description'], noCache: true,
    run: async (a): Promise<ToolResult> => {
      const store = String(a.store_id), f = readFilt(a)
      const asked = f.sold ? Math.min(Math.max(Math.trunc(num(a.weeks) || 8), 1), 26) : 0
      const filters = filtersEvidence(f)
      const [win, rate] = await Promise.all([asked ? resolveWindow(db, h, store, asked) : Promise.resolve({ ev: emptyWindow(), asOf: new Date().toISOString() }), resolveWindow(db, h, store, RATE_WEEKS)])
      const synced = await h.stockAsOf(store)
      const mk = (rows: Row[], extra: Record<string, number>, matched = 0): ToolResult => ({ rows, as_of: synced ?? rate.asOf, row_count: rows.length, summary: { matched, shown: rows.length, ...extra }, evidence: base('reorder_for_items', synced ? [...filters, { field: 'stock_synced', op: 'at', value: synced.slice(0, 10) }] : filters, asked ? win.ev : rate.ev, { net_sales: 0, units: 0 }, matched, rows.length) })
      if (stockStale(synced)) return mk([], { stock_stale: 1 })
      if (rate.ev.covered < MIN_WEEKS) return mk([], { history_short: 1, rate_weeks: rate.ev.covered })
      if (asked && !win.ev.covered) return mk([], { no_weeks: 1 })
      const set = await ok<Row[]>(db.rpc('ai_item_assortment', { p_store: store, p_weeks: win.ev.keys, p_rate_weeks: rate.ev.keys, p_prefix: f.prefix, p_description: f.words, p_vendor: f.vendor, p_stock_below: f.below, p_stock_at_most: f.atMost, p_exclude_on_order: f.noOrder, p_on_order_only: false, p_in_stock_only: false, p_sold_only: f.sold, p_no_sales: false, p_cover_below: null, p_cover_above: null, p_codes: f.codes, p_sort: 'sales', p_limit: MAX_ASSESSED })).catch((e) => missingFn(e, 'ai_item_assortment'))
      for (const r of set) checkRow(f, { ...r, rate: r.rate, cover_weeks: r.cover_weeks }, num)
      if (!set.length) return mk([], {}, 0)
      const matched = num(set[0].matched)
      const codes = set.map((r) => String(r.item_code))
      const [hist, items, prefs, vendors] = await Promise.all([
        ok<Row[]>(db.rpc('ai_item_weekly', { p_store: store, p_codes: codes, p_weeks: rate.ev.keys })).catch((e) => missingFn(e, 'ai_item_weekly')),
        ok<Row[]>(db.from('items').select('code,exclude_from_replen,blocked').in('code', codes)),
        ok<Row[]>(db.from('store_prefs').select('cover_weeks').eq('store_id', store).limit(1)),
        ok<Row[]>(db.from('vendor_cover').select('vendor_no,cover_weeks').in('vendor_no', [...new Set(set.map((r) => String(r.vendor_no ?? '')).filter(Boolean))])).catch(() => [] as Row[]),
      ])
      const blocked = await ok<Row[]>(db.from('store_stock').select('item_code,po_blocked,transfer_in').eq('store_id', store).in('item_code', codes))
      const keys = [...rate.ev.keys].sort((x, y) => x - y)
      const qty = new Map<string, number>(); for (const r of hist) qty.set(`${r.item_code}|${r.wk}`, num(r.qty))
      const storeCover = num(prefs[0]?.cover_weeks), vendorCover = new Map(vendors.map((v) => [String(v.vendor_no), num(v.cover_weeks)]))
      const stockRow = new Map(blocked.map((b) => [String(b.item_code), b]))
      const itemRow = new Map(items.map((i) => [String(i.code), i]))
      const rows = set.map((r) => {
        const code = String(r.item_code)
        const cant = itemRow.get(code)?.exclude_from_replen ? 'left out of replenishment' : stockRow.get(code)?.po_blocked ? 'purchase orders are blocked' : itemRow.get(code)?.blocked ? 'blocked' : ''
        const o = itemOutlook({ code, description: String(r.description ?? ''), history: keys.map((k) => qty.get(`${code}|${k}`) ?? 0), inventory: num(r.inventory), on_order: num(r.qty_on_po), transfer_in: num(stockRow.get(code)?.transfer_in), moq: num(r.moq) || 1, cover_target: coverFor(vendorCover.get(String(r.vendor_no ?? '')) || storeCover || DEFAULT_COVER, keys.length) })
        const verdict = cant ? `cannot be ordered: ${cant}` : !o ? 'not enough weeks of sales yet' : num(o.row.suggested_order) > 0 ? 'order' : 'already covered'
        return { item_code: code, description: String(r.description ?? ''), vendor_no: r.vendor_no ? String(r.vendor_no) : null, in_stock: num(r.inventory), on_order: num(r.qty_on_po), rate_per_week: o ? num(o.row.rate_per_week) : null, cover_target_weeks: o ? num(o.row.cover_target_weeks) : null, stock_lasts_weeks: o ? (o.row.stock_lasts_weeks as number | null) : null, suggested_order: cant || !o ? 0 : num(o.row.suggested_order), moq: num(r.moq) || 1, verdict }
      })
      const toOrder = rows.filter((r) => r.verdict === 'order')
      return { ...mk(rows, { assessed: rows.length, to_order: toOrder.length, units_to_order: toOrder.reduce((t, r) => t + r.suggested_order, 0), covered: rows.filter((r) => r.verdict === 'already covered').length, cannot: rows.filter((r) => r.verdict.startsWith('cannot')).length, short_history: rows.filter((r) => r.verdict.startsWith('not enough')).length, rate_weeks: rate.ev.covered, left_out: Math.max(0, matched - rows.length) }, matched) }
    },
    template: (r) => {
      const ev = r.evidence, s = r.summary ?? {}
      if (!ev) return ''
      const scope = scopeWords(ev.filters)
      const at = ev.filters.find((x) => x.field === 'stock_synced')?.value
      if (s.stock_stale) return staleText(at)
      if (s.history_short) return `Only ${plural(num(s.rate_weeks), 'week')} of sales ${num(s.rate_weeks) === 1 ? 'is' : 'are'} loaded for this store, and a reorder needs at least ${MIN_WEEKS}, so I have not worked it out.`
      if (s.no_weeks) return `I have no item sales loaded for the last ${ev.weeks.asked} completed weeks, so I cannot say which ${scope} sold.${gapText(ev.weeks)}`
      if (!ev.matched) return `I found no ${scope} to assess for reordering. Check the spelling, or tell me if you meant something else.`
      const orderLines = (r.rows as Row[]).filter((x) => x.verdict === 'order').slice(0, 10).map((x) => `- ${x.item_code} ${x.description}: order ${units(num(x.suggested_order))}${num(x.moq) > 1 ? ` (boxes of ${units(num(x.moq))})` : ''}; ${units(num(x.in_stock))} on hand, ${units(num(x.on_order))} on order, selling about ${oneDp(num(x.rate_per_week))} a week`)
      const head = num(s.to_order) ? `Of ${plural(num(s.assessed), 'item')} with ${scope.replace(/^items with /, '')}, ${num(s.to_order)} ${num(s.to_order) === 1 ? 'needs' : 'need'} ordering, ${units(num(s.units_to_order))} units in all:` : `Of ${plural(num(s.assessed), 'item')} with ${scope.replace(/^items with /, '')}, none needs ordering.`
      const rest = [num(s.covered) ? `${plural(num(s.covered), 'item')} already covered` : '', num(s.short_history) ? `${plural(num(s.short_history), 'item')} without enough weeks of sales to say` : '', num(s.cannot) ? `${plural(num(s.cannot), 'item')} that cannot be ordered here` : ''].filter(Boolean)
      return [head, ...orderLines, rest.length ? `${rest.join('; ')}.` : '', num(s.left_out) ? `${plural(num(s.left_out), 'more item')} matched but were not assessed (the first ${MAX_ASSESSED} are).` : '', `This is a flat estimate: the average of the last ${s.rate_weeks} loaded weeks carried forward to the store's cover target, with no seasonal lift. It is advice only; nothing has been ordered.`, `Stock as at ${niceDate(at ?? (r.as_of ? r.as_of.slice(0, 10) : null))}.`].filter(Boolean).join('\n')
    },
  }
  return { stock_by_items, sales_series, reorder_for_items }
}
