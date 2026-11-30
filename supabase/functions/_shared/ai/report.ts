// The sales report. The words say what to group by and what to filter on; every figure and every remark is worked out here, never by a model.
import { RANKS, distance } from './scope.ts'
import type { SalesReport } from './types.ts'

export type By = 'store' | 'vendor' | 'category' | 'division' | 'status' | 'item'
export interface Dimensions { category: string[]; division: string[]; status: string[] }
export interface Ask { by: By; lowest: boolean; vendor?: string; category?: string; division?: string; status?: string }
type Row = Record<string, unknown>

const BY: Record<string, By> = { store: 'store', shop: 'store', vendor: 'vendor', supplier: 'vendor', category: 'category', categorie: 'category', division: 'division', status: 'status', statuse: 'status', item: 'item', product: 'item' }
const GROUP = 'stores?|shops?|vendors?|suppliers?|categor(?:y|ies)|divisions?|status(?:es)?|items?|products?'
/** Words that ask for sales grouped or filtered. A category or division named on its own also counts (checked against the real names). */
export const REPORT_WORDS = /\b(report|break ?down|split|by (vendor|supplier|category|division|status|item|product)s?|vendors?|suppliers?|categor(y|ies)|divisions?|status(es)?)\b/i
const FILLER = new Set(['a', 'all', 'an', 'and', 'best', 'breakdown', 'by', 'code', 'down', 'each', 'every', 'for', 'in', 'is', 'last', 'least', 'lowest', 'me', 'most', 'my', 'no', 'number', 'of', 'our', 'per', 'report', 'sales', 'sold', 'the', 'this', 'top', 'week', 'weeks', 'which', 'what', 'wise', 'with', 'worst', 'vendor', 'vendors', 'supplier', 'category', 'categories', 'division', 'status', 'item', 'items', 'product', 'products'])

const plain = (t: string) => ` ${t.normalize('NFKC').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim()} `
const singular = (w: string) => (w.toLowerCase() === 'categories' ? 'category' : w.toLowerCase() === 'statuses' ? 'status' : w.toLowerCase().replace(/s$/, '').replace(/^statu$/, 'status'))

