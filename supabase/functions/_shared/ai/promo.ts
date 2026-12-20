// Best promo buys: which items to stock up on while their purchase cost is on promotion (NAV purchase prices, migration 106). Every
// quantity, saving and forecast is worked out HERE, in code, and handed to the model as finished figures. Pure, and tested on its own.
//
// The rule: buy enough to last until the promotion ends plus AFTER_WEEKS more, at the rate it has sold (the 13-week average, as the Order
// screen's outlook), less what is in stock, on order, coming by transfer and already in the open order; round up to the box (MOQ). Items that
// have not sold, or whose stock already covers that, are left out. Ranked by the total saving (saving each x quantity), the most first.
import { rate13 } from './outlook.ts'

export const AFTER_WEEKS = 8 // buy ahead: until the promotion ends, then this many weeks more

export interface PromoInput {
  item_code: string; description: string; vendor_no: string; division: string
  series: number[] // units sold each of the last 13 loaded weeks, oldest first
  inventory: number; on_order: number; transfer_in: number; in_order: number; moq: number
  promo_cost: number; normal_cost: number | null; until: string // yyyy-mm-dd, the promotion's last day
}

export interface PromoBuy {
  item_code: string; description: string; vendor_no: string; division: string; qty: number; unit_cost: number; why: string; rules: string[]; adjusted: false
  normal_cost: number; saving_each: number; total_saving: number; until: string; sold_13: number; in_stock: number; on_order: number; forecast: number; box: number
}

const r2 = (x: number) => Math.round(x * 100) / 100
const money = (x: number) => `$${x.toFixed(2)}`
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5)

/** The promo buys on `today`, most saving first. */
export function promoBuys(items: PromoInput[], today: string): PromoBuy[] {
  const out: PromoBuy[] = []
  for (const i of items) {
    if (!(i.promo_cost > 0) || i.normal_cost == null || !(i.normal_cost > i.promo_cost) || i.until < today) continue // no saving to be had
    const rate = rate13(i.series)
    if (!rate || rate <= 0) continue // has not sold: not worth stocking up
    const weeks = (days(today, i.until) + 1) / 7 + AFTER_WEEKS
    const have = Math.max(0, i.inventory) + Math.max(0, i.on_order) + Math.max(0, i.transfer_in) + Math.max(0, i.in_order)
    const forecast = Math.ceil(rate * weeks)
    const need = forecast - have
    if (need <= 0) continue
    const box = i.moq > 0 ? i.moq : 1
    const qty = Math.ceil(need / box) * box
    const saving = r2(i.normal_cost - i.promo_cost)
    const sold = i.series.slice(-13).reduce((t, q) => t + Math.max(0, Number(q) || 0), 0)
    const total = r2(saving * qty)
    out.push({
      item_code: i.item_code, description: i.description, vendor_no: i.vendor_no, division: i.division, qty, unit_cost: i.promo_cost, rules: [], adjusted: false,
      normal_cost: i.normal_cost, saving_each: saving, total_saving: total, until: i.until, box, sold_13: sold, in_stock: Math.max(0, i.inventory), on_order: Math.max(0, i.on_order), forecast,
      why: `Promo cost ${money(i.promo_cost)} (normally ${money(i.normal_cost)}) until ${i.until}: save ${money(saving)} each, ${money(total)} on ${qty}. ` +
        `Sold ${sold} in the last 13 weeks; ${Math.max(0, i.inventory)} in stock, ${have - Math.max(0, i.inventory)} on order or coming. ` +
        `Forecast ${forecast} to sell by ${AFTER_WEEKS} weeks after the promotion${box > 1 ? `, rounded to boxes of ${box}` : ''}.`,
    })
  }
  return out.sort((a, b) => b.total_saving - a.total_saving || a.item_code.localeCompare(b.item_code))
}

/** The vendor whose promo buys save the most, and how much each vendor would save (for the vendor-by-vendor answer). */
export function byVendor(buys: PromoBuy[]): { vendor_no: string; lines: number; total_saving: number }[] {
  const m = new Map<string, { vendor_no: string; lines: number; total_saving: number }>()
  for (const b of buys) { const v = m.get(b.vendor_no) ?? { vendor_no: b.vendor_no, lines: 0, total_saving: 0 }; v.lines++; v.total_saving = r2(v.total_saving + b.total_saving); m.set(b.vendor_no, v) }
  return [...m.values()].sort((a, b) => b.total_saving - a.total_saving || a.vendor_no.localeCompare(b.vendor_no))
}
