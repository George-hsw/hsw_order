import { describe, expect, it } from 'vitest'
import { AFTER_WEEKS, byVendor, promoBuys, type PromoInput } from './promo'

const item = (p: Partial<PromoInput>): PromoInput => ({
  item_code: 'BRB01948', description: 'DRYING RACK BLK', vendor_no: 'SHEL001', division: 'LAUNDRY', series: Array(13).fill(2),
  inventory: 3, on_order: 0, transfer_in: 0, in_order: 0, moq: 1, promo_cost: 62.9, normal_cost: 72.28, until: '2026-12-18', ...p,
})

describe('best promo buys', () => {
  it('buys enough to last until the promotion ends plus 8 weeks, less what is held, and says why', () => {
    // 2 a week; 8 Dec to 18 Dec is 11 days (1.57 weeks) + 8 = 9.57 weeks -> 20 to sell; 3 in stock -> 17
    const [b] = promoBuys([item({})], '2026-12-08')
    expect(AFTER_WEEKS).toBe(8)
    expect(b).toMatchObject({ qty: 17, unit_cost: 62.9, normal_cost: 72.28, saving_each: 9.38, total_saving: 159.46, forecast: 20, sold_13: 26, in_stock: 3 })
    expect(b.why).toBe('Promo cost $62.90 (normally $72.28) until 2026-12-18: save $9.38 each, $159.46 on 17. Sold 26 in the last 13 weeks; 3 in stock, 0 on order or coming. Forecast 20 to sell by 8 weeks after the promotion.')
  })
  it('rounds up to the box and counts stock on order, coming and already in the order', () => {
    const [b] = promoBuys([item({ moq: 6, on_order: 2, transfer_in: 1, in_order: 4 })], '2026-12-08') // 20 - (3+2+1+4) = 10 -> 12
    expect(b.qty).toBe(12)
    expect(b.why).toContain('rounded to boxes of 6')
  })
  it('leaves out what has not sold, is already covered, has no saving, or has ended', () => {
    expect(promoBuys([item({ series: Array(13).fill(0) })], '2026-12-08')).toEqual([])
    expect(promoBuys([item({ series: [5, 5] })], '2026-12-08')).toEqual([]) // too few weeks to know a rate
    expect(promoBuys([item({ inventory: 40 })], '2026-12-08')).toEqual([])
    expect(promoBuys([item({ normal_cost: null })], '2026-12-08')).toEqual([])
    expect(promoBuys([item({ normal_cost: 60 })], '2026-12-08')).toEqual([])
    expect(promoBuys([item({ until: '2026-12-07' })], '2026-12-08')).toEqual([])
  })
  it('ranks by total saving and adds it up by vendor', () => {
    const buys = promoBuys([
      item({ item_code: 'A', normal_cost: 63.9 }), // saves $1 each
      item({ item_code: 'B' }), // saves $9.38 each
      item({ item_code: 'C', vendor_no: 'JOSE001', promo_cost: 10, normal_cost: 12, series: Array(13).fill(10) }),
    ], '2026-12-08')
    expect(buys.map((b) => b.item_code)).toEqual(['C', 'B', 'A']) // C: 93 x $2 = $186; B: 17 x $9.38 = $159.46; A: 17 x $1
    expect(byVendor(buys)).toEqual([{ vendor_no: 'JOSE001', lines: 1, total_saving: 186 }, { vendor_no: 'SHEL001', lines: 2, total_saving: 176.46 }])
  })
})