/** null: not a report question. unknown: a filter was named that does not exist, said back instead of being ignored. */
export function parseReport(words: string, dims: Dimensions): Ask | { unknown: string } | null {
  const q = plain(words)
  const found: Partial<Ask> = {}
  for (const kind of ['category', 'division'] as const) {
    const hit = dims[kind].filter((v) => v.length >= 3 && q.includes(plain(v))).sort((a, b) => b.length - a.length)[0]
    if (hit && !(kind === 'division' && found.category && plain(found.category) === plain(hit))) found[kind] = hit
  }
  // A slip in a category or division name that can only mean one of them is taken as that one (the report's title says which).
  if (!found.category && !found.division && REPORT_WORDS.test(words)) {
    const said = q.trim().split(' ').filter((w) => !FILLER.has(w))
    const near = (['category', 'division'] as const).flatMap((kind) => dims[kind].filter((v) => { const name = plain(v).trim(); const slip = name.length >= 9 ? 2 : name.length >= 6 ? 1 : 0; return slip > 0 && said.some((w) => distance(w, name) <= slip) }).map((v) => ({ kind, v })))
    if (near.length === 1) found[near[0].kind] = near[0].v
  }
  const status = dims.status.find((v) => new RegExp(`\\bstatus (code )?${v.toLowerCase()}\\b|\\b${v.toLowerCase()} (status|items?|stock|products?)\\b`).test(q))
  if (status) found.status = status
  const vendor = words.match(/\b(?:vendor|supplier)\s*(?:no\.?|number|#|code)?\s*:?\s*([A-Za-z-]{0,6}\d[A-Za-z0-9-]{0,14})\b/i)
  if (vendor) found.vendor = vendor[1].toUpperCase()
  const stores = RANKS.test(words)
  if (!stores && !REPORT_WORDS.test(words) && !found.category && !found.division && !found.status) return null

  for (const kind of ['category', 'division', 'status'] as const) {
    if (found[kind]) continue
    const named = [q.match(new RegExp(` ${kind} (?:code )?([a-z0-9&]{2,}) `)), kind === 'status' ? null : q.match(new RegExp(` ([a-z0-9&]{3,}) ${kind} `))]
    const wrong = named.map((m) => m?.[1]).find((w) => !!w && !FILLER.has(w) && !/^\d+$/.test(w))
    if (wrong) return { unknown: `I have no ${kind} called “${wrong}”. ${dims[kind].length ? `The ones I have include ${dims[kind].slice(0, 8).join(', ')}.` : `No ${kind} is recorded on the items.`}` }
  }
  const asked = words.match(new RegExp(`\\bby (${GROUP})\\b`, 'i'))?.[1] ?? words.match(/\b(vendors|suppliers|categories|divisions|statuses)\b/i)?.[1]
  const filtered = !!(found.vendor || found.category || found.division || found.status)
  return { by: stores ? 'store' : asked ? BY[singular(asked)] : filtered ? 'item' : 'category', lowest: /\b(least|lowest|worst|slowest|poorest|bottom)\b/i.test(words), ...found }
}

const cents = (n: number) => Math.round(n * 100) / 100
const pct = (now: number, before: number): number | null => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null)
const NAMES: Record<By, string> = { store: 'store', vendor: 'vendor', category: 'category', division: 'division', status: 'status', item: 'item' }
const named = (by: By, key: string, label: string) => (key === '(none)' ? `No ${NAMES[by]} recorded` : by === 'store' ? label || 'A store' : by === 'item' ? `${label || key} (${key})` : by === 'vendor' ? `Vendor ${key}` : by === 'status' ? `Status ${key}` : key)

/** The filters said back in the words that would ask for them again. */
export const filterWords = (a: Ask): string[] => [a.vendor ? `vendor ${a.vendor}` : '', a.category ? `category ${a.category}` : '', a.division ? `division ${a.division}` : '', a.status ? `status ${a.status}` : ''].filter(Boolean)

/**
 * `data` is the database's one row per group. `comparable` says the weeks before are all loaded; without that no change is shown.
 * `period` is how the weeks are named in the answer, `again` how a follow-up asks for them.
 */
export function buildReport(ask: Ask, data: Row[], comparable: boolean, period: string, again: string, manyStores = false): { rows: Row[]; summary: Record<string, number>; report: SalesReport } {
  const n = (v: unknown) => Number(v) || 0
  const total = (k: string) => cents(data.reduce((t, r) => t + n(r[k]), 0))
  const sales = total('net_sales'), before = total('prev_sales')
  const all = data.map((r) => {
    const now = cents(n(r.net_sales)), prev = cents(n(r.prev_sales)), change = cents(now - prev)
    return { key: String(r.key), label: named(ask.by, String(r.key), String(r.label ?? '')), qty: n(r.qty), net_sales: now, items: n(r.items), share_pct: sales > 0 ? Math.round((now / sales) * 1000) / 10 : 0, ...(comparable ? { prev_sales: prev, change, change_pct: pct(now, prev) } : {}) }
  })
  const sold = all.filter((r) => r.qty !== 0 || r.net_sales !== 0)
  sold.sort((x, y) => (x.net_sales - y.net_sales) * (ask.lowest ? 1 : -1))
  const moved = comparable ? [...all].sort((x, y) => n(y.change) - n(x.change)) : []
  const mover = (r: Row | undefined, up: boolean) => (r && (up ? n(r.change) > 0 : n(r.change) < 0) ? { label: String(r.label), change: Math.abs(n(r.change)) } : undefined)
  const rise = mover(moved[0], true), fall = mover(moved[moved.length - 1], false)
  const filters = filterWords(ask)
  const others = (['category', 'vendor', 'division', 'item', 'store'] as const).filter((b) => b !== ask.by && !(b !== 'item' && b !== 'store' && ask[b]) && (b !== 'store' || manyStores))
  // What a person reading the figures would point out, worked out from them.
  const insights: string[] = []
  const ranked = [...all].sort((x, y) => y.net_sales - x.net_sales)
  if (ranked.length > 5 && sales > 0) insights.push(`The top 5 ${PLURAL[ask.by]} make up ${Math.round((ranked.slice(0, 5).reduce((t, r) => t + r.net_sales, 0) / sales) * 1000) / 10}% of sales.`)
  if (comparable) {
    const down = moved.filter((r) => n(r.change) < 0).reverse().filter((r) => n(r.net_sales) !== 0 || n(r.qty) !== 0).slice(0, 3)
    if (down.length > 1) insights.push(`Falling the most: ${down.map((r) => `${r.label} (down ${money(Math.abs(n(r.change)))})`).join('; ')}.`)
    const stopped = all.filter((r) => n(r.prev_sales) > 0 && r.net_sales === 0 && r.qty === 0).sort((x, y) => n(y.prev_sales) - n(x.prev_sales))
    if (stopped.length) insights.push(`Nothing sold this period from ${count(stopped.length)} that sold before (${money(cents(stopped.reduce((t, r) => t + n(r.prev_sales), 0)))}), led by ${stopped[0].label}.`)
    const fresh = all.filter((r) => n(r.prev_sales) === 0 && r.net_sales > 0)
    if (fresh.length) insights.push(`New this period: ${count(fresh.length)}, worth ${money(cents(fresh.reduce((t, r) => t + r.net_sales, 0)))}.`)
  }
  return {
    rows: sold.slice(0, 200),
    summary: { total_sales: sales, total_units: total('qty'), items_sold: data.reduce((t, r) => t + n(r.items), 0), groups: sold.length, ...(comparable ? { previous_sales: before, change_pct_size: Math.abs(pct(sales, before) ?? 0) } : {}) },
    report: {
      title: [`by ${NAMES[ask.by]}`, ...filters, period].join(', '), by: ask.by, lowest: ask.lowest, comparable, insights, context: { by: ask.by, filters, period: again },
      ...(comparable ? { direction: sales >= before ? 'up' as const : 'down' as const } : {}), ...(rise ? { rise } : {}), ...(fall ? { fall } : {}),
      follow: others.slice(0, 3).map((b) => ({ label: `By ${NAMES[b]}`, question: [`Sales report by ${NAMES[b]}`, ...filters, again].filter(Boolean).join(', ') })),
    },
  }
}

const money = (v: unknown) => `$${(Number(v) || 0).toLocaleString('en-AU', { maximumFractionDigits: 2 })}`
const count = (v: unknown) => (Number(v) || 0).toLocaleString('en-AU', { maximumFractionDigits: 2 })
const PLURAL: Record<string, string> = { store: 'stores', vendor: 'vendors', category: 'categories', division: 'divisions', status: 'statuses', item: 'items' }

export function reportText(rows: Row[], summary: Record<string, number>, r: SalesReport, asOf: string | null): string {
  if (!rows.length) return `Sales report ${r.title}: nothing sold that matches. Data as of ${asOf}.`
  const change = (v: unknown) => (typeof v === 'number' ? `, ${v < 0 ? 'down' : 'up'} ${Math.abs(v)}%` : r.comparable ? ', new this period' : '')
  const top = rows.slice(0, 5).map((x) => `- ${x.label}: ${money(x.net_sales)} (${x.share_pct}% of the total), ${count(x.qty)} units${change(x.change_pct)}`)
  const against = r.comparable ? ` The period before: ${money(summary.previous_sales)}, ${r.direction} ${summary.change_pct_size}%.` : ' The weeks before are not all loaded, so there is no comparison.'
  const movers = [r.rise ? `Biggest rise: ${r.rise.label}, up ${money(r.rise.change)}.` : '', r.fall ? `Biggest fall: ${r.fall.label}, down ${money(r.fall.change)}.` : ''].filter(Boolean).join(' ')
  return [`Sales report ${r.title}.`, `Total ${money(summary.total_sales)} from ${count(summary.total_units)} units.${against}`, `${r.lowest ? 'Lowest' : 'Top'} ${PLURAL[r.by]}:`, ...top, movers, ...r.insights, `Data as of ${asOf}.`].filter(Boolean).join('\n')
}
