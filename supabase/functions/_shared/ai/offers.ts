// LS Retail Discount Offers for George: the app's src/lib/offers.ts rules (edge functions cannot import the app), kept the same by
// offers.test.ts. An offer sets the shelf price between its dates; a member offer never does, it is a price for members only.

export interface OfferRow { item_code: string; price: number | string; offers: { no: string; description: string; priority: number; starts: string | null; ends: string | null; member: boolean } }
export const OFFER_SELECT = 'item_code,price,offers(no,description,priority,starts,ends,member)'

interface Offer { name: string; price: number; priority: number; starts: string | null; ends: string | null; member: boolean }

/** The offer that applies on `day` (yyyy-mm-dd): the lowest Priority number, then the lower price. Member offers only when `member`. */
export function offerOn(rows: OfferRow[], day: string, member = false): Offer | undefined {
  return rows
    .map(({ price, offers: o }) => ({ name: o.description, price: Number(price), priority: o.priority, starts: o.starts, ends: o.ends, member: o.member }))
    .filter((o) => o.member === member && (!o.starts || o.starts <= day) && (!o.ends || o.ends >= day))
    .sort((a, b) => a.priority - b.priority || a.price - b.price)[0]
}

/** An item's price fields for George on `day`: the shelf price (the offer price when on offer), and, only when they apply, the RRP,
 *  the offer and its end, and the member price with its offer. */
export function shelfPrice(rrp: number | null, rows: OfferRow[], day: string): Record<string, unknown> {
  const offer = offerOn(rows, day)
  const member = offerOn(rows, day, true)
  return {
    price: offer?.price ?? rrp,
    ...(offer ? { rrp, offer: offer.name, offer_until: offer.ends } : {}),
    ...(member ? { member_price: member.price, member_offer: member.name } : {}),
  }
}
