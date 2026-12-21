import { describe, expect, it } from 'vitest'
import { groupOffers, offerOn as appOfferOn, priceOn as appPriceOn } from '../../../../src/lib/offers'
import { offerOn, shelfPrice, type OfferRow } from './offers'

const row = (p: Partial<OfferRow['offers']> & { price?: number }): OfferRow => ({
  item_code: 'TAN009', price: p.price ?? 10,
  offers: { no: p.no ?? 'X', description: p.description ?? 'Offer', priority: p.priority ?? 100, starts: p.starts ?? null, ends: p.ends ?? null, member: p.member ?? false },
})

describe("George's offer prices", () => {
  const rows = [
    row({ no: 'PANTRY26', description: 'Pantry sale', price: 48.95, starts: '2026-12-01', ends: '2026-12-20' }),
    row({ no: 'OLD', description: 'Old sale', price: 40, starts: '2026-11-01', ends: '2026-11-30' }),
    row({ no: 'A', description: 'Lower priority wins', price: 49.5, priority: 50, starts: '2026-12-05', ends: '2026-12-06' }),
    row({ no: 'MAS2425', description: 'Members', price: 45, member: true }),
  ]
  it('matches the app on every day around the offers', () => {
    for (const day of ['2026-10-31', '2026-11-15', '2026-12-01', '2026-12-05', '2026-12-07', '2026-12-20', '2026-12-21']) {
      const app = groupOffers(rows).get('TAN009')
      expect(offerOn(rows, day)?.price ?? 54.95).toBe(appPriceOn({ price: 54.95, offers: app }, day))
      expect(offerOn(rows, day, true)?.price).toBe(appOfferOn(app, day, true)?.price)
    }
  })
  it('gives the shelf price, and the RRP and offer only when on offer', () => {
    expect(shelfPrice(54.95, rows, '2026-12-08')).toEqual({ price: 48.95, rrp: 54.95, offer: 'Pantry sale', offer_until: '2026-12-20', member_price: 45, member_offer: 'Members' })
    expect(shelfPrice(54.95, [], '2026-12-08')).toEqual({ price: 54.95 })
    expect(shelfPrice(54.95, rows.slice(0, 1), '2026-12-21')).toEqual({ price: 54.95 }) // ended: back to the RRP
  })
})
