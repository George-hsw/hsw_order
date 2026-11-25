// What the Sales tab shows, and the plain rules behind it. No network here, so it is all unit-tested.

export interface WeekRef { fy: number; week: number } // fy is the financial year's end year: 2027 is FY27
export const weekKey = (w: WeekRef) => w.fy * 100 + w.week
export const sameWeek = (a: WeekRef | null | undefined, b: WeekRef | null | undefined) => !!a && !!b && weekKey(a) === weekKey(b)
export const weekLabel = (w: WeekRef) => `FY${String(w.fy).slice(-2)} week ${w.week}`

/** One store's results for one week, this year beside the same week last year. */
export interface StoreWeek extends WeekRef {
  store_id: string | null // null for the eShop and for stores that have closed: only head office sees those rows
  store_name: string
  co_fran: string // Company, Franchised, Closed
  state: string
  region: string
  centre_type: string
  retail_sqm: number
  ty_sales: number
  ly_sales: number
  ty_trans: number
  ly_trans: number
  member_sales: number
  member_trans: number
  stock: number
  sys_sales: number // shelving systems sales
  gp_ty: number // margin as a fraction
  gp_ly: number
  qty_sold: number
  basket: number // items per sale
  l4l_adjust: number
}

export interface StoreDay extends WeekRef { store_id: string; weekday: number; ty: number; ly: number } // weekday 1 = Monday ... 7 = Sunday

export interface WeekDates extends WeekRef { week_start: string; week_end: string } // yyyy-mm-dd

/** One item at one store for one week, with the chain's figures beside it and today's stock. */
export interface ItemSale {
  item_code: string
  description: string
  vendor_no: string | null
  division: string | null
  qty: number
  net_sales: number
  store_rank: number // 1 is the best seller in the store; 0 means unranked
  group_qty: number // the whole chain's units for the week
  group_net: number
  stores_stocking: number
  business_rank: number // company-wide rank
  potential_sales: number // what the chain could sell if every store stocked it at the average
  potential_loss: number // the report's estimate of sales lost while the item was out of stock
  inventory: number // today's stock at this store, from NAV
  moq: number
}

export type RankMetric = 'sales' | 'growth' | 'sqm' | 'avg_sale' | 'basket' | 'member_share' | 'gp'
export const RANK_METRICS: RankMetric[] = ['sales', 'growth', 'sqm', 'avg_sale', 'basket', 'member_share', 'gp']
export const RANK_LABEL: Record<RankMetric, string> = {
  sales: 'Sales', growth: 'Growth on last year', sqm: 'Sales per square metre', avg_sale: 'Average sale', basket: 'Items per sale', member_share: 'Member share of sales', gp: 'Margin',
}
/** A store's position in a league of stores: the position and how many are in it, never anyone else's figures. */
export interface RankRow { metric: RankMetric; rank: number; of: number }

/** The chain's totals for a week. Only given when enough stores are in it that no single store can be read out of it. */
export interface ChainWeek { stores: number; ty_sales: number; ly_sales: number; avg_store_sales: number; avg_gp: number; avg_basket: number }
export const MIN_GROUP = 3

// ---------- numbers and wording ----------

/** Change from last year as a fraction: 0.05 is up 5%. Null when there is no last-year figure to compare with. */
export function change(ty: number, ly: number): number | null {
  return ly > 0 ? (ty - ly) / ly : null
}

export function pctText(f: number | null, digits = 1): string {
  if (f === null || !Number.isFinite(f)) return 'no comparison'
  const s = (Math.abs(f) * 100).toFixed(digits)
  if (Number(s) === 0) return `${s}%` // a change too small to show is no change: never "−0.0%"
  return `${f > 0 ? '+' : '−'}${s}%`
}

