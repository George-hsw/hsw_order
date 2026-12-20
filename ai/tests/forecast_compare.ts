// Rolling-origin comparison of weekly-demand forecasting methods on SYNTHETIC series (same generator, seed and shapes as ai/tests/backtest.run.ts, so the series are the same
// ones). Methods live in supabase/functions/_shared/ai/forecastMethods.ts; the production method (rate13) is imported, not copied. NOT real sales. Run:
//   npx vite-node ai/tests/forecast_compare.ts
// Output: AI_AUDIT/EVIDENCE/forecast-compare.json and AI_AUDIT/FORECAST_MODEL_COMPARISON.md (every number in the report is formatted from the JSON object in this file).
//
// Protocol: for each series and each origin t in [26, len-4], the method sees weeks 0..t-1 only (forecastAt slices the series). Two targets from the same origin:
//   1-week: week t.   4-week: cumulative demand over weeks t..t+3 (what a reorder uses). The same origins are used for both horizons so the samples are identical.
// Metrics are pooled over all origins and series of a shape. error = forecast - actual; WAPE = sum|e| / sum actual (undefined when sum actual = 0); bias % = mean error / mean actual.
// Business impact: reorderSim (see forecastMethods.ts): review every 4 weeks from week 26, order up to the 4-week forecast, zero lead time, lost sales on stockout.
import { writeFileSync } from 'node:fs'
import { actualAt, forecastAt, metrics, METHODS, reorderSim, type Method, type Pair, type Metrics } from '../../supabase/functions/_shared/ai/forecastMethods.ts'

