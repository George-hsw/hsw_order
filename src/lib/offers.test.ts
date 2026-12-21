import { describe, expect, it } from 'vitest'
import { dayOf, offerOn, priceOn, untilText, type ItemOffer } from './offers'

const o = (p: Partial<ItemOffer>): ItemOffer => ({ no: 'X', name: 'Offer', price: 10, priority: 100, starts: null, ends: null, member: false, ...p })

describe('offers', () => {
  it('uses the RRP when the item is in no offer', () => {
    expect(priceOn({ price: 22.95 }, '2026-12-08')).toBe(22.95)
    expect(priceOn({ price: 22.95, offers: [] }, '2026-12-08')).toBe(22.95)
  })
  it('uses the offer price only between its dates, both days included', () => {
    const item = { price: 22.95, offers: [o({ price: 16.95, starts: '2026-11-24', ends: '2026-12-01' })] }
    expect(priceOn(item, '2026-11-23')).toBe(22.95)
    expect(priceOn(item, '2026-11-24')).toBe(16.95)
    expect(priceOn(item, '2026-12-01')).toBe(16.95)
    expect(priceOn(item, '2026-12-02')).toBe(22.95)
  })
  it('never uses a member offer as the price, but finds it when asked', () => {
    const item = { price: 7.95, offers: [o({ no: 'MAS2425', price: 6.35, member: true })] }
    expect(priceOn(item, '2026-12-08')).toBe(7.95)
    expect(offerOn(item.offers, '2026-12-08', true)?.no).toBe('MAS2425')
  })
  it('the lowest Priority number wins, then the lower price', () => {
    expect(offerOn([o({ no: 'A', priority: 1310, price: 5 }), o({ no: 'B', priority: 640, price: 9 })], '2026-12-08')?.no).toBe('B')
    expect(offerOn([o({ no: 'A', price: 9 }), o({ no: 'B', price: 5 })], '2026-12-08')?.no).toBe('B')
  })
  it('formats days', () => {
    expect(dayOf(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(untilText(o({ ends: '2026-12-24' }))).toBe('until 24 Dec')
    expect(untilText(o({}))).toBe('')
  })
})
