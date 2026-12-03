// The suggested order. Plain rules, no guessing: the same numbers always give the same answer, and every line carries the working that produced it.
// The way an item's weekly demand is estimated was chosen by testing it on the real FY27 item sales (weeks 1 to 11): each rule forecast the next
// 4 weeks from the weeks before, and was scored on units short and units over. Adding back "lost sales" made forecasts worse, so it is not used.

export const DEMAND = {
  recentWeeks: 5, // how far back "lately" goes
  longWeeks: 13, // the longer view
  recentWeight: 0.6, // lately counts for 60%, the longer view 40%
  capK: 2.5, // a single week counts for at most this many times the item's average week ...
  capFloor: 3, // ... or 3 units, whichever is more, so one big sale does not drive an order
  trendWeeks: 4, // the store's last 4 weeks against all its weeks: a falling or rising season moves every item
  trendMin: 0.4,
  trendMax: 1.3,
}
/** Below this many units a week an item is a slow seller (the same line the backtest used): it is suggested only when it is out of stock. */
export const SLOW_RATE = 0.5
/** An item is reordered only once its stock (less what customers are waiting for) is below this share of its target. */
export const REORDER_AT = 0.5
/** A suggestion whose minimum order lasts longer than this many weeks of sales is left for the person to decide. */
export const MAX_MOQ_WEEKS = 26

/** Safety stock: only for an item with at least this many weeks of sales, never more than this share of rate x cover (the database uses the same two numbers). */
export const SAFETY = { minWeeks: 8, maxShare: 0.5 }

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

export interface Demand { rate: number; recent: number; long: number; trend: number }
/** Units a week this item is expected to sell: recent and longer view, one-week spikes capped, scaled by how the whole store is trending. */
export function demandOf(series: number[], storeUnits: number[]): Demand {
  const s = series.slice(-DEMAND.longWeeks)
  const store = storeUnits.slice(-DEMAND.longWeeks)
  const ceiling = Math.max(DEMAND.capK * mean(s), DEMAND.capFloor)
  const c = s.map((x) => Math.min(x, ceiling))
  const recent = mean(c.slice(-DEMAND.recentWeeks))
  const long = mean(c)
  const trend = clamp(mean(store.slice(-DEMAND.trendWeeks)) / (mean(store) || 1), DEMAND.trendMin, DEMAND.trendMax)
  return { rate: (DEMAND.recentWeight * recent + (1 - DEMAND.recentWeight) * long) * trend, recent, long, trend }
}

/**
 * Safety stock in units: a buffer for an item whose weekly sales jump around, z x the spread of its (capped) weekly sales x the square root of the cover weeks,
 * never more than half of rate x cover. 0 when z is 0 (the default), for a slow seller, or with fewer than 8 weeks of sales to judge the spread from.
 */
export function safetyOf(series: number[], rate: number, weeks: number, z: number): number {
  const s = series.slice(-DEMAND.longWeeks)
  if (!(z > 0) || s.length < SAFETY.minWeeks || rate < SLOW_RATE || weeks <= 0) return 0
  const ceiling = Math.max(DEMAND.capK * mean(s), DEMAND.capFloor)
  const c = s.map((x) => Math.min(x, ceiling))
  const m = mean(c)
  const sd = Math.sqrt(c.reduce((a, x) => a + (x - m) ** 2, 0) / (c.length - 1))
  return Math.min(z * sd * Math.sqrt(weeks), SAFETY.maxShare * rate * weeks)
}

/** What one vendor needs ordering at one store, added up (the database computes it with the same rules): the lines to order, their units and cost, and the lines left for the person to decide. */
export interface OrderNeed { store_id: string; vendor_no: string; items: number; units: number; cost: number; held: number; customers: number }

export type Hold = 'moq' | null
export interface SuggestIn {
  series: number[] // units sold in each loaded week, oldest first
  storeUnits: number[] // the whole store's units in those weeks
  inventory: number
  onOrder: number // on a purchase order already
  transferIn: number
  inOrder: number // already in this order
  waiting: number // units customers are waiting on (customer orders not yet ordered)
  moq: number
  weeks: number // weeks of stock the store aims to hold
  safetyZ?: number // how sure to be of not running out (0 = no buffer, the default); see safetyOf
}
export interface Suggestion extends Demand {
  buffer: number // safety stock included in the quantity wanted (0 when off)
  qty: number // what to order, in multiples of the MOQ; 0 = nothing needed
  fill: boolean // false when it is only shown for the person to decide
  hold: Hold
  have: number
  need: number
  inventory: number // in stock now
  onOrder: number // already coming: on a purchase order, in a transfer, or in this order
  sold: number // units sold over the weeks loaded
  soldWeeks: number // how many weeks that is
  why: string // the full working
  brief: string // one short line
}

