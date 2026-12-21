# Forecast backtest results

Status: **UNIT TESTED (method) and run on SYNTHETIC history. No real sales history was available to this build, so nothing here says how the forecast performs on the real business.**

## Method
- `supabase/functions/_shared/ai/backtest.ts`, run by `ai/tests/backtest.run.ts` (`npx vite-node ai/tests/backtest.run.ts`). Output: `AI_AUDIT/EVIDENCE/backtest-results.json`.
- Rolling origin: every week of a series is forecast from the weeks before it only. `backtest.test.ts` proves there is no leakage (changing later weeks leaves earlier forecasts identical) and checks MAE, bias and WAPE on a worked example.
- The assistant's forecast (the average of the last 13 weeks, the same `rate13` the outlook and reorder tools use) is set against two baselines: "same as last week" and "average of the last 4 weeks".
- Data: 8 known shapes x 40 series x 52 weeks, from a fixed-seed generator (seed 20261217), so the figures are reproducible.
- Metrics: MAE (units per week), bias (forecast minus actual; positive means too high) and WAPE (sum of absolute errors over sum of actuals).
- Coverage of history: series with too few weeks are counted as skipped, never silently dropped (10 series of 3 weeks: used 0, skipped 10).
- Interval coverage: **not applicable.** The outlook produces a point forecast and a stated range from the same history, not a calibrated prediction interval, so no interval coverage claim is made.

## Results (40 series per shape)
| Shape | Model MAE | Model WAPE | Model bias | Last-week MAE | Last-4-weeks MAE | Beats both baselines |
|---|---|---|---|---|---|---|
| Steady (mean 20, sd 3) | 2.43 | 0.122 | -0.001 | 3.28 | 2.59 | yes |
| Noisy (mean 20, sd 8) | 6.56 | 0.328 | +0.133 | 8.86 | 7.00 | yes |
| Trending up (+0.5 a week) | 3.40 | 0.143 | -3.27 | 2.27 | 2.04 | **no** |
| Trending down (-0.3 a week) | 2.36 | 0.109 | +1.94 | 2.28 | 1.88 | **no** |
| Seasonal (40 percent yearly swing) | 4.18 | 0.213 | -0.45 | 2.37 | 2.31 | **no** |
| Intermittent (a sale in 1 week of 4) | 3.12 | 1.482 | -0.02 | 3.36 | 3.21 | yes |
| Step change (15 then 30) | 3.45 | 0.158 | -2.16 | 2.46 | 2.45 | **no** |
| Promotion spikes (every 8th week x4) | 13.35 | 0.485 | -0.80 | 16.69 | 15.66 | yes |

## What this means
- The 13-week average is best on flat and noisy demand and on spiky demand (it smooths), and is **worse than the simple baselines whenever demand moves**: it lags a trend (bias -3.3 units a week on a rising item, +1.9 on a falling one), a seasonal swing and a step change.
- This matches what the product already says in every reorder answer: "This is a flat estimate ... with no seasonal lift. It is advice only". The tools do not claim more than the method delivers.
- Intermittent items have a WAPE above 1 for every method: an average cannot predict which week a rare sale falls in. Reorder quantities for such items should be read as a rate, not a weekly forecast.
- Limitations: synthetic data; one forecast method; one history length (52 weeks); no holiday calendar, no promotion flags in the data (the data does not mark which sales were promotional), no new-product or returns handling. A real backtest on the live `sales_item_week` history is still to be done and is listed under remaining external checks.
- Not changed: the forecast method. Improving it (trend or seasonality) was not asked for and would need real history to tune and to judge.
