import { describe, expect, it } from 'vitest'
import { fitBudget, fitRestock, toCents } from './budget.ts'

const L = (item_code: string, qty: number, box: number, unit: number | null, save: number | null) => ({ item_code, qty, box, unit_cost_cents: unit, saving_each_cents: save })

describe('fitBudget (integer cents)', () => {
  it('converts dollars to whole cents without drift', () => {
    expect(toCents(19.99)).toBe(1999); expect(toCents(0.1 + 0.2)).toBe(30); expect(toCents(1234.565)).toBe(123457)
  })
  it('never spends more than the budget, to the cent', () => {
    const p = fitBudget([L('A', 100, 1, 333, 33), L('B', 100, 1, 777, 50), L('C', 100, 1, 199, 10)], 100001)
    expect(p.spent_cents).toBeLessThanOrEqual(100001)
    expect(p.spent_cents).toBe(p.chosen.reduce((t, c) => t + c.qty * [333, 777, 199][['A', 'B', 'C'].indexOf(c.item_code)], 0))
    expect(Number.isInteger(p.spent_cents) && Number.isInteger(p.saving_cents)).toBe(true)
  })
  it('best saving per dollar first, and a line that does not fit whole is cut back to whole boxes', () => {
    const p = fitBudget([L('LOW', 50, 1, 1000, 50), L('HIGH', 40, 10, 500, 200)], 15000)
    expect(p.chosen[0]).toMatchObject({ item_code: 'HIGH', qty: 30, cost_cents: 15000, cut_back: true }) // 30 of 40, in boxes of 10: 30 x 500 = the whole budget
    expect(p.left_out).toEqual([{ item_code: 'LOW', reason: 'no_room' }])
  })
  it('quantities are always whole boxes', () => {
    const p = fitBudget([L('X', 47, 12, 100, 10)], 1_000_000)
    expect(p.chosen[0].qty).toBe(36) // 47 is not a whole number of boxes of 12: 3 boxes
  })
  it('a line with no cost is named, never guessed at; a line with no saving is not worth buying early', () => {
    const p = fitBudget([L('NOCOST', 10, 1, null, 5), L('ZERO', 10, 1, 0, 5), L('NOSAVE', 10, 1, 100, 0), L('OK', 10, 1, 100, 5)], 100000)
    expect(p.left_out).toEqual([{ item_code: 'NOCOST', reason: 'no_cost' }, { item_code: 'ZERO', reason: 'no_cost' }, { item_code: 'NOSAVE', reason: 'no_saving' }])
    expect(p.chosen.map((c) => c.item_code)).toEqual(['OK'])
  })
  it('a zero, negative or non-numeric budget buys nothing', () => {
    for (const b of [0, -5, NaN, Infinity]) expect(fitBudget([L('A', 5, 1, 100, 10)], b).chosen).toEqual([])
  })
  it('is deterministic on ties', () => {
    const a = fitBudget([L('B', 5, 1, 100, 10), L('A', 5, 1, 100, 10)], 500), b = fitBudget([L('A', 5, 1, 100, 10), L('B', 5, 1, 100, 10)], 500)
    expect(a).toEqual(b); expect(a.chosen[0].item_code).toBe('A')
  })
})

describe('fitRestock (a restock with no promotion: served in the order given, whole boxes, never over)', () => {
  const R = (item_code: string, qty: number, box: number, unit: number | null) => ({ item_code, qty, box, unit_cost_cents: unit })
  // Worked by hand: $2,000.00 = 200,000 cents. A: 100 x 1,500c = 150,000 (fits whole). B: 40 in boxes of 10 at 2,000c: 50,000 left buys 2 boxes = 20 units = 40,000 (cut back from 40).
  // C: 30 at 900c needs 27,000 and only 10,000 is left: 11 units = 9,900 (boxes of 1). D: nothing left over for 5 at 500c (100c left): no room.
  it('serves lines in order, cuts a line back to whole boxes, and names what did not fit', () => {
    const p = fitRestock([R('A', 100, 1, 1500), R('B', 40, 10, 2000), R('C', 30, 1, 900), R('D', 5, 1, 500)], 200000)
    expect(p.chosen).toEqual([
      { item_code: 'A', qty: 100, cost_cents: 150000, cut_back: false },
      { item_code: 'B', qty: 20, cost_cents: 40000, cut_back: true },
      { item_code: 'C', qty: 11, cost_cents: 9900, cut_back: true },
    ])
    expect(p.spent_cents).toBe(199900)
    expect(p.left_out).toEqual([{ item_code: 'D', reason: 'no_room' }])
  })
  it('never guesses a price and never spends a cent over', () => {
    const p = fitRestock([R('X', 10, 1, null), R('Y', 10, 1, 0), R('Z', 3, 1, 333)], 999)
    expect(p.left_out).toEqual([{ item_code: 'X', reason: 'no_cost' }, { item_code: 'Y', reason: 'no_cost' }])
    expect(p.chosen).toEqual([{ item_code: 'Z', qty: 3, cost_cents: 999, cut_back: false }])
    expect(fitRestock([R('Z', 3, 1, 333)], 998).chosen[0].qty).toBe(2)
    expect(fitRestock([R('Z', 3, 1, 333)], 0).chosen).toEqual([])
    expect(fitRestock([R('Z', 3, 1, 333)], Number.NaN).spent_cents).toBe(0)
  })
})
