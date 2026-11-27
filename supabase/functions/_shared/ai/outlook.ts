// The demand outlook's arithmetic for the assistant. Every rate, 13-week total, run-out time and suggested quantity is worked out HERE, in code,
// and handed to the model as finished figures. The same arithmetic as the app's Order screen (src/lib/insights.ts and src/lib/forecast.ts); a test
// holds the two together. No imports: this file is pure and is tested on its own.
//
// With 26 weeks of sales loaded there is no last year to lean on, so the outlook is FLAT: the recent rate carried forward, no seasonal lift.

export const HORIZON = 13
export const RATE_WEEKS = 13
export const MIN_WEEKS = 4
export const DEFAULT_COVER = 12
/** The Hold choice a saved target counts as: 12 weeks, then every 4, ending at the last week of item sales loaded. The same rule as coverFor in src/lib/insights.ts. */
export function coverFor(saved: number, loadedWeeks: number): number {
  const top = loadedWeeks > 0 ? Math.min(loadedWeeks, 26) : DEFAULT_COVER
  for (let w = DEFAULT_COVER; w < top; w += 4) if (w >= saved) return w
  return top
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100

/** Units a week to expect: the average of the last 13 weeks (all of them when fewer). null when there are too few weeks to say. */
export function rate13(history: number[]): number | null {
  if (history.length < MIN_WEEKS) return null
  return mean(history.map((q) => Math.max(0, Number(q) || 0)).slice(-RATE_WEEKS))
}

/** Is the last 4 weeks' average more than a fifth above or below the 13-week average? Words, so the model never reads a ratio. */
export function recentTrend(history: number[]): 'up' | 'down' | 'steady' | null {
  const base = rate13(history)
  if (base === null) return null
  const recent = mean(history.slice(-4).map((q) => Math.max(0, Number(q) || 0)))
  if (base === 0) return recent > 0 ? 'up' : 'steady'
  return recent > base * 1.2 ? 'up' : recent < base * 0.8 ? 'down' : 'steady'
}

export interface ItemOutlookInput { code: string; description: string; history: number[]; inventory: number; on_order: number; transfer_in?: number; moq: number; cover_target: number }

export function itemOutlook(i: ItemOutlookInput): { row: Record<string, unknown>; summary: Record<string, number> } | null {
  const rate = rate13(i.history)
  if (rate === null) return null
  const have = Math.max(0, i.inventory) + Math.max(0, i.on_order) + Math.max(0, i.transfer_in ?? 0)
  const cover = rate > 0 ? have / rate : null
  const step = Math.max(1, Math.round(i.moq || 1))
  const need = i.cover_target * rate - have
  const suggest = need > 0 ? Math.ceil(need / step) * step : 0
  const recent = mean(i.history.slice(-4).map((q) => Math.max(0, Number(q) || 0)))
  const row: Record<string, unknown> = {
    item_code: i.code, description: i.description, weeks_of_history: Math.min(i.history.length, RATE_WEEKS), rate_per_week: r1(rate), recent_rate_per_week: r1(recent),
    weekly: i.history.slice(-RATE_WEEKS).map((q) => Math.max(0, Number(q) || 0)), trend: recentTrend(i.history), recent_weeks: 4, horizon_weeks: HORIZON, next_13_weeks: Math.round(rate * HORIZON), in_stock: Math.max(0, i.inventory), on_order: Math.max(0, i.on_order) + Math.max(0, i.transfer_in ?? 0),
    stock_lasts_weeks: cover === null ? null : Math.floor(cover), cover_target_weeks: i.cover_target, suggested_order: suggest, moq: step,
  }
  return { row, summary: { rate_per_week: r1(rate), next_13_weeks: Math.round(rate * HORIZON), suggested_order: suggest, cover_target_weeks: i.cover_target, weeks_of_history: Math.min(i.history.length, RATE_WEEKS) } }
}

/** The store's sales: the last 13 weeks' average carried forward 13 weeks, and whether the last 4 weeks run above or below it. `weeks` is newest first. */
export function storeOutlook(weeks: { ty_sales: number }[]): { rows: Record<string, unknown>[]; summary: Record<string, number> } | null {
  const hist = [...weeks].reverse().map((w) => Number(w.ty_sales) || 0)
  const rate = rate13(hist)
  if (rate === null) return null
  const recent = mean(hist.slice(-4))
  const trend = recentTrend(hist)
  return {
    rows: [{ weekly: hist.slice(-RATE_WEEKS).map((v) => r2(v)), recent_weeks: 4, horizon_weeks: HORIZON, weeks_of_history: Math.min(hist.length, RATE_WEEKS), average_weekly_sales: r2(rate), recent_average_weekly_sales: r2(recent), trend, next_13_weeks_sales: r2(rate * HORIZON) }],
    summary: { weeks_of_history: Math.min(hist.length, RATE_WEEKS), average_weekly_sales: r2(rate), next_13_weeks_sales: r2(rate * HORIZON) },
  }
}
