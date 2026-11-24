// The real read-only tools. Each runs against a database client made from the CALLER's JWT, so Row Level Security limits every query to
// the stores that person may see, the same as the app itself. store_id arrives from the signed session (checkToolArgs forces it).
// Each tool lists the only fields the cloud model may see (modelFields); the screen gets the full rows.
import type { Tool } from './orchestrator.ts'
import type { Session, ToolResult } from './types.ts'
import { MAX_LINES, planOrder } from './order/context.ts'
import type { Candidate, Rule } from './order/context.ts'
import { compareWeeks, itemMovers, salesTrend } from './analyst.ts'
import { QUOTE_TYPES, STATUSES, enrich, lineCodes, stockCheck, summariseDocs } from './quotes.ts'
import type { DocRow } from './quotes.ts'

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
const asNumber = (v: unknown) => (typeof v === 'number' ? v : undefined)

export function buildTools(db: Db, analytics?: AnalyticsFns): Record<string, Tool> {
  // ---------- Sales ----------
  const weekRows = async (store: unknown, limit: number): Promise<Row[]> =>
    ok<Row[]>(db.from('store_week').select('fy,week,ty_sales,ly_sales,ty_trans,basket,qty_sold,gp_ty').eq('store_id', store).order('fy', { ascending: false }).order('week', { ascending: false }).limit(limit))
  // As of the end of the week reported. (report_uploads is admin-only, but sales_weeks is readable by anyone who works in a store.)
  const salesAsOf = async (w: Row | undefined): Promise<string | null> => {
    if (!w) return null
    const r = await ok<Row[]>(db.from('sales_weeks').select('week_end').eq('fy', w.fy).eq('week', w.week).limit(1))
    return r[0]?.week_end ? new Date(`${r[0].week_end}T23:59:59Z`).toISOString() : null
  }

  const get_sales_report: Tool = {
    def: { name: 'get_sales_report', params: { week: { type: 'string' } }, rowCap: 2, costFields: ['gp_ty'], modelFields: ['fy', 'week', 'ty_sales', 'ly_sales', 'ty_trans', 'basket', 'qty_sold'] },
    spec: { name: 'get_sales_report', description: 'Weekly sales for the store: this year and last year sales, transactions, basket, units. week is "latest" (default) or "previous".', parameters: { type: 'object', properties: { week: { type: 'string', enum: ['latest', 'previous'] } } } },
    freshness: 'sales',
    run: async (a): Promise<ToolResult> => {
      const rows = await weekRows(a.store_id, 2)
      const pick = a.week === 'previous' ? rows.slice(1, 2) : rows.slice(0, 1)
      return { rows: pick, as_of: await salesAsOf(pick[0]), row_count: pick.length }
    },
    template: (r) => {
      const w = r.rows[0] as Row | undefined
      if (!w) return 'There are no sales figures loaded for your store yet.'
      return `Week ${w.week} (year ${w.fy}): sales were $${money(num(w.ty_sales))} against $${money(num(w.ly_sales))} the year before, from ${w.ty_trans} transactions and ${w.qty_sold} units. Data as of ${r.as_of}.`
    },
  }

  const avg_sales: Tool = {
    def: { name: 'avg_sales', params: { weeks: { type: 'number', max: 52 } }, rowCap: 52, modelFields: ['fy', 'week', 'ty_sales'], modelRows: 13 },
    spec: { name: 'avg_sales', description: 'Average weekly sales for the store over the last N loaded weeks (default 13).', parameters: { type: 'object', properties: { weeks: { type: 'number' } } } },
    freshness: 'sales',
    run: async (a): Promise<ToolResult> => {
      const n = Math.min(asNumber(a.weeks) ?? 13, 52)
      const rows = await weekRows(a.store_id, n)
      const avg = rows.length ? rows.reduce((t, r) => t + num(r.ty_sales), 0) / rows.length : 0
      return { rows, as_of: await salesAsOf(rows[0]), row_count: rows.length, summary: { weeks: rows.length, average_weekly_sales: Math.round(avg * 100) / 100 } }
    },
    template: (r) => (r.summary?.weeks ? `Average weekly sales over the last ${r.summary.weeks} loaded weeks were $${money(r.summary.average_weekly_sales)}. Data as of ${r.as_of}.` : 'There are no sales figures loaded for your store yet.'),
  }

  const get_item_sales: Tool = {
    def: { name: 'get_item_sales', params: { item_code: { type: 'string' } }, rowCap: 10, modelFields: ['item_code', 'description', 'qty', 'net_sales', 'store_rank', 'inventory'] },
    spec: { name: 'get_item_sales', description: 'Item sales for the latest loaded week: the store\'s top 10 items by sales, or one item by item_code.', parameters: { type: 'object', properties: { item_code: { type: 'string' } } } },
    freshness: 'sales',
    run: async (a): Promise<ToolResult> => {
      const w = (await weekRows(a.store_id, 1))[0]
      if (!w) return { rows: [], as_of: null, row_count: 0 }
      let rows = await ok<Row[]>(db.rpc('store_item_sales', { p_store: a.store_id, p_fy: w.fy, p_week: w.week }))
      if (typeof a.item_code === 'string') rows = rows.filter((r) => r.item_code === a.item_code)
      rows = rows.sort((x, y) => num(y.net_sales) - num(x.net_sales)).slice(0, 10)
      return { rows, as_of: await salesAsOf(w), row_count: rows.length, summary: { week: num(w.week) } }
    },
  }

  // ---------- Orders ----------
  const get_orders: Tool = {
    def: { name: 'get_orders', params: { status: { type: 'string' } }, rowCap: 20, costFields: ['cost'], modelFields: ['status', 'nav_ref', 'created_at', 'ordered_at', 'lines', 'units'], sumFields: ['units'] },
    spec: { name: 'get_orders', description: 'Stock orders for the store, newest first. status is open, copied, ordered or received (optional).', parameters: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'copied', 'ordered', 'received'] } } } },
    freshness: 'orders',
    run: async (a): Promise<ToolResult> => {
      let q = db.from('order_summaries').select('status,nav_ref,created_at,ordered_at,lines,units,cost').eq('store_id', a.store_id)
      if (typeof a.status === 'string') q = q.eq('status', a.status)
      const rows = await ok<Row[]>(q.order('created_at', { ascending: false }).limit(num(a.limit) || 20))
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
    template: (r) => (r.row_count ? `You have ${r.row_count} matching order${r.row_count === 1 ? '' : 's'}, ${r.summary?.total_units ?? 0} units in total. Data as of ${r.as_of}.` : 'No matching orders.'),
  }

  const get_stock: Tool = {
    def: { name: 'get_stock', params: { item_code: { type: 'string' } }, rowCap: 20, costFields: ['store_cost'], modelFields: ['item_code', 'actual_stock', 'qty_on_po', 'moq'], modelRows: 20 },
    spec: { name: 'get_stock', description: 'Current stock for the store: one item by item_code, or the 20 lowest-stock items. actual_stock is inventory less units sold but not yet posted.', parameters: { type: 'object', properties: { item_code: { type: 'string' } } } },
    freshness: 'stock',
    run: async (a): Promise<ToolResult> => {
      let q = db.from('store_stock').select('item_code,inventory,qty_sold_not_posted,qty_on_po,moq,store_cost').eq('store_id', a.store_id)
      if (typeof a.item_code === 'string') q = q.eq('item_code', a.item_code)
      const raw = await ok<Row[]>(q.limit(500))
      // actual stock = inventory minus the size of Qty. Sold not Posted (migration 044): worked out here by code, never by the model
      const rows = raw.map((r) => ({ item_code: r.item_code, actual_stock: num(r.inventory) - Math.abs(num(r.qty_sold_not_posted)), qty_on_po: r.qty_on_po, moq: r.moq, store_cost: r.store_cost }))
        .sort((x, y) => x.actual_stock - y.actual_stock).slice(0, a.item_code ? 1 : 20)
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      return { rows, as_of: (sync[0]?.finished_at as string) ?? null, row_count: rows.length }
    },
    template: (r) => {
      if (!r.rows.length) return 'I could not find that item in your store\'s stock.'
      if (r.row_count === 1) { const s = r.rows[0] as Row; return `${s.item_code}: ${s.actual_stock} in stock, ${s.qty_on_po} on order. Data as of ${r.as_of}.` }
      return ''
    },
  }

  // ---------- Analytics (admin) ----------
  const events = async (days: number): Promise<AppEventRow[]> =>
    ok<AppEventRow[]>(db.from('app_events').select('id,at,email,store_id,session_id,kind,detail,device,device_id').gte('at', new Date(Date.now() - days * 864e5).toISOString()).order('at', { ascending: false }).limit(5000))
  const flagged_logins: Tool = {
    def: { name: 'flagged_logins', params: { hours: { type: 'number', max: 168 } }, rowCap: 50, modelFields: ['severity', 'title', 'at'] },
    spec: { name: 'flagged_logins', description: 'Flagged sign-in findings (new device, overnight, bursts, far-away places) for the last N hours (default 24).', parameters: { type: 'object', properties: { hours: { type: 'number' } } } },
    freshness: 'orders',
    run: async (a): Promise<ToolResult> => {
      if (!analytics) throw new Error('analytics not available')
      const hours = Math.min(asNumber(a.hours) ?? 24, 168)
      const rows = analytics.findings(await events(Math.ceil(hours / 24) + 1), new Date(), hours).slice(0, 50)
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
  }
  const analytics_by_store: Tool = {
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
    def: { name: 'find_items', params: { query: { type: 'string', required: true } }, rowCap: 10, modelFields: ['code', 'description', 'price'], modelRows: 10 },
    spec: { name: 'find_items', description: 'Search the item catalogue by words from the name, an item code or a barcode. Returns up to 10 active items with code, description and RRP.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    freshness: 'default',
    run: async (a): Promise<ToolResult> => {
      // Only letters, digits, spaces and dashes reach the filter, so a question cannot inject filter syntax.
      const words = String(a.query ?? '').replace(/[^A-Za-z0-9 -]/g, ' ').split(/\s+/).filter((w) => w.length > 1).slice(0, 6)
      if (!words.length) return { rows: [], as_of: nowIso(), row_count: 0 }
      let q = db.from('items').select('code,description,price,barcode').eq('blocked', false)
      for (const w of words) q = q.or(`description.ilike.%${w}%,code.ilike.%${w}%,barcode.eq.${w}`)
      const rows = (await ok<Row[]>(q.limit(10))).map((r) => ({ code: r.code, description: r.description, price: r.price }))
      return { rows, as_of: nowIso(), row_count: rows.length }
    },
  }


  // ---------- Order supporter: a DRAFT for the person to confirm. Nothing is ordered here. ----------
  const draft_order: Tool = {
    def: { name: 'draft_order', params: { vendor_no: { type: 'string' } }, rowCap: MAX_LINES, costFields: ['unit_cost'], modelFields: ['item_code', 'qty'], modelRows: MAX_LINES },
    spec: { name: 'draft_order', description: 'Prepare a draft order for one vendor from sales, stock and this store\'s own ordering rules. It only prepares a draft that the person must confirm. Needs vendor_no.', parameters: { type: 'object', properties: { vendor_no: { type: 'string' } }, required: ['vendor_no'] } },
    freshness: 'stock',
    noCache: true, // saves a draft each time
    whenEmpty: 'There is nothing to draft. Either that vendor needs nothing right now, or I need its number: say "draft an order for vendor" and then the number.',
    templateOnly: true,
    run: async (a): Promise<ToolResult> => {
      const vendor = typeof a.vendor_no === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(a.vendor_no.trim()) ? a.vendor_no.trim() : ''
      const sync = await ok<Row[]>(db.from('sync_runs').select('finished_at').eq('store_id', a.store_id).eq('ok', true).order('finished_at', { ascending: false }).limit(1))
      const as_of = (sync[0]?.finished_at as string) ?? null
      if (!vendor) return { rows: [], as_of, row_count: 0 }
      const inputs = await ok<Row[]>(db.rpc('ai_order_inputs', { p_store: a.store_id, p_vendor: vendor }))
      if (!inputs.length) return { rows: [], as_of, row_count: 0 }
      const [ctx, themeRows, ruleRows] = await Promise.all([
        ok<Row[]>(db.from('ai_store_context').select('tags').eq('store_id', a.store_id).limit(1)),
        ok<Row[]>(db.from('ai_item_themes').select('match_kind,match_value,theme').limit(2000)),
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
      const { lines, skipped } = planOrder(cands, { weeks: num(inputs[0].cover_weeks) || 4, storeTags: tags, month: new Date().getMonth() + 1 }, rules)
      if (!lines.length) return { rows: [], as_of, row_count: 0 }
      const saved = await ok<Row[]>(db.from('ai_drafts').insert({ store_id: a.store_id, kind: 'order', payload: { vendor_no: vendor, lines, skipped, tags } }).select('id'))
      const units = lines.reduce((t, l) => t + l.qty, 0)
      return { rows: lines, as_of, row_count: lines.length, summary: { lines: lines.length, units, left_out: skipped }, draft: { id: String(saved[0].id), kind: 'order', store_id: String(a.store_id), vendor_no: vendor, skipped, tags } }
    },
    template: (r) => `I have prepared a draft order of ${r.summary?.lines ?? r.row_count} lines (${r.summary?.units ?? 0} units) for you to look over.${r.summary?.left_out ? ` ${r.summary.left_out} smaller lines were left out to keep it short.` : ''} Nothing is ordered until you tap Add to my order. Data as of ${r.as_of}.`,
  }

  // ---------- Sales analyst: comparisons, trends and movers, all worked out by code (analyst.ts) ----------
  const compare_weeks: Tool = {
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
    def: { name: 'sales_trend', params: { weeks: { type: 'number', max: 26 } }, rowCap: 26, modelFields: ['fy', 'week', 'ty_sales', 'ly_sales', 'vs_ly_pct', 'vs_ly_direction'], modelRows: 26 },
    spec: { name: 'sales_trend', description: 'Weekly sales for the last N loaded weeks (default 8, at most 26) with the total, average, best and worst week, how many weeks rose and fell, and the change over the period. Use for trend questions.', parameters: { type: 'object', properties: { weeks: { type: 'number' } } } },
    freshness: 'sales',
    whenEmpty: 'There are no sales figures loaded for your store yet.',
    run: async (a): Promise<ToolResult> => {
      const n = Math.max(2, Math.min(Math.floor(asNumber(a.weeks) ?? 8), 26))
      const rows = await weekRows(a.store_id, n)
      if (!rows.length) return { rows: [], as_of: null, row_count: 0 }
      const t = salesTrend(rows as never)
      return { rows: t.rows, as_of: await salesAsOf(rows[0]), row_count: t.rows.length, summary: t.summary }
    },
  }

  const item_movers: Tool = {
    def: { name: 'item_movers', params: {}, rowCap: 10, modelFields: ['item_code', 'description', 'direction', 'qty', 'prev_qty', 'qty_change', 'sales', 'prev_sales', 'sales_change'], modelRows: 10 },
    spec: { name: 'item_movers', description: 'The items whose sales rose or fell the most between the latest loaded week and the week before: units, sales and the change. Use to explain what drove a change in sales.', parameters: { type: 'object', properties: {} } },
    freshness: 'sales',
    whenEmpty: 'I do not have item sales for two weeks to compare yet.',
    run: async (a): Promise<ToolResult> => {
      const w = await weekRows(a.store_id, 2)
      if (w.length < 2) return { rows: [], as_of: null, row_count: 0 }
      const [now, prev] = await Promise.all([
        ok<Row[]>(db.rpc('store_item_sales', { p_store: a.store_id, p_fy: w[0].fy, p_week: w[0].week })),
        ok<Row[]>(db.rpc('store_item_sales', { p_store: a.store_id, p_fy: w[1].fy, p_week: w[1].week })),
      ])
      const slim = (rs: Row[]) => rs.map((r) => ({ item_code: String(r.item_code), description: String(r.description ?? ''), qty: num(r.qty), net_sales: num(r.net_sales) }))
      const m = itemMovers(slim(now), slim(prev))
      return { rows: m.rows, as_of: await salesAsOf(w[0]), row_count: m.rows.length, summary: { ...m.summary, week: num(w[0].week), prev_week: num(w[1].week) } }
    },
  }

  // ---------- Quote supporter: lookups only. What is saved, what is owed, what is in stock now. It promises nothing. ----------
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
  const DOC_COLS = 'id,doc_type,doc_number,status,total_cents,due_date,created_at,fulfilment,customer_name,valid_until:payload->>validUntil'
  const asDoc = (r: Row): DocRow => ({ id: String(r.id), doc_type: String(r.doc_type), doc_number: String(r.doc_number), status: String(r.status), total_cents: num(r.total_cents), due_date: (r.due_date as string) ?? null, created_at: String(r.created_at ?? ''), fulfilment: (r.fulfilment as string) ?? null, customer_name: String(r.customer_name ?? ''), payload: { validUntil: String(r.valid_until ?? ''), lines: Array.isArray(r.lines) ? (r.lines as never) : [] } })
  const payments = async (store: unknown, ids?: string[]): Promise<{ document_id: string; amount_cents: number; kind?: string; paid_on?: string }[]> => {
    let q = db.from('payments').select('document_id,amount_cents,kind,paid_on').eq('store_id', store)
    if (ids) q = q.in('document_id', ids)
    return (await ok<Row[]>(q.limit(5000))).map((p) => ({ document_id: String(p.document_id), amount_cents: num(p.amount_cents), kind: String(p.kind ?? ''), paid_on: String(p.paid_on ?? '') }))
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

  const find_quotes: Tool = {
    def: { name: 'find_quotes', params: { status: { type: 'string' }, doc_type: { type: 'string' }, only: { type: 'string' }, customer: { type: 'string' } }, rowCap: 20, modelFields: docFields, modelRows: 20 },
    spec: { name: 'find_quotes', description: 'Saved quotes, tax invoices and customer orders for the store, newest first. Optional: status (open, part_paid, paid, void), doc_type (Quote, Tax Invoice, Customer Order), only (overdue, expired or unpaid), customer (part of a name). Customer names are never shown to the model.', parameters: { type: 'object', properties: { status: { type: 'string', enum: [...STATUSES] }, doc_type: { type: 'string', enum: [...QUOTE_TYPES] }, only: { type: 'string', enum: ['overdue', 'expired', 'unpaid'] }, customer: { type: 'string' } } } },
    freshness: 'orders',
    whenEmpty: 'I could not find any saved documents that match, in your store.',
    run: async (a): Promise<ToolResult> => {
      let q = db.from('documents').select(DOC_COLS).eq('store_id', a.store_id).in('doc_type', typeof a.doc_type === 'string' && (QUOTE_TYPES as readonly string[]).includes(a.doc_type) ? [a.doc_type] : [...QUOTE_TYPES])
      if (typeof a.status === 'string' && (STATUSES as readonly string[]).includes(a.status)) q = q.eq('status', a.status)
      const who = typeof a.customer === 'string' ? a.customer.replace(/[^A-Za-z0-9' -]/g, ' ').trim().slice(0, 40) : ''
      if (who.length >= 2) q = q.ilike('customer_name', `%${who}%`)
      const docs = (await ok<Row[]>(q.order('created_at', { ascending: false }).limit(200))).map(asDoc)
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
      const list = rows.slice(0, 5).map((d) => `${d.doc_type} ${d.doc_number} (${STATUS_WORD[String(d.status)] ?? d.status}, $${money(num(d.total))}${num(d.balance) > 0 ? `, $${money(num(d.balance))} owing` : ''})`).join('; ')
      return `I found ${r.summary?.matching ?? rows.length} matching document${(r.summary?.matching ?? rows.length) === 1 ? '' : 's'}${rows.length < (r.summary?.matching ?? 0) ? `, showing the newest ${rows.length}` : ''}: ${list}. Data as of ${r.as_of}.`
    },
  }

  const get_quote: Tool = {
    def: { name: 'get_quote', params: { doc_number: { type: 'string', required: true } }, rowCap: 1, modelFields: [...docFields, 'line_count', 'items', 'payments'] },
    spec: { name: 'get_quote', description: 'One saved quote, tax invoice or customer order by its number (for example 1042): status, total, paid, balance owing, dates, the item codes and quantities, and the payments recorded. Needs doc_number.', parameters: { type: 'object', properties: { doc_number: { type: 'string' } }, required: ['doc_number'] } },
    freshness: 'orders',
    whenEmpty: 'I could not find that quote or invoice in your store. Check the number and try again.',
    run: async (a): Promise<ToolResult> => {
      const r = await findDoc(a.store_id, a.doc_number, ',lines:payload->lines')
      if (!r) return { rows: [], as_of: nowIso(), row_count: 0 }
      const doc = asDoc(r)
      const pays = await payments(a.store_id, [doc.id])
      const lines = lineCodes({ lines: doc.payload?.lines })
      const row = { ...enrich(doc, pays, today()), line_count: lines.length, items: lines.map((l) => ({ code: l.code, qty: l.qty })), payments: pays.map((p) => ({ kind: p.kind, amount: Math.round(p.amount_cents) / 100, paid_on: p.paid_on })) }
      return { rows: [row], as_of: nowIso(), row_count: 1 }
    },
    template: (r) => {
      const d = r.rows[0] as Row | undefined
      if (!d) return ''
      const bits = [`${d.doc_type} ${d.doc_number} is ${d.doc_type === 'Customer Order' && d.fulfilment ? FULFIL_WORD[String(d.fulfilment)] ?? d.status : STATUS_WORD[String(d.status)] ?? d.status}`,
        `The total is $${money(num(d.total))}, $${money(num(d.paid))} has been paid and $${money(num(d.balance))} is owing`,
        d.created_at ? `It was saved on ${d.created_at}` : '', d.valid_until ? `The saved valid-until date is ${d.valid_until}` : '', d.due_date ? `The due date is ${d.due_date}` : '',
        d.overdue ? 'It is overdue' : '', d.expired ? 'The quote has passed its valid-until date' : ''].filter(Boolean)
      return `${bits.join('. ')}. Data as of ${r.as_of}.`
    },
  }

  const quote_summary: Tool = {
    def: { name: 'quote_summary', params: {}, rowCap: 12, modelFields: ['doc_type', 'status', 'count', 'total'], modelRows: 12 },
    spec: { name: 'quote_summary', description: 'Counts and values of the store\'s quotes, invoices and customer orders: open quotes and their value, expired quotes, unpaid and overdue invoices and the balance owing, customer orders still to be ordered.', parameters: { type: 'object', properties: {} } },
    freshness: 'orders',
    whenEmpty: 'There are no saved quotes or invoices in your store yet.',
    run: async (a): Promise<ToolResult> => {
      const docs = (await ok<Row[]>(db.from('documents').select(DOC_COLS).eq('store_id', a.store_id).in('doc_type', [...QUOTE_TYPES]).limit(2000))).map(asDoc)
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
      const raw = await ok<Row[]>(db.from('store_stock').select('item_code,inventory,qty_sold_not_posted,qty_on_po').eq('store_id', a.store_id).in('item_code', lines.map((l) => l.code)).limit(100))
      const stock = raw.map((s) => ({ item_code: String(s.item_code), actual_stock: num(s.inventory) - Math.abs(num(s.qty_sold_not_posted)), qty_on_po: num(s.qty_on_po) }))
      const c = stockCheck(lines, stock)
      return { rows: c.rows, as_of, row_count: c.rows.length, summary: c.summary }
    },
    template: (r) => {
      const s = r.summary
      if (!s) return ''
      return `Of ${s.lines} item line${s.lines === 1 ? '' : 's'} on that document, the stock shown now covers ${s.lines - s.short_lines} and does not cover ${s.short_lines}${s.unknown_lines ? ` (${s.unknown_lines} not found in your store's stock list)` : ''}. Data as of ${r.as_of}.`
    },
  }

  return { get_sales_report, avg_sales, get_item_sales, compare_weeks, sales_trend, item_movers, get_orders, get_stock, find_items, draft_order, find_quotes, get_quote, quote_summary, check_quote_stock, flagged_logins, analytics_by_store }
}

/** Reads everything the edge function needs to know about the caller from the database, never from the request body. */
export async function sessionFor(db: Db, userId: string, email: string, requestedStore: string | null): Promise<Session | null> {
  const person = (await ok<Row[]>(db.from('app_users').select('active,is_admin,sees_all_sales,is_operations,must_change_password').eq('user_id', userId).limit(1)))[0]
  if (!person || !person.active || person.must_change_password) return null
  const mine = await ok<Row[]>(db.from('store_members').select('store_id,role').eq('user_id', userId))
  const roles = new Set<Session['roles'][number]>()
  for (const m of mine) roles.add(m.role === 'manager' ? 'manager' : 'store')
  if (person.sees_all_sales) roles.add('area')
  if (person.is_operations) roles.add('ops')
  if (person.is_admin) roles.add('admin')
  const storeIds = mine.map((m) => m.store_id as string)
  // A requested store must look like a uuid before it is used: for an admin it goes straight into query filters.
  const wanted = requestedStore && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedStore) ? requestedStore : null
  const storeId = wanted && (person.is_admin || storeIds.includes(wanted)) ? wanted : storeIds[0] ?? null
  return { userId, email, roles: [...roles], storeIds, storeId, admin: !!person.is_admin }
}
