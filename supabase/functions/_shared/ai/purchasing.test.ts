import { describe, expect, it } from 'vitest'
import { STRATEGIES, allocateAcrossSuppliers, orderByStrategy, strategyFrom } from './purchasing'

const L = (item_code: string, vendor_no: string, qty: number, cost: number | null, weeks: number | null, promo = false, box = 1) => ({ item_code, vendor_no, qty, box, unit_cost_cents: cost, weeks_left: weeks, promo })

describe('one budget across several suppliers', () => {
  it('never spends more than the budget, in whole cents, whatever the lines', () => {
    for (const budget of [1, 99, 100, 5000, 123456, 10_000_000]) {
      const p = allocateAcrossSuppliers([L('A1', 'V1', 7, 333, 1), L('B1', 'V2', 5, 1999, 0.5, true, 5), L('C1', 'V3', 100, 1, 9), L('D1', 'V1', 3, 40001, 2)], budget)
      expect(p.spent_cents).toBeLessThanOrEqual(budget)
      expect(p.vendors.reduce((t, v) => t + v.spend_cents, 0)).toBe(p.spent_cents)
      expect(Number.isInteger(p.spent_cents)).toBe(true)
    }
  })
  it('serves promotional lines first, then the least stock left, and splits the drafts by supplier', () => {
    const p = allocateAcrossSuppliers([L('A1', 'V1', 10, 100, 5), L('B1', 'V2', 10, 100, 1), L('P1', 'V3', 10, 100, 9, true)], 2000)
    expect(p.vendors.map((v) => v.vendor_no).sort()).toEqual(['V2', 'V3']) // $20 buys 20 units: the promo line (10) and the most urgent (10); V1 has no room
    expect(p.left_out).toEqual([{ item_code: 'A1', vendor_no: 'V1', reason: 'no_room' }])
  })
  it('a line without a cost or a supplier is named, never guessed at', () => {
    const p = allocateAcrossSuppliers([L('A1', 'V1', 1, null, 1), L('B1', '', 1, 100, 1), L('C1', 'V2', 1, 100, 1)], 10_000)
    expect(p.left_out.map((x) => x.reason).sort()).toEqual(['no_cost', 'no_supplier'])
    expect(p.vendors).toHaveLength(1)
  })
  it('whole boxes only: a box of 6 at 100 cents with 1000 cents buys 6, not 10', () => {
    const p = allocateAcrossSuppliers([L('A1', 'V1', 12, 100, 1, false, 6)], 1000)
    expect(p.vendors[0].lines[0]).toMatchObject({ qty: 6, cut_back: true })
  })
  it('the same input always gives the same drafts', () => {
    const lines = [L('A1', 'V1', 4, 250, 2), L('A2', 'V2', 4, 250, 2), L('A3', 'V1', 4, 250, 2)]
    expect(allocateAcrossSuppliers(lines, 1500)).toEqual(allocateAcrossSuppliers([...lines].reverse(), 1500))
  })
  it('no budget left over for a nothing-fits case gives no drafts', () => {
    const p = allocateAcrossSuppliers([L('A1', 'V1', 5, 5000, 1)], 100)
    expect(p.vendors).toEqual([]); expect(p.spent_cents).toBe(0)
  })
})

describe('ways of serving a budget', () => {
  const L2 = (item_code: string, vendor_no: string, qty: number, cost: number, weeks: number, extra: Record<string, unknown> = {}) => ({ item_code, vendor_no, qty, box: 1, unit_cost_cents: cost, weeks_left: weeks, promo: false, ...extra })
  const lines = [
    L2('A1', 'V1', 10, 100, 1, { rate_per_week: 2, saving_each_cents: 0 }),
    L2('A2', 'V1', 10, 100, 3, { rate_per_week: 20, saving_each_cents: 5 }),
    L2('B1', 'V2', 10, 100, 2, { rate_per_week: 9, saving_each_cents: 30, promo: true }),
    L2('C1', 'V3', 10, 100, 4, { rate_per_week: 15, saving_each_cents: 10, promo: true }),
  ]
  it('serves lines in the order each strategy says, ending on the item code for ties', () => {
    expect(orderByStrategy(lines, 'urgent').map((l) => l.item_code)).toEqual(['B1', 'C1', 'A1', 'A2']) // promotional first, then soonest to run out
    expect(orderByStrategy(lines, 'savings').map((l) => l.item_code)).toEqual(['B1', 'C1', 'A2', 'A1'])
    expect(orderByStrategy(lines, 'demand').map((l) => l.item_code)).toEqual(['A2', 'C1', 'B1', 'A1'])
    expect(orderByStrategy(lines, 'priority', ['c1', 'A2']).map((l) => l.item_code)).toEqual(['C1', 'A2', 'B1', 'A1'])
    expect(orderByStrategy(lines, 'balanced').map((l) => l.item_code)).toEqual(['A1', 'B1', 'C1', 'A2']) // one from each supplier in turn
  })
  it('every strategy respects the budget, whole cents, and uses the same money the same way each time', () => {
    for (const st of STRATEGIES) for (const budget of [1, 100, 1500, 2500, 100000]) {
      const p = allocateAcrossSuppliers(lines, budget, st, ['C1'])
      expect(p.spent_cents).toBeLessThanOrEqual(budget)
      expect(Number.isInteger(p.spent_cents)).toBe(true)
      expect(p.strategy.name).toBe(st)
      expect(allocateAcrossSuppliers([...lines].reverse(), budget, st, ['C1'])).toEqual(p)
    }
  })
  it('a strategy changes who gets the money, and the plan says which way it was served without calling it the best', () => {
    const urgent = allocateAcrossSuppliers(lines, 1500, 'urgent'), demand = allocateAcrossSuppliers(lines, 1500, 'demand'), balanced = allocateAcrossSuppliers(lines, 2500, 'balanced')
    expect(urgent.vendors.map((v) => v.vendor_no).sort()).toEqual(['V2', 'V3']) // 1,500 buys 15 units: the promotional lines
    expect(demand.vendors[0].vendor_no).toBe('V1') // the fastest seller (A2) is taken first
    expect(balanced.vendors.length).toBe(3) // one line from each supplier in turn: all three get something
    for (const p of [urgent, demand, balanced]) expect(p.strategy.says).not.toMatch(/optimal|best possible|globally/i)
  })
  it('a budget that fits one box of nothing spends nothing, whatever the strategy', () => {
    for (const st of STRATEGIES) expect(allocateAcrossSuppliers(lines, 50, st, ['A1']).spent_cents).toBe(0)
  })
})

describe('a strategy is only used when the person said one', () => {
  it('reads the named ways, and nothing else', () => {
    expect(strategyFrom('draft an order within $2,000, fastest sellers first')).toEqual({ strategy: 'demand' })
    expect(strategyFrom('use the biggest savings first')).toEqual({ strategy: 'savings' })
    expect(strategyFrom('spread the budget fairly across the suppliers')).toEqual({ strategy: 'balanced' })
    expect(strategyFrom('most urgent first please')).toEqual({ strategy: 'urgent' })
    expect(strategyFrom('prioritise ELF001 and ELF003')).toEqual({ strategy: 'priority', priority: 'ELF001,ELF003' })
    expect(strategyFrom('Prepare a draft order for vendor ELFV01 within a budget of $2,000')).toBeNull()
  })
})
