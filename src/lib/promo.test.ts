import { describe, expect, it } from 'vitest'
import { groupPromos, onPromo, promoToday } from './promo'
import type { Product } from './order'

const p = (code: string, vendor: string | null, until: string | null, cost = 5): Product => ({
  item: { code } as Product['item'],
  stock: { item_code: code, vendor_no: vendor, cost_promo_until: until, store_cost: cost } as Product['stock'],
})

describe('promo', () => {
  it('a promotion ending today still runs; one that ended yesterday does not', () => {
    expect(onPromo(p('A', 'V1', '2026-12-16'), '2026-12-16')).toBe(true)
    expect(onPromo(p('A', 'V1', '2026-12-15'), '2026-12-16')).toBe(false)
    expect(onPromo(p('A', 'V1', null), '2026-12-16')).toBe(false)
    expect(onPromo(p('A', 'V1', '2026-12-20', 0), '2026-12-16')).toBe(false)
  })
  it('groups by supplier, most items first, then by name, with the earliest and latest end', () => {
    const g = groupPromos([p('B2', 'ZED', '2026-12-30'), p('A1', 'ZED', '2026-12-20'), p('C1', 'ABC', '2026-12-25'), p('D1', 'MID', '2026-12-25'), p('X', null, '2026-12-25')])
    expect(g.map((x) => [x.vendor, x.products.length])).toEqual([['ZED', 2], ['ABC', 1], ['MID', 1]])
    expect(g[0].products.map((x) => x.item.code)).toEqual(['A1', 'B2'])
    expect([g[0].firstEnd, g[0].lastEnd]).toEqual(['2026-12-20', '2026-12-30'])
  })
  it('today is the Melbourne date', () => {
    expect(promoToday(new Date('2026-12-15T14:30:00Z'))).toBe('2026-12-16') // 1:30am in Melbourne
  })
})
