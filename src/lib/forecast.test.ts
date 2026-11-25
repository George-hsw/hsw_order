import { describe, expect, it } from 'vitest'
import { backtest, outlook, pickMethod, projectRate } from './forecast'

const flat = (n: number, q: number) => Array(n).fill(q)

describe('projectRate', () => {
  it('needs at least 4 weeks', () => { expect(projectRate([5, 5, 5], 'rate13')).toBeNull() })
  it('rate13 is the average of the last 13 weeks', () => {
    expect(projectRate([...flat(10, 100), ...flat(13, 10)], 'rate13')).toBe(10)
    expect(projectRate([2, 4, 6, 8], 'rate13')).toBe(5) // fewer than 13: all of them
  })
  it('blend is 60% the last 4 weeks and 40% the last 13: 0.6 x 20 + 0.4 x 11.5', () => {
    const h = [...flat(9, 10), ...flat(4, 20)] // last 13: nine 10s and four 20s = 170 / 13
    expect(projectRate(h, 'blend')).toBeCloseTo(0.6 * 20 + 0.4 * (170 / 13), 10)
  })
  it('treats negative or bad numbers as nothing sold', () => { expect(projectRate([-5, 4, 4, 4], 'rate13')).toBe(3) })
})

describe('backtest', () => {
  it('a steady item is forecast exactly: no error, no bias', () => {
    const b = backtest([flat(20, 6)], 'rate13')
    expect(b.wape).toBe(0); expect(b.bias).toBe(0); expect(b.checks).toBe(9) // origins 8..16
  })
  it('measures error and bias against what sold: 4-week step up from 10 to 20', () => {
    const h = [...flat(8, 10), ...flat(4, 20)]
    const b = backtest([h], 'rate13') // one check: predicts 4 x 10 = 40 against 4 x 20 = 80
    expect(b.checks).toBe(1); expect(b.wape).toBeCloseTo(0.5); expect(b.bias).toBeCloseTo(-0.5)
  })
  it('has nothing to say with too little history or nothing sold', () => {
    expect(backtest([flat(10, 5)], 'rate13').checks).toBe(0)
    expect(backtest([flat(20, 0)], 'rate13').wape).toBeNull()
  })
})

describe('pickMethod', () => {
  it('prefers the blend when sales keep stepping up, and the 13-week average when short bursts would mislead it', () => {
    const rising = Array.from({ length: 26 }, (_, i) => 10 + i * 2)
    expect(pickMethod([rising]).method).toBe('blend')
    const bursts = Array.from({ length: 26 }, (_, i) => ([4, 5, 6, 7, 12, 13, 14, 15, 20, 21, 22, 23].includes(i) ? 30 : 10)) // four-week promotions on a steady 10
    const p = pickMethod([bursts])
    expect(p.method).toBe('rate13'); expect(p.wape).toBeCloseTo(0.319, 3)
  })
  it('falls back to the 13-week average when there is not enough history', () => { expect(pickMethod([flat(6, 3)]).method).toBe('rate13') })
})

describe('outlook', () => {
  it('13 weeks of units, how long stock lasts, and a suggestion in boxes of the MOQ: rate 6, 20 in stock, target 4 weeks, MOQ 6', () => {
    const o = outlook(flat(13, 6), 'rate13', { inventory: 15, qty_on_po: 5 }, 4, 6)!
    expect(o.next13).toBe(78); expect(o.runsOutIn).toBe(3) // 20 / 6 = 3.3 weeks
    expect(o.suggest).toBe(6) // needs 24 - 20 = 4, rounded up to one box of 6
  })
  it('an item that does not sell has no run-out week and nothing to order', () => {
    const o = outlook(flat(13, 0), 'rate13', { inventory: 5, qty_on_po: 0 }, 4, 1)!
    expect(o.runsOutIn).toBeNull(); expect(o.suggest).toBe(0); expect(o.next13).toBe(0)
  })
  it('says nothing with too few weeks', () => { expect(outlook([1, 2], 'rate13', undefined, 4, 1)).toBeNull() })
})
