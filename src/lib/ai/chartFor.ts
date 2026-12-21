// Charts in the chat. George's tools already return the exact rows an answer is worked from; the browser draws a chart straight from those rows, so every bar is a number
// from the data. The model writes no number and draws nothing. A tool with nothing worth drawing returns null and the answer stays text.
import type { TableData } from '../../Charts'

export interface ChartColumns { kind: 'columns'; title: string; sub?: string; cats: string[]; series: { name: string; tone: 'ty' | 'ly'; values: number[] }[]; money: boolean; label: string; table: TableData; shape?: 'columns' | 'line' }
export interface ChartBars { kind: 'bars'; title: string; sub?: string; rows: { key: string; label: string; sub?: string; value: number; text: string; tone?: 'ty' | 'ly' }[]; table: TableData }
export type ChartSpec = ChartColumns | ChartBars

/** A request to redraw the chart just shown ("Line chart?", "show that as a line", "as bars please"): the shape asked for, or null for anything else. */
export function chartAsk(text: string): 'line' | 'columns' | null {
  const q = text.trim()
  const m = q.match(/^(?:(?:can|could|would|will)\s+(?:you|u|yo\w{0,2})\s+)?(?:please\s+)?(?:(show|draw|make|give|turn|put|change|switch|create|do|plot)\s+(?:me\s+)?(?:that|it|this|the chart|the graph)?\s*(?:as|into|in|to)?\s*(?:an?\s+)?)?(line|bar|column)s?(?:\s+(chart|graph|cahrt|chrat|grpah|graf))?(?:\s+(?:please|instead))?\s*[?.!]*$/i)
  if (!m || (!m[1] && !m[3])) return null // a bare "line" or "bars" is not a chart request
  return m[2].toLowerCase() === 'line' ? 'line' : 'columns'
}

/** A question that itself asks for a line ("a line chart of sales for items starting with HSW"), so its chart is drawn as a line from the start. */
export const asksLine = (q: string): boolean => /\bline\s+(?:chart|graph|cahrt|chrat|grpah|graf)\b|\bas\s+an?\s+line\b/i.test(q)
export const shaped = (c: ChartSpec | null, q: string): ChartSpec | null => (c && c.kind === 'columns' && asksLine(q) ? { ...c, shape: 'line' } : c)

/** The chart just shown, drawn the way asked, with what George says. Only weekly (column) charts can be a line; anything else is said plainly. */
export function reshape(spec: ChartSpec | undefined, want: 'line' | 'columns'): { say: string; chart?: ChartSpec } {
  if (!spec) return { say: 'There is no chart here to redraw yet. Ask me about sales and I will chart the figures.' }
  if (spec.kind !== 'columns') return { say: want === 'line' ? 'That one is a ranked list, so it can only be shown as bars. A line works for figures week by week, such as weekly sales.' : 'Here it is as bars.', ...(want === 'line' ? {} : { chart: spec }) }
  return { say: want === 'line' ? 'Here it is as a line.' : 'Here it is as columns.', chart: { ...spec, shape: want } }
}

type Row = Record<string, unknown>
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const rowsOf = (r: { rows?: unknown[] }): Row[] => (Array.isArray(r.rows) ? (r.rows as Row[]) : [])
export const dollars = (n: number) => `${n < 0 ? '−' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-AU')}`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-AU')}`

