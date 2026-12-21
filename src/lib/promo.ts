// The Promo tab: every item on a purchasing promotion at one store today, grouped by supplier.
import type { Product } from './order'

export interface PromoGroup { vendor: string; products: Product[]; firstEnd: string; lastEnd: string }

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Today in Melbourne as YYYY-MM-DD: a promotion ending today still runs. */
export const promoToday = (now = new Date()): string => TODAY.format(now)

/** True when the store's cost is a promotion still running on `today`. */
export const onPromo = (p: Product, today: string): boolean => !!p.stock?.cost_promo_until && p.stock.cost_promo_until >= today && (p.stock.store_cost ?? 0) > 0

/** Groups promotion items by the supplier the store orders from: the supplier with the most items first, then by name; items by code. */
export function groupPromos(products: Product[]): PromoGroup[] {
  const by = new Map<string, Product[]>()
  for (const p of products) {
    const v = p.stock?.vendor_no
    if (!v || !p.stock?.cost_promo_until) continue
    by.set(v, [...(by.get(v) ?? []), p])
  }
  return [...by].map(([vendor, list]) => {
    const ends = list.map((p) => p.stock!.cost_promo_until!).sort()
    return { vendor, products: [...list].sort((a, b) => a.item.code.localeCompare(b.item.code)), firstEnd: ends[0], lastEnd: ends[ends.length - 1] }
  }).sort((a, b) => b.products.length - a.products.length || a.vendor.localeCompare(b.vendor))
}
