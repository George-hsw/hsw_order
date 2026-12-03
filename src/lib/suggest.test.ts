import { describe, expect, it } from 'vitest'
import { DEMAND, demandOf, holdFills, holdQty, pushQty, suggestLine, type SuggestIn } from './suggest'

const flat = (n: number, v: number) => Array(n).fill(v)
const base = (over: Partial<SuggestIn> = {}): SuggestIn => ({ series: flat(13, 6), storeUnits: flat(13, 1000), inventory: 0, onOrder: 0, transferIn: 0, inOrder: 0, waiting: 0, moq: 1, weeks: 4, ...over })

describe('demand', () => {
  it('a steady seller is its own rate', () => {
    const d = demandOf(flat(13, 6), flat(13, 1000))
    expect(d.rate).toBeCloseTo(6)
    expect(d.trend).toBe(1)
  })
  it('lately counts more than the long view (60 / 40)', () => {
    const series = [...flat(8, 2), ...flat(5, 10)] // 13 weeks: 2 a week, then 10 a week for the last 5
    const d = demandOf(series, flat(13, 1000))
    expect(d.recent).toBe(10)
    expect(d.long).toBeCloseTo((8 * 2 + 5 * 10) / 13, 5)
    expect(d.rate).toBeCloseTo(0.6 * 10 + 0.4 * d.long, 5)
  })
  it('one big week cannot drive the order', () => {
    const spiky = [...flat(12, 1), 60]
    const capped = demandOf(spiky, flat(13, 1000)).rate
    const mean = spiky.reduce((a, b) => a + b, 0) / 13
    expect(capped).toBeLessThan(mean) // 60 is held to 2.5 times the item's average week (13.8), not left at 60
    const ceiling = Math.max(DEMAND.capK * mean, DEMAND.capFloor)
    expect(capped).toBeCloseTo(0.6 * ((4 * 1 + ceiling) / 5) + 0.4 * ((12 + ceiling) / 13), 5)
  })
  it('a store that is slowing down lowers every item, within limits', () => {
    const store = [...flat(9, 1000), ...flat(4, 700)]
    expect(demandOf(flat(13, 6), store).trend).toBeLessThan(1)
    expect(demandOf(flat(13, 6), [...flat(9, 1000), ...flat(4, 10)]).trend).toBe(DEMAND.trendMin)
    expect(demandOf(flat(13, 6), [...flat(9, 100), ...flat(4, 5000)]).trend).toBe(DEMAND.trendMax)
  })
})

