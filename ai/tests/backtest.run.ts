// Runs the forecast backtest (supabase/functions/_shared/ai/backtest.ts) over deterministic SYNTHETIC weekly histories of known shapes and writes the scores.
// This is not evidence about real sales: no real history is available to this build. It shows what the method does, and where it loses, on shapes we know. Run:
//   npx vite-node ai/tests/backtest.run.ts      Output: AI_AUDIT/EVIDENCE/backtest-results.json
import { backtest, LAST_FOUR, LAST_WEEK, MODEL, rolling, score } from '../../supabase/functions/_shared/ai/backtest.ts'
import { writeFileSync } from 'node:fs'

// A fixed pseudo-random generator, so the same numbers come out every run.
let seed = 20261217
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const noise = (sd: number) => (rnd() + rnd() + rnd() + rnd() - 2) * sd * 1.7 // roughly normal
const clip = (x: number) => Math.max(0, Math.round(x))
const WEEKS = 52

type Shape = { name: string; make: () => number[] }
const SHAPES: Shape[] = [
  { name: 'steady (mean 20, sd 3)', make: () => Array.from({ length: WEEKS }, () => clip(20 + noise(3))) },
  { name: 'noisy (mean 20, sd 8)', make: () => Array.from({ length: WEEKS }, () => clip(20 + noise(8))) },
  { name: 'trending up (+0.5 a week)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(10 + i * 0.5 + noise(2))) },
  { name: 'trending down (-0.3 a week)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(30 - i * 0.3 + noise(2))) },
  { name: 'seasonal (yearly swing of 40 percent, peak week 46)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(20 * (1 + 0.4 * Math.cos(((i - 46) / 52) * 2 * Math.PI)) + noise(2))) },
  { name: 'intermittent (a sale in 1 week of 4)', make: () => Array.from({ length: WEEKS }, () => (rnd() < 0.25 ? clip(8 + noise(2)) : 0)) },
  { name: 'step change (15 then 30 from week 30)', make: () => Array.from({ length: WEEKS }, (_, i) => clip((i < 30 ? 15 : 30) + noise(2))) },
  { name: 'promotion spikes (every 8th week x4)', make: () => Array.from({ length: WEEKS }, (_, i) => clip((i % 8 === 7 ? 80 : 20) + noise(2))) },
]
// Many series of each shape, so the scores are not one lucky draw.
const PER_SHAPE = 40
const out = SHAPES.map((s) => {
  const series = Array.from({ length: PER_SHAPE }, () => s.make())
  const r = backtest(series)
  return { shape: s.name, series: r.series, used: r.used, points: r.points, model: r.model, last_week: r.last_week, last_four: r.last_four, beats_baselines: r.beats_baselines }
})
// Short histories: the method must say it has too little to go on, not forecast.
const short = backtest(Array.from({ length: 10 }, () => [3, 4, 5]))
// One worked, checkable example (also in backtest.test.ts): a flat 10 a week forecast 10 has no error.
const flat = score(rolling(Array.from({ length: 20 }, () => 10), MODEL))
const report = {
  at: new Date().toISOString(), data: 'synthetic, deterministic (seed 20261217); 40 series of 52 weeks per shape; NOT real sales',
  method: 'rolling origin: each week is forecast from the weeks before it only; the assistant forecast (average of the last 13 weeks) against "same as last week" and "average of the last 4 weeks"',
  metrics: 'MAE (units a week), bias (forecast minus actual, positive = too high), WAPE (sum of absolute errors / sum of actuals)',
  interval_coverage: 'not applicable: the outlook gives a point forecast and a stated lower/upper band built from the same history, not a calibrated prediction interval, so no interval coverage claim is made',
  shapes: out, short_history: { series: short.series, used: short.used, skipped_short: short.skipped_short, points: short.points }, flat_check: flat,
  _unused: [LAST_FOUR.length, LAST_WEEK.length],
}
delete (report as { _unused?: unknown })._unused
writeFileSync(new URL('../../AI_AUDIT/EVIDENCE/backtest-results.json', import.meta.url), JSON.stringify(report, null, 2))
for (const r of out) console.log(`${r.shape.padEnd(54)} model MAE ${r.model.mae} WAPE ${r.model.wape} bias ${r.model.bias} | last week MAE ${r.last_week.mae} | last 4 MAE ${r.last_four.mae} | beats both: ${r.beats_baselines}`)
console.log('short history:', JSON.stringify(report.short_history), 'flat:', JSON.stringify(flat))
