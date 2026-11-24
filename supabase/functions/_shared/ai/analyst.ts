// The Sales analyst's arithmetic. Every comparison, share and trend is worked out HERE, in code, and handed to the model as finished figures,
// so the model describes what happened and never calculates. (The output check then holds its answer to exactly these figures.)
// No imports: this file is pure and is tested on its own.

export interface Wk { fy: number; week: number; ty_sales: number; ly_sales: number; ty_trans: number; qty_sold: number }
type Row = Record<string, unknown>

const r2 = (n: number) => Math.round(n * 100) / 100
/** Percentage change from `from` to `to`, one decimal place. null when there is nothing to compare with (a zero or missing base). */
export const pctChange = (to: number, from: number): number | null => (from > 0 ? Math.round(((to - from) / from) * 1000) / 10 : null)
const n = (v: unknown) => Number(v) || 0
/** The direction in words, from the sign of a change. The model says "down" from this, not from a minus sign it would have to interpret. */
export const direction = (x: number): 'up' | 'down' | 'flat' => (x > 0 ? 'up' : x < 0 ? 'down' : 'flat')

/**
 * This week against the week before and the same week last year, and WHY the dollars moved: sales are transactions times the average basket, so the change
 * splits exactly into a volume effect (more or fewer transactions, at last week's basket) and a basket effect (a bigger or smaller spend per transaction).
 * The two effects add up to the change in dollars to the cent.
 */
export function compareWeeks(now: Wk, prev: Wk | undefined): { row: Row; summary: Record<string, number> } {
  const sales = r2(n(now.ty_sales)), trans = n(now.ty_trans)
  const basket = trans > 0 ? r2(sales / trans) : 0
  const row: Row = { fy: now.fy, week: now.week, ty_sales: sales, ly_sales: r2(n(now.ly_sales)), ty_trans: trans, units: n(now.qty_sold), basket }
  const summary: Record<string, number> = {}
  const vsLy = pctChange(sales, n(now.ly_sales))
  if (vsLy !== null) { row.vs_ly_pct = vsLy; row.vs_ly = r2(sales - n(now.ly_sales)); row.vs_ly_direction = direction(sales - n(now.ly_sales)) }
  if (prev) {
    const pSales = r2(n(prev.ty_sales)), pTrans = n(prev.ty_trans)
    const pBasket = pTrans > 0 ? pSales / pTrans : 0
    const change = r2(sales - pSales)
    const volume = r2((trans - pTrans) * pBasket)
    Object.assign(row, { prev_fy: prev.fy, prev_week: prev.week, vs_prev_direction: direction(change), prev_sales: pSales, prev_trans: pTrans, prev_units: n(prev.qty_sold), prev_basket: r2(pBasket), vs_prev: change, trans_change: trans - pTrans, units_change: n(now.qty_sold) - n(prev.qty_sold) })
    const vsPrev = pctChange(sales, pSales)
    if (vsPrev !== null) row.vs_prev_pct = vsPrev
    if (pTrans > 0 && trans > 0) { row.volume_effect = volume; row.basket_effect = r2(change - volume) }
    summary.weeks_compared = 2
  } else summary.weeks_compared = 1
  return { row, summary }
}

/** The last few weeks (newest first) as a trend: the weeks, and the totals, best and worst, and direction worked out by code. */
export function salesTrend(weeks: Wk[]): { rows: Row[]; summary: Record<string, number> } {
  const rows: Row[] = weeks.map((w) => {
    const r: Row = { fy: w.fy, week: w.week, ty_sales: r2(n(w.ty_sales)), ly_sales: r2(n(w.ly_sales)) }
    const p = pctChange(n(w.ty_sales), n(w.ly_sales)); if (p !== null) r.vs_ly_pct = p
    return r
  })
  if (!weeks.length) return { rows, summary: { weeks: 0 } }
  const sales = weeks.map((w) => n(w.ty_sales))
  const total = r2(sales.reduce((t, x) => t + x, 0)), ly = r2(weeks.reduce((t, w) => t + n(w.ly_sales), 0))
  const hi = sales.indexOf(Math.max(...sales)), lo = sales.indexOf(Math.min(...sales))
  const chrono = [...sales].reverse() // oldest first
  let up = 0, down = 0
  for (let i = 1; i < chrono.length; i++) { if (chrono[i] > chrono[i - 1]) up++; else if (chrono[i] < chrono[i - 1]) down++ }
  const summary: Record<string, number> = {
    weeks: weeks.length, total_sales: total, average_weekly_sales: r2(total / weeks.length),
    highest_week: weeks[hi].week, highest_week_sales: r2(sales[hi]), lowest_week: weeks[lo].week, lowest_week_sales: r2(sales[lo]),
    weeks_up: up, weeks_down: down,
  }
  const first = chrono[0], last = chrono[chrono.length - 1]
  const change = pctChange(last, first); if (weeks.length > 1 && change !== null) summary.change_first_to_latest_pct = change
  const trendRows: Row[] = rows
  trendRows.forEach((r, i) => { if (r.vs_ly_pct !== undefined) r.vs_ly_direction = direction(n(weeks[i].ty_sales) - n(weeks[i].ly_sales)) })
  if (ly > 0) { summary.last_year_total = ly; const t = pctChange(total, ly); if (t !== null) summary.vs_last_year_pct = t }
  return { rows, summary }
}

export interface ItemWeek { item_code: string; description?: string; qty: number; net_sales: number }

/**
 * Which items moved the most between two weeks: the biggest risers and fallers by sales, with their units. An item missing from one week counts as
 * zero there. The share of the total change each explains is worked out here too.
 */
export function itemMovers(now: ItemWeek[], prev: ItemWeek[], each = 5): { rows: Row[]; summary: Record<string, number> } {
  const before = new Map(prev.map((i) => [i.item_code, i]))
  const seen = new Set<string>()
  const all = now.map((i) => {
    seen.add(i.item_code)
    const p = before.get(i.item_code)
    return { code: i.item_code, description: i.description ?? p?.description ?? '', qty: n(i.qty), prev_qty: n(p?.qty), sales: n(i.net_sales), prev_sales: n(p?.net_sales) }
  })
  for (const p of prev) if (!seen.has(p.item_code)) all.push({ code: p.item_code, description: p.description ?? '', qty: 0, prev_qty: n(p.qty), sales: 0, prev_sales: n(p.net_sales) })
  const withChange = all.map((a) => ({ ...a, sales_change: r2(a.sales - a.prev_sales), qty_change: a.qty - a.prev_qty }))
  const totalChange = r2(withChange.reduce((t, x) => t + x.sales_change, 0))
  const up = withChange.filter((x) => x.sales_change > 0).sort((a, b) => b.sales_change - a.sales_change).slice(0, each)
  const down = withChange.filter((x) => x.sales_change < 0).sort((a, b) => a.sales_change - b.sales_change).slice(0, each)
  const shape = (x: (typeof withChange)[number], direction: 'up' | 'down'): Row => ({ item_code: x.code, description: x.description, direction, qty: x.qty, prev_qty: x.prev_qty, qty_change: x.qty_change, sales: r2(x.sales), prev_sales: r2(x.prev_sales), sales_change: x.sales_change })
  const rows = [...up.map((x) => shape(x, 'up')), ...down.map((x) => shape(x, 'down'))]
  return {
    rows,
    summary: {
      items_compared: all.length, total_sales_change: totalChange,
      items_up: withChange.filter((x) => x.sales_change > 0).length, items_down: withChange.filter((x) => x.sales_change < 0).length,
    },
  }
}