/** One item at one store. The quantity is only ever a suggestion: nothing is ordered until the person says so. */
export function suggestLine(i: SuggestIn): Suggestion {
  const d = demandOf(i.series, i.storeUnits)
  const have = Math.max(0, i.inventory) + Math.max(0, i.onOrder) + Math.max(0, i.transferIn) + Math.max(0, i.inOrder)
  const units = i.series.reduce((a, b) => a + b, 0)
  const step = Math.max(1, Math.round(i.moq || 1))
  const slow = d.rate < SLOW_RATE
  // A slow seller is not stocked up: only when it is gone (counting what customers are waiting for) and it has really sold.
  const buffer = slow ? 0 : safetyOf(i.series, d.rate, i.weeks, i.safetyZ ?? 0)
  const target = slow ? 0 : d.rate * i.weeks + buffer // the stock to hold, before customers
  const wanted = slow ? (have - i.waiting <= 0 && units >= 2 ? 1 : 0) + i.waiting : target + i.waiting
  const need = wanted - have
  // Not reordered yet while it still has at least half its target, after what customers are waiting for. When it is, to the nearest MOQ
  // (halves round up), but always at least one MOQ and never fewer than customers are waiting for. The database (order_needs) does the same.
  const notYet = !slow && need > 0 && have - i.waiting >= REORDER_AT * target
  const qty = need <= 0 || notYet ? 0 : Math.max(step, Math.floor(need / step + 0.5) * step, Math.ceil(Math.max(0, i.waiting - have) / step) * step)
  const hold: Hold = qty > 0 && d.rate > 0 && qty / d.rate > MAX_MOQ_WEEKS ? 'moq' : null
  const inventory = Math.max(0, i.inventory)
  const onOrder = Math.max(0, i.onOrder) + Math.max(0, i.transferIn) + Math.max(0, i.inOrder)
  const soldWeeks = Math.min(i.series.length, DEMAND.longWeeks)
  const sold = i.series.slice(-DEMAND.longWeeks).reduce((a, b) => a + b, 0)
  const facts = `In stock ${inventory}, sold ${sold} in the last ${soldWeeks} ${soldWeeks === 1 ? 'week' : 'weeks'}, on order ${onOrder}`
  const parts: string[] = []
  if (i.inOrder > 0) parts.push(`${i.inOrder} in this order`)
  if (i.onOrder > 0) parts.push(`${i.onOrder} on a purchase order`)
  if (i.transferIn > 0) parts.push(`${i.transferIn} coming in a transfer`)
  const working = [
    `${facts}.`,
    onOrder > 0 ? `On order is ${parts.join(' + ')}, so it is not ordered twice.` : '',
    i.waiting > 0 ? `${i.waiting} wanted by customers.` : '',
    slow ? 'A slow seller, so it is suggested only when it is out.' : `To hold ${i.weeks} ${i.weeks === 1 ? 'week' : 'weeks'} of sales${buffer > 0 ? `, plus ${Math.ceil(buffer)} spare because its sales are uneven,` : ''} it needs ${Math.ceil(wanted)}; it has ${have}.`,
    notYet ? `It still has more than half of that, so it waits for a later order.` : qty > 0 ? `Order ${qty}${step > 1 ? ` (nearest MOQ of ${step})` : ''}.` : need > 0 ? '' : 'Nothing needed.',
    hold === 'moq' ? `One MOQ lasts about ${Math.round(qty / d.rate)} weeks of sales, so it is your call.` : '',
  ].filter(Boolean).join(' ')
  const brief = `${facts}${i.waiting > 0 ? `, ${i.waiting} for customers` : ''}`
  return { ...d, buffer, qty, fill: qty > 0 && hold === null, hold, have, need: Math.max(0, need), inventory, onOrder, sold, soldWeeks, why: working, brief }
}

/**
 * Holds: operations says a store must always have at least `min` of an item. Counts stock, orders and transfers already coming,
 * and rounds up to the item's minimum order. 0 when the store is at or above its minimum.
 */
export function holdQty(min: number, have: number, moq: number): number {
  const need = min - Math.max(0, have)
  if (need <= 0) return 0
  const step = Math.max(1, Math.round(moq || 1))
  return Math.ceil(need / step) * step
}

/**
 * What a new order starts with: every held item below its minimum, at the smallest multiple of its MOQ that reaches it.
 * `have` is stock on hand plus what is already coming in, so an item already on its way is not ordered twice.
 */
export function holdFills(items: { code: string; have: number; moq: number }[], minOf: Map<string, number>): { code: string; qty: number }[] {
  return items.flatMap((i) => {
    const min = minOf.get(i.code)
    const qty = min ? holdQty(min, i.have, i.moq) : 0
    return qty > 0 ? [{ code: i.code, qty }] : []
  })
}

/**
 * A push asks the store to order `asked` of an item. What is already on a purchase order or coming in a transfer counts towards it
 * (stock on the shelf does not: the point is to order it), so a pushed item stops showing once it has been ordered.
 */
export function pushQty(asked: number, comingIn: number): number {
  return Math.max(0, asked - Math.max(0, comingIn))
}
