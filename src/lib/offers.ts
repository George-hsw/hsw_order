// LS Retail Discount Offers (synced from NAV): which price an item sells at on a given day.
// Used by Price check, quotes and labels, so all three agree.

/** One offer an item is in. Dates are YYYY-MM-DD, inclusive; null means open-ended. */
export interface ItemOffer {
  no: string
  name: string
  price: number // offer price including GST
  priority: number // LS Priority: the lower number wins
  starts: string | null
  ends: string | null
  member: boolean // members only: never the shelf price
}

/** How offers are read from Supabase (tables offer_lines and offers, migration 105). Always live, so an ended offer is never kept on a device. */
export const OFFER_SELECT = 'item_code,price,offers(no,description,priority,starts,ends,member)'
export interface OfferLineRow { item_code: string; price: number | string; offers: { no: string; description: string; priority: number; starts: string | null; ends: string | null; member: boolean } }

/** Offer lines -> the offers each item is in, by item code. */
export function groupOffers(rows: OfferLineRow[]): Map<string, ItemOffer[]> {
  const byItem = new Map<string, ItemOffer[]>()
  for (const { item_code, price, offers: o } of rows) {
    byItem.set(item_code, [...(byItem.get(item_code) ?? []), { no: o.no, name: o.description, price: Number(price), priority: o.priority, starts: o.starts, ends: o.ends, member: o.member }])
  }
  return byItem
}

/** A day as YYYY-MM-DD in the device's own time zone. */
export const dayOf = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const onDay = (o: ItemOffer, day: string) => (!o.starts || o.starts <= day) && (!o.ends || o.ends >= day)

/** The offer that sets the price on `day`: the lowest Priority number, then the lower price. Member offers only when `member`. */
export function offerOn(offers: ItemOffer[] | undefined, day: string, member = false): ItemOffer | undefined {
  return (offers ?? [])
    .filter((o) => o.member === member && onDay(o, day))
    .sort((a, b) => a.priority - b.priority || a.price - b.price)[0]
}

/** What the item sells for on `day`: its offer price when on offer, else its RRP. */
export const priceOn = (item: { price: number | null; offers?: ItemOffer[] }, day: string): number | null =>
  offerOn(item.offers, day)?.price ?? item.price

/** "24 Dec" for a YYYY-MM-DD day. */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })
}

/** "until 24 Dec" for an offer with an end date, else ''. */
export const untilText = (o: ItemOffer): string => (o.ends ? `until ${dayLabel(o.ends)}` : '')