/** Dollars and cents, never rounded to the dollar: 243.68 stays $243.68. */
export const money2 = (n: number) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 12,900 as 12.9K and 1,250,000 as 1.25M, for chart axes. */
export function compact(n: number): string {
  const a = Math.abs(n)
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (a >= 1e4) return (n / 1e3).toFixed(0) + 'K'
  if (a >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K'
  return String(Math.round(n))
}

export function ordinal(n: number): string {
  const v = n % 100
  if (v >= 11 && v <= 13) return n + 'th'
  return n + (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
}
export const rankText = (r: RankRow) => `${ordinal(r.rank)} of ${r.of}`

export const memberShare = (w: StoreWeek) => (w.ty_sales > 0 ? Math.min(1, Math.max(0, w.member_sales / w.ty_sales)) : 0)
/** Members and everyone else as whole percentages that always add up to 100 (rounding each on its own can give 101). [0, 0] when nothing was sold. */
export function memberPct(w: StoreWeek): [number, number] {
  if (!(w.ty_sales > 0)) return [0, 0]
  const m = Math.round(memberShare(w) * 100)
  return [m, 100 - m]
}
export const avgSale = (w: StoreWeek) => (w.ty_trans > 0 ? w.ty_sales / w.ty_trans : 0)
export const avgSaleLy = (w: StoreWeek) => (w.ly_trans > 0 ? w.ly_sales / w.ly_trans : 0)

/** "31 Aug to 6 Sep" from two yyyy-mm-dd dates. */
export function rangeText(start: string, end: string): string {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const f = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
  return `${f(start)} to ${f(end)}`
}
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// ---------- item flags: where to act ----------

export type ItemFlag = 'out' | 'not_selling' | 'below' | 'above' | 'ok'
export const FLAG_LABEL: Record<ItemFlag, string> = {
  out: 'Out of stock, losing sales', not_selling: 'In stock, not selling', below: 'Selling below the chain average', above: 'Selling above the chain average', ok: 'No flag',
}
export const FLAG_HELP: Record<ItemFlag, string> = {
  out: 'No stock here, but this item has been selling. Consider ordering now.',
  not_selling: 'Stock on hand, nothing sold this week, while the chain sells it. Think twice before reordering.',
  below: 'Sold, but less than the average store that stocks it. Check display, price and range.',
  above: 'Selling faster than the average store that stocks it. Check you have enough cover.',
  ok: '',
}
export const FLAGS: ItemFlag[] = ['out', 'not_selling', 'below', 'above']

/** Units the average store that stocks this item sold in the week. */
export const chainAvg = (i: ItemSale) => (i.stores_stocking > 0 ? i.group_qty / i.stores_stocking : 0)

/**
 * One flag per item, first rule that applies. These are plain, visible rules for the store to weigh, not a verdict: the numbers
 * always sit beside them. With a single week of data "not selling" is weak, so the screen says how many weeks it rests on.
 */
export function itemFlag(i: ItemSale): ItemFlag {
  const avg = chainAvg(i)
  if (i.inventory <= 0 && (i.qty > 0 || i.potential_loss > 0 || avg > 0)) return 'out'
  if (i.inventory > 0 && i.qty <= 0 && i.group_qty > 0) return 'not_selling'
  if (avg >= 1 && i.qty > 0 && i.qty < avg) return 'below'
  if (avg > 0 && i.qty > avg) return 'above'
  return 'ok'
}

export function flagCounts(items: ItemSale[]): Record<ItemFlag, number> {
  const out: Record<ItemFlag, number> = { out: 0, not_selling: 0, below: 0, above: 0, ok: 0 }
  for (const i of items) out[itemFlag(i)]++
  return out
}

/** The `n` items with the biggest value of `key`, biggest first, ignoring zeros. */
export function topBy(items: ItemSale[], key: 'qty' | 'net_sales' | 'potential_loss', n: number): ItemSale[] {
  return items.filter((i) => i[key] > 0).sort((a, b) => b[key] - a[key] || a.item_code.localeCompare(b.item_code)).slice(0, n)
}

/** A NAV division code as words: HOME_DECOR -> Home decor. */
export const divisionLabel = (d: string): string => { const t = d.replace(/_/g, ' ').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : t }

export interface TopFilter { n: number; by: 'qty' | 'net_sales'; vendor: string; division: string } // '' = every vendor or division
/** The best sellers after narrowing to one vendor and/or one division. */
export function topSellers(items: ItemSale[], f: TopFilter): ItemSale[] {
  return topBy(items.filter((i) => (!f.vendor || i.vendor_no === f.vendor) && (!f.division || i.division === f.division)), f.by, f.n)
}
/** The distinct non-empty values of one field, sorted, for a filter list. */
export const distinct = (items: ItemSale[], key: 'vendor_no' | 'division'): string[] => [...new Set(items.map((i) => i[key]).filter((v): v is string => !!v))].sort()

// ---------- weeks ----------

/** One item at one store in one week: what the report recorded. A week with no row means nothing sold, was ranked or lost. */
export interface ItemWeek extends WeekRef { qty: number; net_sales: number; store_rank: number; business_rank: number; group_qty: number; stores_stocking: number; potential_loss: number }

/** Distinct weeks in the rows, newest first. */
export function weeksOf(rows: WeekRef[]): WeekRef[] {
  const seen = new Map<number, WeekRef>()
  for (const r of rows) seen.set(weekKey(r), { fy: r.fy, week: r.week })
  return [...seen.values()].sort((a, b) => weekKey(b) - weekKey(a))
}

// ---------- one item over the weeks ----------

export interface ItemTrendWeek extends WeekRef { qty: number; net_sales: number; chain_avg: number; store_rank: number; business_rank: number; potential_loss: number }
export interface ItemTrend {
  weeks: ItemTrendWeek[] // oldest first, only weeks the report recorded the item in
  total_qty: number
  total_sales: number
  total_lost: number
  last: ItemTrendWeek | null
  /** Units sold in the four weeks ending with the latest recorded week (a week with no row counts as nothing sold). */
  recent4: number
  /** Those four weeks against the four weeks before them, as a fraction; null when there is no earlier data to compare with. */
  growth4: number | null
  /** Latest recorded week against the week straight before it; null when that week has no sales to compare with. */
  growth1: number | null
  best: ItemTrendWeek | null
}

/**
 * How many weeks `w` is before `last`. Exact within a financial year; across a year end a year is taken as 52 weeks.
 * A week with no row means nothing sold, so trends are worked on the calendar, not on the recorded weeks alone.
 */
export const weeksBefore = (w: WeekRef, last: WeekRef) => (last.fy - w.fy) * 52 + last.week - w.week

/** Weekly figures for one item, with the average store that stocks it beside it, and how the item is trending. Pure: no network. */
export function itemTrend(history: ItemWeek[]): ItemTrend {
  const weeks: ItemTrendWeek[] = [...history].sort((a, b) => weekKey(a) - weekKey(b)).map((h) => ({
    fy: h.fy, week: h.week, qty: h.qty, net_sales: h.net_sales, chain_avg: h.stores_stocking > 0 ? h.group_qty / h.stores_stocking : 0, store_rank: h.store_rank, business_rank: h.business_rank, potential_loss: h.potential_loss,
  }))
  const sum = (xs: ItemTrendWeek[], f: (w: ItemTrendWeek) => number) => xs.reduce((a, w) => a + f(w), 0)
  const last = weeks.length ? weeks[weeks.length - 1] : null
  const back = (w: ItemTrendWeek) => (last ? weeksBefore(w, last) : 0)
  const recent = weeks.filter((w) => back(w) < 4)
  const before = weeks.filter((w) => back(w) >= 4 && back(w) < 8)
  const prev = weeks.filter((w) => back(w) === 1)
  // The earlier four weeks are only known when the item's history reaches back that far; otherwise there is nothing honest to compare with.
  const reachesBack = weeks.length > 0 && back(weeks[0]) >= 7
  return {
    weeks, total_qty: sum(weeks, (w) => w.qty), total_sales: sum(weeks, (w) => w.net_sales), total_lost: sum(weeks, (w) => w.potential_loss), last,
    recent4: sum(recent, (w) => w.qty),
    growth4: reachesBack && sum(before, (w) => w.qty) > 0 ? change(sum(recent, (w) => w.qty), sum(before, (w) => w.qty)) : null,
    growth1: last && prev.length && prev[0].qty > 0 ? change(last.qty, prev[0].qty) : null,
    best: weeks.reduce<ItemTrendWeek | null>((b, w) => (!b || w.qty > b.qty ? w : b), null),
  }
}

// ---- Periods: look at more than one week at a time ----

export type PeriodKey = 'week' | 'last4' | 'last13' | 'month' | 'lastmonth' | 'fytd' | 'lastfy' | 'custom'
export const PERIOD_LABEL: Record<PeriodKey, string> = {
  week: 'One week', last4: 'Last 4 weeks', last13: 'Last 13 weeks', month: 'This month', lastmonth: 'Last month', fytd: 'Year to date', lastfy: 'Last financial year', custom: 'Choose weeks',
}
export const PERIODS: PeriodKey[] = ['week', 'last4', 'last13', 'month', 'lastmonth', 'fytd', 'lastfy', 'custom']

/**
 * Retail months, 4-4-5: each 13-week quarter of the financial year is a 4-week month, a 4-week month and a 5-week month, so months hold whole weeks
 * and compare cleanly. Week 53, when there is one, belongs to the last month. Returns 0 to 11 (July is 0) as a key with the year: fy * 100 + index.
 */
export function retailMonth(w: WeekRef): number {
  const wk = Math.min(Math.max(w.week, 1), 52) - 1
  const within = (wk % 13) + 1
  return w.fy * 100 + Math.floor(wk / 13) * 3 + (within <= 4 ? 0 : within <= 8 ? 1 : 2)
}
const monthBefore = (m: number) => (m % 100 === 0 ? (Math.floor(m / 100) - 1) * 100 + 11 : m - 1)

/**
 * The loaded weeks that fall in a period, oldest first. "This month" is the retail month (4-4-5, see retailMonth) of the newest week loaded
 * (reports arrive after the week ends). Year to date is the newest week's financial year up to that week. `one` is the week picked for 'week'.
 */
export function resolvePeriod(key: PeriodKey, weeks: WeekDates[], opts: { one?: WeekRef | null; from?: number; to?: number } = {}): WeekDates[] {
  const asc = [...weeks].sort((a, b) => weekKey(a) - weekKey(b))
  const newest = asc.at(-1)
  if (!newest) return []
  switch (key) {
    case 'week': { const w = asc.find((x) => sameWeek(x, opts.one)) ?? newest; return [w] }
    case 'last4': return asc.slice(-4)
    case 'last13': return asc.slice(-13)
    case 'month': return asc.filter((w) => retailMonth(w) === retailMonth(newest))
    case 'lastmonth': return asc.filter((w) => retailMonth(w) === monthBefore(retailMonth(newest)))
    case 'fytd': return asc.filter((w) => w.fy === newest.fy)
    case 'lastfy': return asc.filter((w) => w.fy === newest.fy - 1)
    case 'custom': { const lo = Math.min(opts.from ?? weekKey(newest), opts.to ?? weekKey(newest)); const hi = Math.max(opts.from ?? weekKey(newest), opts.to ?? weekKey(newest)); return asc.filter((w) => weekKey(w) >= lo && weekKey(w) <= hi) }
  }
}

/** The same number of loaded weeks straight before a period, or none when the calendar does not reach back that far. */
export function priorWeeks(all: WeekDates[], period: WeekDates[]): WeekDates[] {
  if (!period.length) return []
  const asc = [...all].sort((a, b) => weekKey(a) - weekKey(b))
  const at = asc.findIndex((w) => weekKey(w) === weekKey(period[0]))
  return at >= period.length ? asc.slice(at - period.length, at) : []
}

/** "FY27 weeks 5 to 8, 29 Sep to 26 Oct", or the single week's label. */
export function periodText(ws: WeekDates[]): string {
  if (!ws.length) return 'no weeks'
  const a = ws[0], b = ws[ws.length - 1]
  const dates = a.week_start && b.week_end ? `, ${rangeText(a.week_start, b.week_end)}` : ''
  if (ws.length === 1) return weekLabel(a) + dates
  const fy = a.fy === b.fy ? `FY${String(a.fy).slice(-2)} weeks ${a.week} to ${b.week}` : `${weekLabel(a)} to ${weekLabel(b)}`
  return fy + dates
}

/** One store's weeks added into a single row. Margin and items per sale are weighted by sales and by sales made; stock and size are the latest week's. */
export function combineWeeks(rows: StoreWeek[]): StoreWeek | null {
  if (!rows.length) return null
  const last = [...rows].sort((a, b) => weekKey(a) - weekKey(b)).at(-1)!
  const sum = (f: (w: StoreWeek) => number) => rows.reduce((a, w) => a + f(w), 0)
  const ty = sum((w) => w.ty_sales), ly = sum((w) => w.ly_sales), trans = sum((w) => w.ty_trans)
  return {
    ...last,
    ty_sales: ty, ly_sales: ly, ty_trans: trans, ly_trans: sum((w) => w.ly_trans), member_sales: sum((w) => w.member_sales), member_trans: sum((w) => w.member_trans),
    sys_sales: sum((w) => w.sys_sales), qty_sold: sum((w) => w.qty_sold), l4l_adjust: sum((w) => w.l4l_adjust),
    gp_ty: ty > 0 ? sum((w) => w.gp_ty * w.ty_sales) / ty : 0, gp_ly: ly > 0 ? sum((w) => w.gp_ly * w.ly_sales) / ly : 0,
    basket: trans > 0 ? sum((w) => w.basket * w.ty_trans) / trans : 0,
  }
}

/** Every store's weeks added up across the period, keyed by store name (a closed store has no id). */
export function combineLeague(weeksOfRows: StoreWeek[][]): StoreWeek[] {
  const by = new Map<string, StoreWeek[]>()
  for (const rows of weeksOfRows) for (const r of rows) by.set(r.store_name + '|' + r.co_fran, [...(by.get(r.store_name + '|' + r.co_fran) ?? []), r])
  return [...by.values()].map((rs) => combineWeeks(rs)!)
}

/**
 * The periods worth offering for the weeks loaded: a period with no weeks in it is left out, and so is one that would not be what its name says
 * ("Last 13 weeks" with eight weeks loaded). One week is always there, and a custom range needs at least two weeks to choose between.
 */
export function availablePeriods(weeks: WeekDates[]): PeriodKey[] {
  if (!weeks.length) return []
  return PERIODS.filter((k) => {
    if (k === 'week') return true
    if (k === 'custom') return weeks.length > 1
    const n = resolvePeriod(k, weeks).length
    return k === 'last4' ? n === 4 : k === 'last13' ? n === 13 : n > 0
  })
}

/** A store's days added across the weeks of a period: Monday of every week together, and so on. */
export function sumDays(weeks: StoreDay[][]): { weekday: number; ty: number; ly: number }[] {
  const by = new Map<number, { weekday: number; ty: number; ly: number }>()
  for (const rows of weeks) for (const d of rows) {
    const t = by.get(d.weekday) ?? { weekday: d.weekday, ty: 0, ly: 0 }
    t.ty += d.ty; t.ly += d.ly
    by.set(d.weekday, t)
  }
  return [...by.values()].sort((a, b) => a.weekday - b.weekday)
}

/**
 * The average store over several weeks: sales added up, margin weighted by each week's sales, items per sale as the average of the weeks.
 * Null unless the chain figures exist for every week (a week with fewer than three stores gives none), so the two sides cover the same weeks.
 */
export function combineChain(weeks: (ChainWeek | null)[]): ChainWeek | null {
  if (!weeks.length || weeks.some((w) => !w)) return null
  const ws = weeks as ChainWeek[]
  const sales = ws.reduce((a, w) => a + w.ty_sales, 0)
  return {
    stores: ws[ws.length - 1].stores,
    ty_sales: sales, ly_sales: ws.reduce((a, w) => a + w.ly_sales, 0),
    avg_store_sales: ws.reduce((a, w) => a + w.avg_store_sales, 0),
    avg_gp: sales > 0 ? ws.reduce((a, w) => a + w.avg_gp * w.ty_sales, 0) / sales : 0,
    avg_basket: ws.reduce((a, w) => a + w.avg_basket, 0) / ws.length,
  }
}