describe('a suggested line', () => {
  it('orders what brings stock up to the weeks it should hold, in multiples of the MOQ', () => {
    const s = suggestLine(base({ inventory: 5, onOrder: 3, moq: 6 })) // needs 24, has 8, short 16, so 18
    expect([s.need, s.qty, s.fill, s.hold]).toEqual([16, 18, true, null])
    expect(s.why).toContain('Order 18 (nearest MOQ of 6)')
  })
  it('rounds to the nearest MOQ, halves up, but always at least one MOQ', () => {
    // 6 a week for 4 weeks is 24; with 8 in hand it is short 16
    expect(suggestLine(base({ inventory: 8, moq: 12 })).qty).toBe(12) // 16 is nearer 12 than 24
    expect(suggestLine(base({ inventory: 6, moq: 12 })).qty).toBe(24) // 18 is half way, so up
    expect(suggestLine(base({ inventory: 2, moq: 48 })).qty).toBe(48) // 22 rounds to none, but one MOQ is the least
  })
  it('waits while an item still has at least half its target, then tops it up in full', () => {
    // target 24 (6 a week, 4 weeks)
    const plenty = suggestLine(base({ inventory: 12 })) // exactly half: not yet
    expect([plenty.qty, plenty.need]).toEqual([0, 12])
    expect(plenty.why).toContain('waits for a later order')
    expect(suggestLine(base({ inventory: 11 })).qty).toBe(13) // under half: back up to 24
    expect(suggestLine(base({ inventory: 5, onOrder: 7 })).qty).toBe(0) // what is coming counts
  })
  it('sets customers aside first, and never rounds below what they are waiting for', () => {
    expect(suggestLine(base({ inventory: 14, waiting: 4 })).qty).toBe(14) // 10 left for the shelf is under half of 24
    expect(suggestLine(base({ series: flat(13, 0), waiting: 5, moq: 4 })).qty).toBe(8) // 5 for customers needs two packs of 4
  })
  it('counts what is already in this order, and what customers are waiting for', () => {
    expect(suggestLine(base({ inOrder: 24 })).qty).toBe(0)
    expect(suggestLine(base({ waiting: 5 })).qty).toBe(29) // 24 to hold + 5 for customers
  })
  it('orders nothing when stock already covers it', () => {
    const s = suggestLine(base({ inventory: 100 }))
    expect(s.qty).toBe(0)
    expect(s.why).toContain('Nothing needed')
  })
  it('leaves an oversized MOQ for the person: shown, never filled in', () => {
    const s = suggestLine(base({ series: flat(13, 1), moq: 100 })) // one MOQ lasts ~100 weeks of 1 a week
    expect(s.qty).toBe(100)
    expect([s.fill, s.hold]).toEqual([false, 'moq'])
    expect(s.why).toContain('your call')
  })
  it('a slow seller is suggested only when it is out of stock and has really sold', () => {
    const slow = [...flat(11, 0), 1, 1]
    expect(suggestLine(base({ series: slow, inventory: 0 })).qty).toBe(1)
    expect(suggestLine(base({ series: slow, inventory: 2 })).qty).toBe(0)
    expect(suggestLine(base({ series: flat(13, 0), inventory: 0 })).qty).toBe(0) // never sold
    expect(suggestLine(base({ series: [...flat(12, 0), 1], inventory: 0 })).qty).toBe(0) // once is not a pattern
  })
  it('says plainly what is in stock, sold and on order, and a covered item needs nothing', () => {
    const s = suggestLine(base({ inventory: 3, onOrder: 40 }))
    expect(s.brief).toContain('In stock 3')
    expect(s.brief).toContain('on order 40')
    expect(s.why).toContain('40 on a purchase order')
    expect(s.qty).toBe(0)
  })
  it('a customer order for an item that does not sell is still ordered', () => {
    expect(suggestLine(base({ series: flat(13, 0), waiting: 3 })).qty).toBe(3)
  })
  it('never suggests a negative quantity, and shows its working', () => {
    const s = suggestLine(base({ inventory: -4 }))
    expect(s.qty).toBeGreaterThanOrEqual(0)
    expect(s.why).toMatch(/^In stock 0, sold \d+ in the last 13 weeks, on order 0/)
  })
})

describe('what operations asks for', () => {
  it('a hold orders up to the minimum, counting everything already coming, in whole MOQs', () => {
    expect(holdQty(6, 2, 1)).toBe(4)
    expect(holdQty(6, 2, 6)).toBe(6)
    expect(holdQty(6, 6, 1)).toBe(0)
    expect(holdQty(6, 9, 1)).toBe(0)
    expect(holdQty(6, -3, 1)).toBe(6)
  })
  it('a new order starts with held items below their minimum, at the smallest MOQ multiple that reaches it', () => {
    const minOf = new Map([['A', 3], ['B', 3], ['C', 10], ['D', 3], ['E', 3]])
    expect(holdFills([
      { code: 'A', have: 1, moq: 1 }, // hold 3, on hand 1, MOQ 1: 2
      { code: 'B', have: 1, moq: 6 }, // hold 3, on hand 1, MOQ 6: 6
      { code: 'C', have: 2, moq: 6 }, // hold 10, on hand 2, MOQ 6: 12, as 6 would only reach 8
      { code: 'D', have: 3, moq: 1 }, // at the minimum: not added
      { code: 'E', have: 5, moq: 1 }, // above it: not added
      { code: 'F', have: 0, moq: 1 }, // not held: not added
    ], minOf)).toEqual([{ code: 'A', qty: 2 }, { code: 'B', qty: 6 }, { code: 'C', qty: 12 }])
  })
  it('a push stops showing once it is ordered; stock on the shelf does not count', () => {
    expect(pushQty(10, 0)).toBe(10)
    expect(pushQty(10, 4)).toBe(6)
    expect(pushQty(10, 10)).toBe(0)
  })
})