/** A report's rows as a table: on screen under the chart, and in the download. */
export function reportTable(rows: Record<string, unknown>[], comparable: boolean): TableData {
  return {
    head: ['Group', 'Sales', 'Share', 'Units', ...(comparable ? ['Period before', 'Change'] : [])],
    rows: rows.map((r) => [String(r.label ?? ''), dollars(num(r.net_sales)), `${num(r.share_pct)}%`, num(r.qty).toLocaleString('en-AU'), ...(comparable ? [dollars(num(r.prev_sales)), typeof r.change_pct === 'number' ? `${r.change_pct > 0 ? '+' : ''}${r.change_pct}%` : 'new'] : [])]),
  }
}
/** The same rows as a spreadsheet file, with plain numbers. A cell that would run as a formula is made plain text. */
export function reportCsv(rows: Record<string, unknown>[], comparable: boolean): string {
  const cell = (v: unknown) => { const t = String(v ?? ''); const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
  const keys = ['key', 'label', 'net_sales', 'share_pct', 'qty', ...(comparable ? ['prev_sales', 'change', 'change_pct'] : [])]
  const head = ['Code', 'Name', 'Sales', 'Share %', 'Units', ...(comparable ? ['Sales before', 'Change', 'Change %'] : [])]
  return [head, ...rows.map((r) => keys.map((k) => r[k]))].map((line) => line.map(cell).join(',')).join('\r\n')
}

type Evidence = { filters?: { field: string; op: string; value: string }[]; weeks?: { asked: number; covered: number; missing: unknown[] }; matched?: number; totals?: Record<string, number> }

/** "18 Oct" from an ISO date, without a time zone shift. */
const dayLabel = (iso: unknown): string => { const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]}` : '' }
const scopeOf = (ev: Evidence): string => {
  const f = (field: string, op?: string) => ev.filters?.find((x) => x.field === field && (!op || x.op === op))
  const bits = [f('item_code', 'starts_with') ? `items starting with ${f('item_code', 'starts_with')!.value}` : '', f('description') ? `“${f('description')!.value}” in the description` : '', f('stock', 'lt') ? `fewer than ${f('stock', 'lt')!.value} on hand` : '', f('stock', 'lte') ? `${f('stock', 'lte')!.value} or fewer on hand` : '', f('on_order', 'eq') ? 'nothing on order' : ''].filter(Boolean)
  return bits.length ? bits.join(', ') : 'all items'
}

/** The weekly series, drawn only from its own rows and only when its evidence says what it is: the same numbers as the table and the text. */
function seriesChart(rows: Row[], ev: Evidence | undefined): ChartSpec | null {
  if (!ev || !ev.weeks || !ev.totals || !(num(ev.matched) > 0 || num(ev.totals.net_sales) > 0)) return null
  const group = ev.filters?.find((x) => x.field === 'group_by')?.value
  const gaps = ev.weeks.missing.length ? `, ${ev.weeks.missing.length} not loaded and left out` : ''
  const sub = `${scopeOf(ev)}, ${ev.weeks.covered} of ${ev.weeks.asked} weeks${gaps}`
  if (group) {
    const names = [...new Set(rows.map((r) => String(r.group ?? '')))]
    const totals = names.map((n) => ({ n, v: rows.filter((r) => String(r.group ?? '') === n).reduce((t, r) => t + num(r.net_sales), 0) })).sort((a, b) => b.v - a.v)
    const weeks = [...new Set(rows.map((r) => num(r.week_key)))].sort((a, b) => a - b)
    const bars = totals.filter((t) => t.v > 0).map((t, i) => ({ key: `${t.n}${i}`, label: t.n, value: t.v, text: dollars(t.v) }))
    if (!bars.length) return null
    return { kind: 'bars', title: `Sales by ${group}`, sub, rows: bars, table: { head: ['Week ending', ...names], rows: weeks.map((k) => [dayLabel(rows.find((r) => num(r.week_key) === k)?.week_to), ...names.map((n) => dollars(num(rows.find((r) => num(r.week_key) === k && String(r.group ?? '') === n)?.net_sales)))]) } }
  }
  const weeks = [...rows].sort((a, b) => num(a.week_key) - num(b.week_key))
  if (weeks.length < 2) return null
  return { kind: 'columns', title: 'Weekly sales', sub, money: true, label: 'Weekly sales', cats: weeks.map((w) => dayLabel(w.week_to)), series: [{ name: 'Sales', tone: 'ty', values: weeks.map((w) => num(w.net_sales)) }], table: { head: ['Week ending', 'Sales', 'Units'], rows: weeks.map((w) => [dayLabel(w.week_to), dollars(num(w.net_sales)), num(w.units).toLocaleString('en-AU')]) } }
}

export function chartFor(tool: string, result: { rows?: unknown[]; summary?: Record<string, number>; report?: { title: string; comparable: boolean }; evidence?: Evidence }): ChartSpec | null {
  const rows = rowsOf(result)
  if (!rows.length) return null
  if (tool === 'sales_series') return seriesChart(rows, result.evidence)

  if (result.report) {
    const t = reportTable(rows, result.report.comparable)
    const bars = rows.slice(0, 10).filter((r) => num(r.net_sales) > 0).map((r, i) => ({ key: `${String(r.key)}${i}`, label: String(r.label ?? ''), value: num(r.net_sales), text: dollars(num(r.net_sales)) }))
    return bars.length ? { kind: 'bars', title: 'Sales', sub: result.report.title, rows: bars, table: t } : null
  }

  if (tool === 'sales_trend') {
    const weeks = [...rows].reverse() // the tool lists newest first; a trend reads left to right
    if (weeks.length < 2) return null
    const ty = weeks.map((w) => num(w.ty_sales)), ly = weeks.map((w) => num(w.ly_sales))
    const hasLy = ly.some((v) => v > 0)
    return {
      kind: 'columns', title: 'Weekly sales', sub: hasLy ? 'This year beside the same week last year' : undefined, money: true, label: 'Weekly sales',
      cats: weeks.map((w) => `W${num(w.week)}`),
      series: [{ name: 'This year', tone: 'ty', values: ty }, ...(hasLy ? [{ name: 'Last year', tone: 'ly' as const, values: ly }] : [])],
      table: { head: ['Week', 'This year', ...(hasLy ? ['Last year'] : [])], rows: weeks.map((w, i) => [`Week ${num(w.week)}`, dollars(ty[i]), ...(hasLy ? [dollars(ly[i])] : [])]) },
    }
  }

  if (tool === 'compare_weeks') {
    const r = rows[0]
    const pts: [string, number][] = []
    if (r.ly_sales != null && num(r.ly_sales) > 0) pts.push(['Same week last year', num(r.ly_sales)])
    if (r.prev_sales != null) pts.push(['Week before', num(r.prev_sales)])
    pts.push(['This week', num(r.ty_sales)])
    if (pts.length < 2) return null
    return { kind: 'columns', title: 'Sales compared', money: true, label: 'Sales this week, the week before and last year', cats: pts.map((p) => p[0]), series: [{ name: 'Sales', tone: 'ty', values: pts.map((p) => p[1]) }], table: { head: ['Week', 'Sales'], rows: pts.map((p) => [p[0], dollars(p[1])]) } }
  }

  if (tool === 'item_movers') {
    const bars = rows.slice(0, 10).map((r, i) => ({ key: `${String(r.item_code)}${i}`, label: String(r.item_code ?? ''), sub: String(r.description ?? ''), value: Math.abs(num(r.sales_change)), text: signed(num(r.sales_change)), tone: (num(r.sales_change) >= 0 ? 'ty' : 'ly') as 'ty' | 'ly' }))
    return { kind: 'bars', title: 'Items that moved', sub: 'Change in sales on the week before', rows: bars, table: { head: ['Item', 'Change in sales'], rows: bars.map((b) => [`${b.label} ${b.sub}`.trim(), b.text]) } }
  }

  if (tool === 'sales_outlook' || tool === 'item_outlook') {
    const r = rows[0]
    const weekly = Array.isArray(r.weekly) ? (r.weekly as unknown[]).map(num) : []
    if (weekly.length < 4) return null
    const isItem = tool === 'item_outlook'
    const rate = isItem ? num(r.rate_per_week) : num(r.average_weekly_sales)
    const ahead = 13
    const past = weekly.map((_, i) => `${i - weekly.length + 1 === 0 ? 'now' : i - weekly.length + 1}`)
    const cats = [...past, ...Array.from({ length: ahead }, (_, i) => `+${i + 1}`)]
    const fmt = (n: number) => (isItem ? `${Math.round(n * 10) / 10}` : dollars(n))
    return {
      kind: 'columns', title: isItem ? `${String(r.item_code ?? 'Item')}: sold and expected` : 'Sales: so far and expected', sub: 'Weeks so far, then 13 weeks if the recent average carries on (no seasonal lift)', money: !isItem, label: 'Weekly figures so far and the expected weeks',
      cats, series: [{ name: 'So far', tone: 'ty', values: [...weekly, ...Array(ahead).fill(0)] }, { name: 'If it carries on', tone: 'ly', values: [...Array(weekly.length).fill(0), ...Array(ahead).fill(rate)] }],
      table: { head: ['Week', isItem ? 'Units' : 'Sales'], rows: [...weekly.map((v, i) => [`${past[i]}`, fmt(v)]), ...Array.from({ length: ahead }, (_, i) => [`+${i + 1}`, fmt(rate)])] },
    }
  }

  if (tool === 'quote_summary') {
    const bars = rows.slice(0, 12).map((r, i) => ({ key: `${String(r.doc_type)}${String(r.status)}${i}`, label: `${String(r.doc_type ?? '')}`, sub: String(r.status ?? ''), value: num(r.count), text: String(num(r.count)) })).filter((b) => b.value > 0)
    if (!bars.length) return null
    return { kind: 'bars', title: 'Quotes and invoices', sub: 'How many in each state', rows: bars, table: { head: ['Type', 'State', 'Count'], rows: bars.map((b) => [b.label, b.sub ?? '', b.text]) } }
  }

  // Plain bars for a ranked list: only when there are at least two to compare and something is above zero.
  const ranked = (title: string, sub: string, head: [string, string], list: { key: string; label: string; sub?: string; value: number; text: string }[]): ChartBars | null => {
    const bars = list.filter((b) => b.value > 0)
    if (bars.length < 2) return null
    return { kind: 'bars', title, sub, rows: bars, table: { head, rows: bars.map((b) => [`${b.label} ${b.sub ?? ''}`.trim(), b.text]) } }
  }
  const whole = (n: number) => Math.round(n).toLocaleString('en-AU')

  if (tool === 'get_stock') { // the lowest-stock items, or one item (no chart)
    return ranked('Stock on hand', 'Items with the least stock', ['Item', 'On hand'], rows.slice(0, 20).map((r, i) => ({ key: `${String(r.item_code)}${i}`, label: String(r.item_code ?? ''), sub: r.description ? String(r.description) : undefined, value: Math.max(num(r.actual_stock), 0), text: whole(num(r.actual_stock)) })))
  }

  if (tool === 'get_item_sales') {
    // titled and measured as the answer was: units or dollars, most or least, over the same weeks
    const s = result.summary ?? {}
    const byValue = s.by_value === 1
    const when = num(s.weeks) > 1 ? `weeks ${s.from_week} to ${s.week}` : s.week ? `week ${s.week}` : 'the latest week'
    return ranked(s.lowest === 1 ? 'Lowest items' : 'Top items', `${byValue ? 'Sales value' : 'Units sold'}, ${when}`, ['Item', byValue ? 'Sales' : 'Units'], rows.slice(0, 10).map((r, i) => ({ key: `${String(r.item_code)}${i}`, label: String(r.item_code ?? ''), sub: String(r.description ?? ''), value: num(byValue ? r.net_sales : r.qty), text: byValue ? dollars(num(r.net_sales)) : whole(num(r.qty)) })))
  }

  if (tool === 'get_orders') {
    return ranked('Stock orders', 'Units on each order, newest first', ['Order', 'Units'], rows.slice(0, 12).map((r, i) => ({ key: `${String(r.nav_ref ?? r.created_at)}${i}`, label: String(r.nav_ref || String(r.created_at ?? '').slice(0, 10) || 'Order'), sub: String(r.status ?? ''), value: num(r.units), text: whole(num(r.units)) })))
  }

  if (tool === 'analytics_by_store') {
    return ranked('App use by store', 'Events in the period', ['Store', 'Events'], rows.slice(0, 15).map((r, i) => ({ key: `${String(r.store)}${i}`, label: String(r.store ?? ''), value: num(r.events), text: whole(num(r.events)) })))
  }

  if (tool === 'avg_sales') {
    const weeks = [...rows].sort((a, b) => num(a.fy) * 100 + num(a.week) - (num(b.fy) * 100 + num(b.week)))
    if (weeks.length < 2) return null
    const ty = weeks.map((w) => num(w.ty_sales))
    return { kind: 'columns', title: 'Weekly sales', money: true, label: 'Weekly sales', cats: weeks.map((w) => `W${num(w.week)}`), series: [{ name: 'Sales', tone: 'ty', values: ty }], table: { head: ['Week', 'Sales'], rows: weeks.map((w, i) => [`Week ${num(w.week)}`, dollars(ty[i])]) } }
  }
  return null
}