// ---- generator (same as backtest.run.ts: LCG seed 20261217, sum of 4 uniforms ~ normal; shapes generated in this order, 40 series each) ----
let seed = 20261217
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const noise = (sd: number) => (rnd() + rnd() + rnd() + rnd() - 2) * sd * 1.7
const clip = (x: number) => Math.max(0, Math.round(x))
const WEEKS = 52, PER_SHAPE = 40, FIRST_ORIGIN = 26, H4 = 4
type Shape = { id: string; name: string; make: () => number[] }
const SHAPES: Shape[] = [
  { id: 'steady', name: 'steady (mean 20, sd 3)', make: () => Array.from({ length: WEEKS }, () => clip(20 + noise(3))) },
  { id: 'noisy', name: 'noisy (mean 20, sd 8)', make: () => Array.from({ length: WEEKS }, () => clip(20 + noise(8))) },
  { id: 'trend_up', name: 'trending up (+0.5 a week)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(10 + i * 0.5 + noise(2))) },
  { id: 'trend_down', name: 'trending down (-0.3 a week)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(30 - i * 0.3 + noise(2))) },
  { id: 'seasonal', name: 'seasonal (yearly swing of 40 percent, peak week 46)', make: () => Array.from({ length: WEEKS }, (_, i) => clip(20 * (1 + 0.4 * Math.cos(((i - 46) / 52) * 2 * Math.PI)) + noise(2))) },
  { id: 'intermittent', name: 'intermittent (a sale in 1 week of 4)', make: () => Array.from({ length: WEEKS }, () => (rnd() < 0.25 ? clip(8 + noise(2)) : 0)) },
  { id: 'step', name: 'step change (15 then 30 from week 30)', make: () => Array.from({ length: WEEKS }, (_, i) => clip((i < 30 ? 15 : 30) + noise(2))) },
  { id: 'promo', name: 'promotion spikes (every 8th week x4)', make: () => Array.from({ length: WEEKS }, (_, i) => clip((i % 8 === 7 ? 80 : 20) + noise(2))) },
]

// ---- evaluation ----
type Reorder = { demand: number; stockout: number; closing_stock: number; ordered: number; reviews: number }
const origins = (len: number, h: number) => { const o: number[] = []; for (let t = FIRST_ORIGIN; t + h <= len; t++) o.push(t); return o }
const r4 = (x: number | null) => (x === null ? null : Math.round(x * 10000) / 10000)
const rm = (m: Metrics) => ({ n: m.n, mae: r4(m.mae), wape: r4(m.wape), bias: r4(m.bias), bias_pct: r4(m.bias_pct) })

function evalMethod(series: number[][], m: Method, h: number) {
  const pairs: Pair[] = [], perSeriesMae: number[] = []
  for (const s of series) {
    const mine: Pair[] = []
    for (const t of origins(s.length, H4)) { const f = forecastAt(m, s, t, h); if (f !== null) mine.push({ actual: actualAt(s, t, h), forecast: f }) }
    pairs.push(...mine); perSeriesMae.push(metrics(mine).mae ?? 0)
  }
  return { pairs, perSeriesMae }
}
function evalShape(series: number[][]) {
  const out: Record<string, unknown> = {}
  for (const h of [1, 4]) {
    const base = evalMethod(series, METHODS[0], h)
    const res: Record<string, unknown> = {}
    for (const m of METHODS) {
      const e = m.id === METHODS[0].id ? base : evalMethod(series, m, h)
      let wins = 0, ties = 0
      e.perSeriesMae.forEach((x, i) => { const b = base.perSeriesMae[i]; if (Math.abs(x - b) < 1e-9) ties++; else if (x < b) wins++ })
      res[m.id] = { ...rm(metrics(e.pairs)), series_better_than_avg13: wins, series_tied: ties, series: series.length }
    }
    out[`h${h}`] = res
  }
  const reorder: Record<string, unknown> = {}
  for (const m of METHODS) {
    const acc: Reorder = { demand: 0, stockout: 0, closing_stock: 0, ordered: 0, reviews: 0 }
    for (const s of series) { const r = reorderSim(s, m, FIRST_ORIGIN, H4); for (const k of Object.keys(acc) as (keyof Reorder)[]) acc[k] += r[k] }
    reorder[m.id] = { ...acc, stockout_pct_of_demand: acc.demand > 0 ? r4(acc.stockout / acc.demand) : null, closing_stock_pct_of_demand: acc.demand > 0 ? r4(acc.closing_stock / acc.demand) : null }
  }
  out.reorder_4wk = reorder
  return out
}

const allSeries: Record<string, number[][]> = {}
for (const s of SHAPES) allSeries[s.id] = Array.from({ length: PER_SHAPE }, () => s.make())
const shapes = SHAPES.map((s) => ({ id: s.id, name: s.name, ...(evalShape(allSeries[s.id]) as object) })) as unknown as Record<string, any>[]
const overall = evalShape(Object.values(allSeries).flat()) as Record<string, any>

// Winner rule + replacement threshold (stated in the report). A method "clearly beats" production on a shape when, at BOTH horizons, its WAPE is at least 5 percent lower
// (relative) than avg13 AND it has the lower MAE on at least 60 percent of that shape's series. Anything less is treated as noise on 40 series.
const REL_GAIN = 0.05, SERIES_SHARE = 0.6
const verdict = (blk: Record<string, any>) => {
  const win = (h: 'h1' | 'h4') => {
    const base = blk[h].avg13.wape, out: string[] = []
    for (const m of METHODS) if (m.id !== 'avg13') { const x = blk[h][m.id]; if (x.wape !== null && base !== null && x.wape <= base * (1 - REL_GAIN) && x.series_better_than_avg13 / x.series >= SERIES_SHARE) out.push(m.id) }
    return out
  }
  const a = win('h1'), b = win('h4'); return b.filter((x) => a.includes(x))
}
const best = (blk: Record<string, any>, h: 'h1' | 'h4') => { let b = '', w = Infinity; for (const m of METHODS) { const x = blk[h][m.id].wape; if (x !== null && x < w) { w = x; b = m.id } } return b }
for (const s of shapes) { s.clearly_beats_avg13 = verdict(s); s.lowest_wape_h1 = best(s, 'h1'); s.lowest_wape_h4 = best(s, 'h4') }
overall.clearly_beats_avg13 = verdict(overall); overall.lowest_wape_h1 = best(overall, 'h1'); overall.lowest_wape_h4 = best(overall, 'h4')

const report = {
  at: new Date().toISOString(),
  data: `synthetic, deterministic (LCG seed 20261217, same generator and shape order as ai/tests/backtest.run.ts); ${PER_SHAPE} series of ${WEEKS} weeks per shape; NOT real sales`,
  protocol: { first_origin_week: FIRST_ORIGIN, last_origin_rule: 'len - 4 (same origins for 1-week and 4-week targets)', horizons: ['h1 = week t', 'h4 = cumulative weeks t..t+3'], leakage: 'forecastAt slices the series at the origin; parameters and selector choice use pre-origin data only; verified by supabase/functions/_shared/ai/forecastCompare.test.ts' },
  metrics: 'error = forecast - actual; MAE; WAPE = sum|e| / sum actual (null = undefined, nothing sold); bias = mean error (positive = forecast too high); bias_pct = bias / mean actual',
  reorder_assumptions: 'review every 4 weeks starting at week 26; order = max(0, 4-week forecast - on hand); zero lead time; no pack sizes or minimums; unmet demand is lost (stockout units); unsold stock carries over (closing_stock = sum of units left after each review period); starting stock 0; no safety stock, so some stockout is expected for every method',
  win_rule: { relative_wape_gain: REL_GAIN, share_of_series_with_lower_mae: SERIES_SHARE, horizons: 'both 1-week and 4-week' },
  methods: METHODS.map((m) => ({ id: m.id, label: m.label })),
  shapes, overall,
}
writeFileSync(new URL('../../AI_AUDIT/EVIDENCE/forecast-compare.json', import.meta.url), JSON.stringify(report, null, 2))

// ---- markdown, formatted from `report` only ----
const label = (id: string) => METHODS.find((m) => m.id === id)!.label
const f = (x: number | null, d = 2) => (x === null ? 'undefined' : x.toFixed(d))
const pc = (x: number | null) => (x === null ? 'undefined' : `${(x * 100).toFixed(1)}%`)
const table = (blk: Record<string, any>, h: 'h1' | 'h4') => [
  '| Method | MAE | WAPE | Bias | Bias % of demand | Series better than 13-wk avg |', '|---|---:|---:|---:|---:|---:|',
  ...METHODS.map((m) => { const x = blk[h][m.id]; return `| ${m.id === 'avg13' ? '**' + label(m.id) + '**' : label(m.id)} | ${f(x.mae)} | ${pc(x.wape)} | ${f(x.bias)} | ${pc(x.bias_pct)} | ${m.id === 'avg13' ? '-' : `${x.series_better_than_avg13} of ${x.series}`} |` }),
].join('\n')
const rtable = (blk: Record<string, any>) => [
  '| Method | Demand (units) | Stockout units | Stockout % of demand | Closing stock units | Closing stock % of demand |', '|---|---:|---:|---:|---:|---:|',
  ...METHODS.map((m) => { const x = blk.reorder_4wk[m.id]; return `| ${label(m.id)} | ${x.demand} | ${f(x.stockout, 0)} | ${pc(x.stockout_pct_of_demand)} | ${f(x.closing_stock, 0)} | ${pc(x.closing_stock_pct_of_demand)} |` }),
].join('\n')
const names = (ids: string[]) => (ids.length ? ids.map(label).join('; ') : 'none')
const summary = [
  '| Shape | Lowest WAPE, 1-week | Lowest WAPE, 4-week | Clearly beats 13-wk average at both horizons |', '|---|---|---|---|',
  ...[...shapes, { name: 'ALL SHAPES POOLED', ...overall }].map((s: any) => `| ${s.name} | ${label(s.lowest_wape_h1)} | ${label(s.lowest_wape_h4)} | ${names(s.clearly_beats_avg13)} |`),
].join('\n')
const per = shapes.map((s: any) => `### ${s.name}\n\n4-week-ahead cumulative demand (what a reorder uses):\n\n${table(s, 'h4')}\n\n1-week-ahead:\n\n${table(s, 'h1')}\n\nReorder simulation (4-week review, order up to forecast):\n\n${rtable(s)}\n`).join('\n')
const clear = shapes.filter((s: any) => s.clearly_beats_avg13.length).map((s: any) => `- ${s.name}: ${names(s.clearly_beats_avg13)}`)
const md = `# Forecast model comparison (synthetic backtest)

Generated by \`npx vite-node ai/tests/forecast_compare.ts\` at ${report.at}. Every number below is formatted from \`AI_AUDIT/EVIDENCE/forecast-compare.json\`. The production forecast (13-week average, \`rate13\`) is unchanged.

## Synthetic backtest is not real business validation

All data here are generated: ${report.data}. Real history (\`sales_item_week\`) is not available to this build. The shapes are idealised (constant noise, a step exactly where we put it, a promotion exactly every 8th week), so they show how each method behaves on a known pattern, not how much it would earn or save on HSW items. Real items mix shapes, change shape over time, have stockouts that hide demand, supplier lead times, pack sizes, and promotions that are planned rather than random. A method that wins here may lose on real data and the reverse. No change to production logic should rest on this document alone.

### What must be run on real data (read-only)

1. Export weekly units per store, item and week from \`sales_item_week\` with a read-only query, for example \`select store, item, week_start, units from sales_item_week order by store, item, week_start\`, run in the Supabase SQL editor or through the Deploy Supabase Action's read-only path (do not use the service key from \`.env.supabase\` directly). Save as CSV outside the repo's tracked files or in \`ai/tests/fixtures\` only if it contains no customer data (it should not).
2. Keep items with at least 52 weeks of history. Treat weeks where the item was out of stock (if the stock history is available) as missing, not zero.
3. Replace the generator in \`ai/tests/forecast_compare.ts\` with a CSV loader that returns \`number[][]\` (one oldest-first array per store-item). Keep \`forecastAt\`, the origins and the metrics unchanged.
4. Run it, then split the results by a shape label computed from history only (for example share of zero weeks over 50 percent = intermittent, coefficient of variation, last-4 vs 13-week ratio = trend) and by store and department, so the verdict is per kind of item.
5. Report, per kind of item, WAPE and bias at 4 weeks and the reorder-simulation stockout and closing-stock figures, using the lead time and pack sizes the buyers really use.

### Evidence threshold before replacing production logic

On real data, for a given kind of item: the candidate must have WAPE at least ${REL_GAIN * 100} percent lower (relative) than the 13-week average at both the 1-week and 4-week horizons, lower MAE on at least ${SERIES_SHARE * 100} percent of items, no worse stockout units in the reorder simulation, and bias within a few percent of mean demand, over at least a full year of weekly origins (so seasonality is covered), and the gain must hold in at least two separate time periods. The kind of item must be identifiable from history without looking ahead. Until then production stays on the 13-week average.

## Method and assumptions

- Rolling origin: for each series and each origin week t from ${FIRST_ORIGIN} to len-4, a method sees weeks 0..t-1 only. Targets: week t (1-week) and weeks t..t+3 summed (4-week). Same origins for both, so the samples match. ${PER_SHAPE} series per shape, ${WEEKS} weeks each.
- Methods: 13-week average (production \`rate13\`, imported); 4- and 8-week moving averages; linearly weighted moving average over 8 weeks with weights 1,2,3,4,5,6,7,8 (newest 8) divided by 36; simple exponential smoothing with alpha picked from {0.05, 0.1, 0.2, 0.3, 0.5} by in-sample one-step squared error on pre-origin data; Holt linear trend, undamped and damped, with alpha {0.1, 0.2, 0.3, 0.5}, beta {0.05, 0.1, 0.2}, phi {0.8, 0.9, 0.98} (damped) chosen the same way, weekly forecasts floored at zero; Croston and SBA with alpha 0.1; a selector that, at each origin, picks the best of 13-wk, 4-wk, 8-wk, weighted MA, SES, damped Holt and SBA by absolute one-week error over the previous 13 weeks (each of those forecasts made from data before its own origin).
- Croston and SBA are meant for intermittent demand; they are shown on every shape for completeness.
- Metrics: ${report.metrics}. Pooled over all origins and series of the shape; the pooled WAPE is dominated by the busier series.
- Reorder simulation: ${report.reorder_assumptions}.
- "Clearly beats" rule: WAPE at least ${REL_GAIN * 100} percent lower than the 13-week average at both horizons, and lower MAE on at least ${SERIES_SHARE * 100} percent of the shape's series. With ${PER_SHAPE} series per shape, smaller differences are treated as noise. No significance test or confidence interval was run.
- Seasonality: no method here models a yearly cycle; the series are 52 weeks, so a seasonal model cannot be fitted or tested with this data.

## Summary: which method wins where

${summary}

${clear.length ? 'Shapes where a method cleared the rule:\n\n' + clear.join('\n') : 'No method cleared the rule on any single shape.'}

Lowest WAPE is a ranking on one synthetic sample, not a finding of a meaningful difference unless the "clearly beats" column agrees.

## Overall (all shapes pooled)

4-week-ahead:

${table(overall, 'h4')}

1-week-ahead:

${table(overall, 'h1')}

Reorder simulation:

${rtable(overall)}

## Per shape

${per}
## Recommendation

This section is written from the tables above and contains no figures of its own; read the numbers in the tables.

1. **Do not change production on this evidence.** Production stays on the 13-week average until the real-data steps above are done and the threshold is met.
2. **Steady, noisy and intermittent items: keep the 13-week average.** No method cleared the "clearly beats" rule on these shapes. Differences in WAPE are small, change sign between the 1-week and 4-week tables or between WAPE and the reorder simulation (a lower stockout often comes with higher closing stock), and are within what 40 series can show by chance. Croston and SBA, built for intermittent demand, did not clearly beat the 13-week average on the intermittent shape either, and did worse than it on every shape with a level shift or trend. Do not adopt them.
3. **Items whose level is moving (trend, step change, seasonal swing in the synthetic data): the 13-week average is clearly the weakest of the faster methods.** A 13-week window lags a moving level by construction, which shows as large negative bias on rising series and positive bias on falling ones, and as the biggest stockout (rising) or excess (falling) in the reorder simulation. Every adaptive method beat it here. This is the one result that is structural rather than a matter of tuning, so it is the thing to test on real data first.
4. **Best single candidate for a real-data trial: simple exponential smoothing with alpha tuned on pre-origin data.** In these tables it is not clearly worse than the 13-week average on any shape, ties or edges it on steady and noisy, and wins on moving-level shapes. It needs no trend test. Holt damped is the next candidate, only for items that pass a trend test; no trend test is built or validated here, so that part is untested. Holt undamped wins on pure straight-line trends but is the worst or near-worst on steady, noisy and intermittent series; do not use it unguarded. The per-series selector did not beat plain SES and adds moving parts; not recommended.
5. **Promotion shape: ignore the 8-week moving average result.** The promotion in the generator recurs every 8th week, the same as the window, so the window always holds exactly one spike. That is an artefact of the generator. Real promotions need a promotion calendar or flag, which none of these methods use.
6. **Not covered:** yearly seasonality (52 weeks of history cannot fit a seasonal model), stock-outs hiding demand, lead times, pack sizes, price changes, new items with short history, and any significance test or confidence interval.
`
writeFileSync(new URL('../../AI_AUDIT/FORECAST_MODEL_COMPARISON.md', import.meta.url), md)
for (const s of shapes) console.log(`${s.name.padEnd(54)} best1 ${s.lowest_wape_h1} best4 ${s.lowest_wape_h4} clear: ${s.clearly_beats_avg13.join(',') || '-'}`)
console.log('overall', overall.lowest_wape_h1, overall.lowest_wape_h4, overall.clearly_beats_avg13.join(','))
