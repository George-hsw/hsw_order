import { describe, expect, it } from 'vitest'
import { LAST_WEEK, MODEL, backtest, rolling, score } from './backtest.ts'

describe('rolling backtest', () => {
  it('the forecaster only ever sees weeks before the one it is predicting (no leakage)', () => {
    const seen: number[][] = []
    rolling([1, 2, 3, 4, 5, 6, 7], (past) => { seen.push([...past]); return 0 })
    expect(seen.map((p) => p.length)).toEqual([4, 5, 6]) // origins at weeks 5, 6, 7 (index 4..6), each with only earlier history
    expect(seen[0]).toEqual([1, 2, 3, 4]); expect(seen[2]).toEqual([1, 2, 3, 4, 5, 6])
  })
  it('a future spike cannot improve an earlier forecast: changing later weeks leaves earlier forecasts identical', () => {
    const a = rolling([5, 5, 5, 5, 5, 5, 5, 5], MODEL).map((p) => p.forecast)
    const b = rolling([5, 5, 5, 5, 5, 5, 5, 500], MODEL).map((p) => p.forecast)
    expect(b.slice(0, -1)).toEqual(a.slice(0, -1))
  })
  it('MAE, bias and WAPE are exact on a worked example', () => {
    // forecast 10, 10, 10 against sold 8, 10, 14: errors +2, 0, -4 -> MAE 2, bias -0.667, WAPE 6/32
    const s = score([{ actual: 8, forecast: 10 }, { actual: 10, forecast: 10 }, { actual: 14, forecast: 10 }])
    expect(s).toEqual({ n: 3, mae: 2, bias: -0.667, wape: 0.188 })
  })
  it('WAPE is null (not zero, not a division) when nothing was sold; an empty set scores nothing', () => {
    expect(score([{ actual: 0, forecast: 3 }]).wape).toBeNull()
    expect(score([])).toEqual({ n: 0, mae: 0, bias: 0, wape: null })
  })
  it('a steady series: the 13-week average is exact, and it is called better only if it beats both baselines', () => {
    const steady = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10]
    const r = backtest([steady])
    expect(r.model.mae).toBe(0); expect(r.model.wape).toBe(0); expect(r.beats_baselines).toBe(false) // a tie with a baseline is not "better"
  })
  it('on a noisy flat series the average beats "same as last week"', () => {
    const noisy = [10, 14, 6, 12, 8, 13, 7, 11, 9, 14, 6, 12, 8, 13, 7, 10]
    const r = backtest([noisy])
    expect(r.model.wape!).toBeLessThan(r.last_week.wape!)
    // 'better' needs both baselines beaten: a 4-week mean is strong on a flat series, so the verdict follows the numbers rather than assuming
    expect(r.beats_baselines).toBe(r.model.wape! < r.last_four.wape!)
  })
  it('on a trending series the average LOSES to last week, and says so (bias shows it lags)', () => {
    const rising = Array.from({ length: 16 }, (_, i) => 10 + i * 5)
    const r = backtest([rising])
    expect(r.beats_baselines).toBe(false); expect(r.model.bias).toBeLessThan(0)
  })
  it('history coverage: series with too few weeks are counted as skipped, never silently dropped', () => {
    const r = backtest([[1, 2, 3], [5, 6, 5, 6, 5, 6, 5, 6], []])
    expect(r).toMatchObject({ series: 3, used: 1, skipped_short: 2 })
    expect(r.points).toBe(4)
  })
  it('negative and non-numeric weeks are treated as zero, never as a forecast input', () => {
    expect(rolling([1, -3, NaN as unknown as number, 2, 4], LAST_WEEK).map((p) => p.forecast)).toEqual([2])
  })
  it('no series at all makes no claim', () => {
    expect(backtest([]).beats_baselines).toBeNull()
  })
})
