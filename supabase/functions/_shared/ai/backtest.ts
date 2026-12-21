// Does the outlook's forecast earn its place? A rolling-origin backtest: at each week the forecast is made from the weeks BEFORE it only (nothing from that week or later is
// visible), then compared with what was sold. The same forecast the assistant uses (rate13, the last 13 weeks' average) is set against two plain baselines, so "better" means better
// than doing the obvious thing. Pure, no imports beyond outlook.ts, tested on its own. All figures are computed here; none are written by a model.
import { MIN_WEEKS, rate13 } from './outlook.ts'

export interface Score { n: number; mae: number; bias: number; wape: number | null } // bias > 0: forecast above what was sold; wape null when nothing was sold
export interface BacktestResult { series: number; used: number; skipped_short: number; points: number; model: Score; last_week: Score; last_four: Score; beats_baselines: boolean | null }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const r3 = (x: number) => Math.round(x * 1000) / 1000
const clean = (h: number[]) => h.map((q) => Math.max(0, Number(q) || 0))

type Forecaster = (past: number[]) => number | null
export const MODEL: Forecaster = (past) => rate13(past)
export const LAST_WEEK: Forecaster = (past) => (past.length ? past[past.length - 1] : null)
export const LAST_FOUR: Forecaster = (past) => (past.length >= 4 ? mean(past.slice(-4)) : null)

/** One-step-ahead forecasts for every origin with at least MIN_WEEKS of earlier history. The forecaster is only ever handed history[0..t). */
export function rolling(history: number[], f: Forecaster): { actual: number; forecast: number }[] {
  const h = clean(history); const out: { actual: number; forecast: number }[] = []
  for (let t = MIN_WEEKS; t < h.length; t++) { const p = f(h.slice(0, t)); if (p !== null) out.push({ actual: h[t], forecast: p }) }
  return out
}

export function score(pairs: { actual: number; forecast: number }[]): Score {
  if (!pairs.length) return { n: 0, mae: 0, bias: 0, wape: null }
  const err = pairs.map((p) => p.forecast - p.actual)
  const total = pairs.reduce((t, p) => t + p.actual, 0)
  return { n: pairs.length, mae: r3(mean(err.map(Math.abs))), bias: r3(mean(err)), wape: total > 0 ? r3(err.reduce((t, e) => t + Math.abs(e), 0) / total) : null }
}

/** Backtests many items' weekly unit series (oldest first). Every origin of every series with enough history is scored together; short series are counted, not hidden. */
export function backtest(series: number[][]): BacktestResult {
  const used = series.filter((s) => s.length > MIN_WEEKS)
  const pool = (f: Forecaster) => used.flatMap((s) => rolling(s, f))
  const model = score(pool(MODEL)), lastWeek = score(pool(LAST_WEEK)), lastFour = score(pool(LAST_FOUR))
  // The pooled WAPE decides: the model must beat BOTH baselines to be called better; with nothing to compare, no claim is made.
  const beats = model.wape === null || lastWeek.wape === null || lastFour.wape === null ? null : model.wape < lastWeek.wape && model.wape < lastFour.wape
  return { series: series.length, used: used.length, skipped_short: series.length - used.length, points: model.n, model, last_week: lastWeek, last_four: lastFour, beats_baselines: beats }
}
