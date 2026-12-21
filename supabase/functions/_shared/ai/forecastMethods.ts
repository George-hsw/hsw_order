// Candidate weekly-demand forecasting methods and the evaluation maths for the forecast comparison (ai/tests/forecast_compare.ts). NOT used by the product: the
// production forecast stays rate13 in outlook.ts. Every method is a pure function of the history it is handed (past = weeks 0..t-1, oldest first) and returns the
// forecast of CUMULATIVE demand over the next h weeks. `forecastAt` is the only way the evaluator calls a method, and it slices the series at the origin, so nothing
// from the origin week onward can reach a method. Parameters (alpha, beta, phi, selector choice) are always fitted/chosen on `past` alone.
import { rate13 } from './outlook.ts'

export type Method = { id: string; label: string; fn: (past: number[], h: number) => number | null }

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0)
const clean = (h: number[]) => h.map((q) => Math.max(0, Number(q) || 0))
const pos = (x: number) => Math.max(0, x)

/** Linearly weighted moving average over the last 8 weeks: weights 1..8, newest week weight 8, oldest weight 1, divided by 36. */
export const WMA_WEIGHTS = [1, 2, 3, 4, 5, 6, 7, 8]
const wmaRate = (past: number[]): number | null => {
  const k = WMA_WEIGHTS.length
  if (past.length < 4) return null
  const w = past.slice(-k), ws = WMA_WEIGHTS.slice(k - w.length)
  return w.reduce((a, q, i) => a + q * ws[i], 0) / sum(ws)
}
const maRate = (n: number) => (past: number[]): number | null => (past.length < n ? null : mean(past.slice(-n)))

/** Simple exponential smoothing. alpha is picked from a grid by minimum in-sample one-step squared error on `past` only. Level starts at the mean of the first 4 weeks. */
export const SES_GRID = [0.05, 0.1, 0.2, 0.3, 0.5]
function sesRun(past: number[], alpha: number): { level: number; sse: number } {
  let level = mean(past.slice(0, 4)), sse = 0
  for (let i = 4; i < past.length; i++) { const e = past[i] - level; sse += e * e; level += alpha * e }
  return { level, sse }
}
export function sesFit(past: number[]): { alpha: number; level: number } {
  let best = { alpha: SES_GRID[0], level: 0, sse: Infinity }
  for (const a of SES_GRID) { const r = sesRun(past, a); if (r.sse < best.sse) best = { alpha: a, level: r.level, sse: r.sse } }
  return { alpha: best.alpha, level: best.level }
}

/** Holt linear trend; phi = 1 is undamped. Level starts at week 0, trend at (week 3 - week 0)/3. alpha, beta (and phi when damped) are chosen by in-sample one-step SSE on `past` only. */
export const HOLT_ALPHA = [0.1, 0.2, 0.3, 0.5]
export const HOLT_BETA = [0.05, 0.1, 0.2]
export const HOLT_PHI = [0.8, 0.9, 0.98]
function holtRun(past: number[], a: number, b: number, phi: number): { level: number; trend: number; sse: number } {
  let level = past[0], trend = (past[3] - past[0]) / 3, sse = 0
  for (let i = 1; i < past.length; i++) {
    const f = level + phi * trend; const e = past[i] - f; sse += e * e
    const nl = f + a * e; trend = phi * trend + b * (nl - level - phi * trend); level = nl
  }
  return { level, trend, sse }
}
function holtFit(past: number[], damped: boolean): { level: number; trend: number; phi: number } {
  let best = { level: 0, trend: 0, phi: 1, sse: Infinity }
  for (const a of HOLT_ALPHA) for (const b of HOLT_BETA) for (const phi of damped ? HOLT_PHI : [1]) {
    const r = holtRun(past, a, b, phi); if (r.sse < best.sse) best = { level: r.level, trend: r.trend, phi, sse: r.sse }
  }
  return best
}
/** Sum over steps 1..h of max(0, level + (phi + phi^2 + .. + phi^k) * trend). Each week is floored at zero (demand cannot be negative). */
function holtCum(past: number[], h: number, damped: boolean): number | null {
  if (past.length < 8) return null
  const { level, trend, phi } = holtFit(past, damped)
  let tot = 0, cumPhi = 0, p = 1
  for (let k = 1; k <= h; k++) { p *= phi; cumPhi += p; tot += pos(level + cumPhi * trend) }
  return tot
}

/** Croston (alpha 0.1 on demand size and on interval, initialised at the first non-zero week); SBA multiplies by (1 - alpha/2). Rate = size / interval. */
export const CROSTON_ALPHA = 0.1
function crostonRate(past: number[], sba: boolean): number | null {
  if (past.length < 4) return null
  let z = 0, p = 0, q = 1, init = false
  for (const d of past) {
    if (d > 0) { if (!init) { z = d; p = q; init = true } else { z += CROSTON_ALPHA * (d - z); p += CROSTON_ALPHA * (q - p) } q = 1 } else q++
  }
  if (!init) return 0
  const r = z / p
  return sba ? (1 - CROSTON_ALPHA / 2) * r : r
}

