// Leakage and metric-formula tests for the forecast comparison. (Lives here, not in ai/tests, because vite.config.ts only collects tests under src/, scripts/ and supabase/.)
import { describe, expect, it } from 'vitest'
import { actualAt, forecastAt, METHODS, metrics, reorderSim, selectorPick } from './forecastMethods.ts'

let seed = 12345
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const series = (n: number, kind: 'level' | 'sparse' | 'trend') => Array.from({ length: n }, (_, i) => kind === 'sparse' ? (rnd() < 0.3 ? Math.round(5 + rnd() * 5) : 0) : Math.round(20 + (kind === 'trend' ? i * 0.5 : 0) + rnd() * 10))

describe('no future leakage', () => {
  it('every method (and the selector) gives the same forecast at origin t when all values from t onward are changed', () => {
    for (const kind of ['level', 'sparse', 'trend'] as const) for (let rep = 0; rep < 4; rep++) {
      const s = series(52, kind)
      for (const t of [8, 20, 26, 33, 48]) for (const m of METHODS) for (const h of [1, 4]) {
        const before = forecastAt(m, s, t, h)
        const altered = s.map((q, i) => (i >= t ? Math.round(rnd() * 500) : q))
        const trunc = s.slice(0, t) // and a series that does not even contain the future
        expect(forecastAt(m, altered, t, h), `${m.id} ${kind} t=${t} h=${h}`).toBe(before)
        expect(m.fn(trunc, h), `${m.id} direct ${kind} t=${t}`).toBe(before)
      }
    }
  })
  it('does change when a value BEFORE the origin changes (the test can fail)', () => {
    const s = series(52, 'level'), s2 = s.map((q, i) => (i === 29 ? q + 100 : q))
    for (const m of METHODS) expect(forecastAt(m, s2, 30, 4), m.id).not.toBe(forecastAt(m, s, 30, 4))
  })
  it('selector choice depends only on pre-origin data', () => {
    const s = series(52, 'trend')
    expect(selectorPick(s.slice(0, 30))).toBe(selectorPick(s.slice(0, 30).concat([]))) // same input, same pick
    const t = 30, future = s.map((q, i) => (i >= t ? 9999 : q))
    expect(selectorPick(future.slice(0, t))).toBe(selectorPick(s.slice(0, t)))
  })
  it('the actual for an origin is only weeks t..t+h-1', () => { expect(actualAt([1, 2, 3, 4, 5, 6], 2, 3)).toBe(3 + 4 + 5) })
})

describe('metric formulas against hand-computed examples', () => {
  // pairs (actual, forecast): (10,12) e=+2, (20,15) e=-5, (0,3) e=+3. sum|e|=10, sum actual=30, mean e = 0/3 = 0, MAE = 10/3, mean actual = 10
  it('MAE, WAPE, bias', () => {
    const m = metrics([{ actual: 10, forecast: 12 }, { actual: 20, forecast: 15 }, { actual: 0, forecast: 3 }])
    expect(m.n).toBe(3); expect(m.mae).toBeCloseTo(10 / 3, 10); expect(m.wape).toBeCloseTo(10 / 30, 10); expect(m.bias).toBeCloseTo(0, 10); expect(m.bias_pct).toBeCloseTo(0, 10)
  })
  it('signed bias and bias percent: forecasts all 2 too high on mean demand 10', () => {
    const m = metrics([{ actual: 8, forecast: 10 }, { actual: 12, forecast: 14 }])
    expect(m.bias).toBe(2); expect(m.bias_pct).toBeCloseTo(0.2, 10); expect(m.wape).toBeCloseTo(4 / 20, 10)
  })
  it('WAPE and bias percent are undefined (null) when nothing was sold; MAE is still defined', () => {
    const m = metrics([{ actual: 0, forecast: 2 }, { actual: 0, forecast: 0 }])
    expect(m.wape).toBeNull(); expect(m.bias_pct).toBeNull(); expect(m.mae).toBe(1); expect(m.bias).toBe(1)
  })
  it('13-week average is the production rate13 and 4-week target is the cumulative rate', () => {
    const s = Array.from({ length: 30 }, () => 10)
    expect(forecastAt(METHODS.find((m) => m.id === 'avg13')!, s, 20, 4)).toBe(40)
  })
  it('weighted MA: weights 1..8 over [1..8] = (1*1+2*2+..+8*8)/36', () => {
    const s = [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]
    expect(forecastAt(METHODS.find((m) => m.id === 'wma8')!, s, 12, 1)).toBeCloseTo(204 / 36, 10)
  })
  it('Croston on a hand-worked series: demand 4 every 2nd week gives size 4 / interval 2; SBA is 0.95 of it', () => {
    const s = [0, 4, 0, 4, 0, 4, 0, 4, 0, 4], c = METHODS.find((m) => m.id === 'croston')!, b = METHODS.find((m) => m.id === 'sba')!
    expect(forecastAt(c, s, 10, 1)).toBeCloseTo(2, 10); expect(forecastAt(b, s, 10, 1)).toBeCloseTo(1.9, 10)
  })
  it('reorder simulation by hand: forecast 10 a week (flat series of 10), demand then jumps', () => {
    const flat10 = METHODS.find((m) => m.id === 'avg13')!
    // reviews at t=0? avg13 needs 4 weeks, so start at 4: weeks 4-7 demand 10 each = 40, forecast 40: order 40, sold 40, nothing lost, nothing left.
    expect(reorderSim(Array.from({ length: 8 }, () => 10), flat10, 4, 4)).toEqual({ demand: 40, stockout: 0, closing_stock: 0, ordered: 40, reviews: 1 })
    // history 10 x4, then demand 20 x4: forecast 40, demand 80 -> stockout 40.
    expect(reorderSim([10, 10, 10, 10, 20, 20, 20, 20], flat10, 4, 4)).toEqual({ demand: 80, stockout: 40, closing_stock: 0, ordered: 40, reviews: 1 })
    // history 20 x4 then demand 10 x4: forecast 80, demand 40 -> 40 left over.
    expect(reorderSim([20, 20, 20, 20, 10, 10, 10, 10], flat10, 4, 4)).toEqual({ demand: 40, stockout: 0, closing_stock: 40, ordered: 80, reviews: 1 })
  })
})