describe('the working shows whole numbers only', () => {
  it('has no decimals in the brief or the why, whatever the sales', () => {
    for (const series of [flat(13, 1), [...flat(12, 0), 5], flat(13, 6), [...flat(8, 2), ...flat(5, 0)]]) {
      for (const weeks of [1, 4, 6]) {
        const s = suggestLine(base({ series, weeks, inventory: 1, moq: 3, storeUnits: [...flat(9, 1000), ...flat(4, 500)] }))
        expect(s.brief).not.toMatch(/\d\.\d/)
        expect(s.why).not.toMatch(/\d\.\d/)
      }
    }
  })
})

describe('safety stock', () => {
  const uneven = [0, 0, 8, 0, 0, 7, 0, 0, 9, 0, 0, 8, 0] // sells about 2.5 a week, in lumps
  const steady = Array(13).fill(2.5)
  const inp = (series: number[], over: Partial<SuggestIn> = {}): SuggestIn => ({ series, storeUnits: Array(13).fill(1000), inventory: 0, onOrder: 0, transferIn: 0, inOrder: 0, waiting: 0, moq: 1, weeks: 4, ...over })
  it('z = 0, or not given, changes nothing', () => {
    expect(suggestLine(inp(uneven)).buffer).toBe(0)
    expect(suggestLine(inp(uneven, { safetyZ: 0 })).qty).toBe(suggestLine(inp(uneven)).qty)
  })
  it('an uneven seller gets a buffer, a steady one does not', () => {
    const lumpy = suggestLine(inp(uneven, { safetyZ: 1.04 })), flat = suggestLine(inp(steady, { safetyZ: 1.04 }))
    expect(lumpy.buffer).toBeGreaterThan(0); expect(lumpy.qty).toBeGreaterThan(suggestLine(inp(uneven)).qty)
    expect(flat.buffer).toBe(0)
    expect(lumpy.why).toContain('spare because its sales are uneven')
  })
  it('never adds more than half of rate x cover, and a higher z never gives a smaller buffer', () => {
    const a = suggestLine(inp(uneven, { safetyZ: 0.84 })), b = suggestLine(inp(uneven, { safetyZ: 1.64 })), huge = suggestLine(inp(uneven, { safetyZ: 3 }))
    expect(b.buffer).toBeGreaterThanOrEqual(a.buffer)
    expect(huge.buffer).toBeLessThanOrEqual(0.5 * huge.rate * 4 + 1e-9)
  })
  it('no buffer for a slow seller or with under 8 weeks of sales', () => {
    expect(suggestLine(inp([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3], { safetyZ: 1.64 })).buffer).toBe(0) // slow
    expect(suggestLine(inp([0, 9, 0, 9, 0, 9, 0], { safetyZ: 1.64 })).buffer).toBe(0) // 7 weeks
  })
  it('gives the same quantities as the database (ai/tests/rls.sql): over 12 weeks, 51 with no buffer, 62 with z = 1.04, 63 with z = 3', () => {
    const lumpy = [0, 0, 8, 0, 0, 7, 0, 0, 9, 0, 0, 8, 0], tot = lumpy.map((x) => x + 2.5)
    const qty = (series: number[], z: number) => suggestLine(inp(series, { storeUnits: tot, safetyZ: z, weeks: 12 })).qty
    for (const [z, want] of [[0, 51], [1.04, 62], [3, 63]] as const) expect(qty(lumpy, z) + qty(Array(13).fill(2.5), z)).toBe(want)
  })
})