const flat = (rate: (past: number[]) => number | null) => (past: number[], h: number): number | null => { const r = rate(clean(past)); return r === null ? null : r * h }

export const BASE_METHODS: Method[] = [
  { id: 'avg13', label: '13-week average (production, rate13)', fn: (past, h) => { const r = rate13(past); return r === null ? null : r * h } },
  { id: 'ma4', label: '4-week moving average', fn: flat(maRate(4)) },
  { id: 'ma8', label: '8-week moving average', fn: flat(maRate(8)) },
  { id: 'wma8', label: 'Linearly weighted MA, 8 weeks (weights 1..8)', fn: flat(wmaRate) },
  { id: 'ses', label: 'Simple exponential smoothing (alpha tuned pre-origin)', fn: (past, h) => (past.length < 8 ? null : sesFit(clean(past)).level * h) },
  { id: 'holt', label: 'Holt trend, undamped', fn: (past, h) => holtCum(clean(past), h, false) },
  { id: 'holt_d', label: 'Holt trend, damped (phi tuned pre-origin)', fn: (past, h) => holtCum(clean(past), h, true) },
  { id: 'croston', label: 'Croston', fn: flat((p) => crostonRate(p, false)) },
  { id: 'sba', label: 'SBA (Syntetos-Boylan)', fn: flat((p) => crostonRate(p, true)) },
]

/** Selector: at origin t, run every candidate over the last `lookback` origins BEFORE t (each forecast from data before its own origin, scored on weeks < t only), pick the one with the lowest summed absolute 1-week error, and use it. */
export const SELECTOR_LOOKBACK = 13
export const SELECTOR_CANDIDATES = ['avg13', 'ma4', 'ma8', 'wma8', 'ses', 'holt_d', 'sba']
export function selectorPick(past: number[], lookback = SELECTOR_LOOKBACK): string {
  const cands = BASE_METHODS.filter((m) => SELECTOR_CANDIDATES.includes(m.id))
  let best = 'avg13', bestErr = Infinity
  for (const m of cands) {
    let err = 0, n = 0
    for (let s = Math.max(8, past.length - lookback); s < past.length; s++) { const f = m.fn(past.slice(0, s), 1); if (f !== null) { err += Math.abs(f - past[s]); n++ } }
    if (n > 0 && err < bestErr) { bestErr = err; best = m.id }
  }
  return best
}
export const SELECTOR: Method = { id: 'selector', label: 'Per-series selector (best of candidates over prior 13 weeks)', fn: (past, h) => { const id = selectorPick(clean(past)); return BASE_METHODS.find((m) => m.id === id)!.fn(past, h) } }
export const METHODS: Method[] = [...BASE_METHODS, SELECTOR]

/** The ONLY entry point the evaluator uses: the method sees series[0..t) and nothing else. */
export function forecastAt(m: Method, series: number[], t: number, h: number): number | null { return m.fn(series.slice(0, t), h) }
/** What happened over the h weeks from origin t (weeks t..t+h-1). */
export const actualAt = (series: number[], t: number, h: number): number => sum(series.slice(t, t + h).map((q) => Math.max(0, Number(q) || 0)))

// ---- metrics -------------------------------------------------------------------------------------------------------------------------------------------------
export interface Pair { actual: number; forecast: number }
export interface Metrics { n: number; mae: number | null; wape: number | null; bias: number | null; bias_pct: number | null }
/** error = forecast - actual. wape = sum|e| / sum actual (null when sum actual is 0). bias = mean signed error (positive: forecast too high); bias_pct = bias / mean actual (null when mean actual is 0). */
export function metrics(pairs: Pair[]): Metrics {
  if (!pairs.length) return { n: 0, mae: null, wape: null, bias: null, bias_pct: null }
  const errs = pairs.map((p) => p.forecast - p.actual), tot = sum(pairs.map((p) => p.actual)), n = pairs.length
  const mae = sum(errs.map(Math.abs)) / n, bias = sum(errs) / n
  return { n, mae, wape: tot > 0 ? sum(errs.map(Math.abs)) / tot : null, bias, bias_pct: tot > 0 ? bias / (tot / n) : null }
}

/** Order-up-to reorder simulation for one series. Review every `h` weeks from `start`; order = max(0, forecast_h - on hand); the order arrives at once (zero lead time, no minimum
 *  order, no pack sizes); demand over the next h weeks is served from stock; unmet demand is lost (stockout units), unsold stock carries to the next review (closing stock). */
export function reorderSim(series: number[], m: Method, start: number, h: number): { demand: number; stockout: number; closing_stock: number; ordered: number; reviews: number } {
  let onHand = 0, demand = 0, stockout = 0, closing = 0, ordered = 0, reviews = 0
  for (let t = start; t + h <= series.length; t += h) {
    const f = forecastAt(m, series, t, h); if (f === null) continue
    const order = pos(f - onHand); const avail = onHand + order; const d = actualAt(series, t, h)
    const sold = Math.min(avail, d); stockout += d - sold; onHand = avail - sold; closing += onHand; ordered += order; demand += d; reviews++
  }
  return { demand, stockout, closing_stock: closing, ordered, reviews }
}
