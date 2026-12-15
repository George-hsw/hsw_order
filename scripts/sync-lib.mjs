// Pure helpers for the NAV sync (no network, so they are unit-tested in sync-lib.test.mjs).
import { createHash } from 'node:crypto'

export const str = (v) => (v === null || v === undefined ? null : String(v).trim() || null)

/** A NAV number: a JS number, or text like "12.5". Anything else is 0, or `fallback`. */
export function num(v, fallback = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v.replace(/,/g, '')); return Number.isFinite(n) ? n : fallback }
  return fallback
}

/** NAV Yes/No, true/false, 1/0. */
export const bool = (v) => v === true || (typeof v === 'string' && /^(yes|true|1)$/i.test(v.trim())) || v === 1

export const hash = (parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex')

/** The names of the fields on YOUR web services. Override either with DYN_ITEMS_FIELD_MAP / DYN_STOCK_FIELD_MAP (JSON). */
export const ITEM_FIELDS = {
  code: 'No', description: 'Description', vendor_no: 'Vendor_No', vendor_item_no: 'Vendor_Item_No', barcode: 'BarcodeNo',
  division: 'Division_Code', category: 'Item_Category_Code', status: 'Status_Code', price: 'Unit_Price_Including_VAT',
  sales_uom: 'Sales_Unit_of_Measure', base_uom: 'Base_Unit_of_Measure', exclude_from_replen: 'Exclude_from_Replenishment',
  blocked: null, // the Power_BI_Retail_Items service has no Blocked field
  promotion: 'Shelf_No', // NAV's Shelf No. (field 12): any value there means the supplier has the item on promotion. Rename it with DYN_ITEMS_FIELD_MAP if the service calls it something else. Needs migration 023 (items.promotion) applied first, or the items upsert fails
  moq: 'Minimum_Order_Quantity', store_cost: 'Store_Cost', // item-level: the same for every store
}
export const STOCK_FIELDS = {
  item_code: 'Item_No', location: 'Location_Code', variant: 'Variant_Code', inventory: 'Inventory', qty_on_po: 'Quantity_on_Purchase_Order',
  transfer_in: 'Quantity_in_Transfer_In', unavailable: 'Unavailable_Qty',
  sold_not_posted: 'Qty_Sold_not_Posted', // NAV's Qty. Sold not Posted: sold at the till, not yet posted. Rename it with DYN_STOCK_FIELD_MAP if the service calls it something else (see --discover). Needs migration 035 first
  vendor_no: 'Vendor_No',
  po_blocked: null, // the Uber_Automation_Replen_Item_Quantities service has no PO Blocked field
  moq: null, store_cost: null, // taken from the item list unless the stock service has its own
  sales_qty: null, // no per-store weekly sales field on this service (Daily_Sales is not filled in)
}

/** One OData row -> an item. */
export function toItem(row, F) {
  return {
    code: String(row[F.code] ?? '').trim(),
    description: str(row[F.description]) ?? '',
    vendor_no: str(row[F.vendor_no]),
    vendor_item_no: str(row[F.vendor_item_no]),
    barcode: str(row[F.barcode]),
    division: str(row[F.division]),
    category: str(row[F.category]),
    status: str(row[F.status]) ?? '',
    price: F.price && row[F.price] !== undefined && row[F.price] !== null && row[F.price] !== '' ? Math.round(num(row[F.price]) * 100) / 100 : null,
    sales_uom: str(row[F.sales_uom]),
    base_uom: str(row[F.base_uom]),
    blocked: bool(row[F.blocked]),
    exclude_from_replen: bool(row[F.exclude_from_replen]),
    ...(F.promotion ? { promotion: str(row[F.promotion]) } : {}), // sent whenever a field is named (null turns it off); migration 023 must be applied first
    // Kept apart from the stored columns: applied to every store's stock row that has none of its own.
    _moq: F.moq ? num(row[F.moq], null) : null,
    _store_cost: F.store_cost ? num(row[F.store_cost], null) : null,
  }
}

export const itemFingerprint = (i) =>
  hash([i.code, i.description, i.vendor_no, i.vendor_item_no, i.barcode, i.division, i.category, i.status, i.price, i.sales_uom, i.base_uom, i.blocked, i.exclude_from_replen, ...(i.promotion ? [i.promotion] : [])]) // a promotion only changes the hash when there is one, so naming the field does not rewrite every item

/**
 * One OData row -> a stock row for a store (the store is worked out from the location code by the caller).
 * prices ({ lines: priceLines(...), today }), when given, sets the cost from the purchase price of the vendor this store orders
 * the item from (its own vendor, else the item's): no line for that vendor means no cost (0), never another vendor's.
 */
export function toStock(row, F, itemsByCode, prices) {
  const item_code = String(row[F.item_code] ?? '').trim()
  const item = itemsByCode.get(item_code)
  const moq = F.moq ? num(row[F.moq], null) : null
  const cost = F.store_cost ? num(row[F.store_cost], null) : null
  return {
    location: String(row[F.location] ?? '').trim(),
    variant: str(row[F.variant]),
    item_code,
    inventory: num(row[F.inventory]),
    qty_on_po: num(row[F.qty_on_po]),
    transfer_in: F.transfer_in ? num(row[F.transfer_in]) : 0,
    unavailable: F.unavailable ? num(row[F.unavailable]) : 0,
    qty_sold_not_posted: F.sold_not_posted ? num(row[F.sold_not_posted]) : 0,
    moq: moq ?? item?._moq ?? 1,
    ...(prices ? costFields(prices, str(row[F.vendor_no]) ?? item?.vendor_no, item_code) : { store_cost: cost ?? item?._store_cost ?? 0 }),
    // Left out unless NAV provides it, so the nightly sync never overwrites sales that were uploaded.
    ...(F.sales_qty ? { sales_qty: num(row[F.sales_qty]) } : {}),
    vendor_no: str(row[F.vendor_no]),
    po_blocked: bool(row[F.po_blocked]),
  }
}

export const stockFingerprint = (s) => hash([s.item_code, s.inventory, s.qty_on_po, s.transfer_in, s.unavailable, ...(s.qty_sold_not_posted ? [s.qty_sold_not_posted] : []), s.moq, s.store_cost, s.sales_qty ?? null, s.vendor_no, s.po_blocked, ...(s.cost_promo_until ? [s.cost_promo_until, s.normal_cost ?? null, s.cost_promo_from ?? null] : [])])

function costFields(prices, vendor, item_code) {
  const c = vendor ? costOn(prices.lines.get(`${vendor}|${item_code}`), prices.today) : null
  return { store_cost: c?.cost ?? 0, cost_promo_until: c?.promoUntil ?? null, cost_promo_from: c?.promoFrom ?? null, normal_cost: c?.normal ?? null }
}

/**
 * Group raw stock rows by store. Rows are kept out (and counted) when:
 *   - the location is not one of our stores,
 *   - the row is for a variant (ordering by variant is not supported yet),
 *   - the item is not in the item list (the database needs the item to exist).
 * A store with the same item twice is a problem with the feed: it is reported, not guessed at.
 * stores: [{ id, code }]. Returns { byStore: Map(storeId -> { rows, duplicates }), skipped: {...} }.
 */
export function groupStock(rows, stores, itemCodes) {
  const idOf = new Map(stores.map((s) => [String(s.code).toUpperCase(), s.id]))
  const byStore = new Map()
  const skipped = { unknownLocation: 0, variant: 0, unknownItem: 0 }
  for (const r of rows) {
    const storeId = idOf.get(r.location.toUpperCase())
    if (!storeId) { skipped.unknownLocation++; continue }
    if (r.variant) { skipped.variant++; continue }
    if (!r.item_code || !itemCodes.has(r.item_code)) { skipped.unknownItem++; continue }
    const entry = byStore.get(storeId) ?? { rows: new Map(), duplicates: [] }
    if (entry.rows.has(r.item_code)) entry.duplicates.push(r.item_code)
    else entry.rows.set(r.item_code, r)
    byStore.set(storeId, entry)
  }
  return { byStore, skipped }
}

/**
 * Is this store's new data safe to publish over the old? Refuse an empty or much smaller feed (a failed overnight
 * replication looks like that) and any duplicate rows. Returns an error message, or null when fine.
 */
export function storeProblem(newCount, previousCount, duplicates) {
  if (duplicates.length) return `The feed has ${duplicates.length} items more than once (for example ${duplicates.slice(0, 3).join(', ')}), so the previous data was kept.`
  if (newCount === 0) return 'The feed came back empty, so the previous data was kept.'
  if (previousCount >= 50 && newCount < previousCount * 0.5) return `The feed has ${newCount} rows against ${previousCount} yesterday, which looks like a partial copy, so the previous data was kept.`
  return null
}

/**
 * The smallest set of writes. existing: Map(key -> { fingerprint, removed? }). `key` names the field that identifies a row.
 * fullPull: items missing from the new data are returned in toRemove.
 */
export function planChanges(rows, existing, key, fingerprint, { fullPull = true } = {}) {
  const toUpsert = []
  const seen = new Set()
  let unchanged = 0
  for (const row of rows) {
    seen.add(row[key])
    const fp = fingerprint(row)
    const old = existing.get(row[key])
    if (!old || old.fingerprint !== fp || old.removed) toUpsert.push({ ...row, fingerprint: fp })
    else unchanged++
  }
  const toRemove = fullPull ? [...existing].filter(([k, e]) => !seen.has(k) && !e.removed).map(([k]) => k) : []
  return { toUpsert, unchanged, toRemove }
}

/** EX-APL items not ranged in any store, as `nav_items` rows: so Labels and Price check can still find them. No other status. */
export const unrangedItems = (items, ranged) =>
  items.filter((i) => !ranged.has(i.code) && i.status.trim().toUpperCase() === 'EX-APL').map((i) => ({ code: i.code, description: i.description, price: i.price, status: i.status, barcode: i.barcode }))

export const navItemFingerprint = (i) => hash([i.code, i.description, i.price, i.status, i.barcode])

/** A sudden mass removal is far more likely a partial response than a real clear-out. */
export const removalLooksWrong = (removeCount, activeCount) => activeCount > 0 && removeCount > Math.max(50, activeCount * 0.2)

/** OData filter for just our stores' locations, so NAV sends a few tens of thousands of rows instead of every location's. */
export const locationFilter = (field, codes) => (codes.length ? codes.map((c) => `${field} eq '${String(c).replace(/'/g, "''")}'`).join(' or ') : '')

// ---------- Offers (LS Retail Discount Offers) ----------
// Discount Offer List: one row per offer. Discount Offer Lines (page 99001595): the items in each offer and their offer price.
// The names are the services' field names; override with DYN_OFFERS_FIELD_MAP / DYN_OFFER_LINES_FIELD_MAP (JSON). Check them with --discover.
export const OFFER_FIELDS = {
  no: 'No', description: 'Description', status: 'Status', price_group: 'Price_Group', priority: 'Priority',
  type: 'Type', // Disc. Offer, Multibuy or Mix&Match: only a Disc. Offer sets an item's price
  starts: 'Starting_Date', ends: 'Ending_Date', // blank on HSW's offers: their dates are in the Validation Period
  period: 'Validation_Period_ID',
  member: null, // the service has no members-only field, so the name decides (memberByName). Name a field here if one is published
}
// Validation Periods (optional, DYN_VALIDATION_URL): the dates an offer runs. Override with DYN_VALIDATION_FIELD_MAP.
export const PERIOD_FIELDS = { id: 'ID', starts: 'Starting_Date', ends: 'Ending_Date' }

/** HSW names its member offers "... Members Offer" or "... MAS ..." (Members Always Save). */
export const memberByName = (description) => /\bmembers?\b|\bMAS\b/i.test(description)
export const OFFER_LINE_FIELDS = {
  offer_no: 'Offer_No', line_no: 'Line_No', type: 'Type', item_code: 'No', variant: 'Variant_Code', exclude: 'Exclude',
  price: 'Offer_Price_Including_VAT',
}

/** A NAV date as YYYY-MM-DD, or null for none (NAV sends a blank date as 0001-01-01). */
export function navDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''))
  return m && m[1] !== '0001' ? `${m[1]}-${m[2]}-${m[3]}` : null
}

/**
 * One OData row -> an offer. periods: Map(Validation Period ID -> { starts, ends }), used when the offer has no dates of its own.
 */
export function toOffer(row, F, periods = new Map()) {
  const description = str(row[F.description]) ?? ''
  const period = periods.get(str(row[F.period]) ?? '')
  return {
    no: String(row[F.no] ?? '').trim(),
    description,
    enabled: /^enabled$/i.test(String(row[F.status] ?? '').trim()),
    discount: F.type ? /^disc\.? ?offer$/i.test(String(row[F.type] ?? '').trim()) : true,
    price_group: str(row[F.price_group]),
    priority: num(row[F.priority]),
    starts: navDate(row[F.starts]) ?? period?.starts ?? null,
    ends: navDate(row[F.ends]) ?? period?.ends ?? null,
    member: F.member ? !!str(row[F.member]) : memberByName(description),
  }
}

/** Validation Period rows -> Map(ID -> { starts, ends }). */
export const toPeriods = (rows, F) => new Map(rows.map((r) => [str(r[F.id]) ?? '', { starts: navDate(r[F.starts]), ends: navDate(r[F.ends]) }]))

/**
 * Offers that can set a price today or later: Disc. Offers that are enabled, priced from RRP, and not already over. `today` is YYYY-MM-DD.
 * A Multibuy or Mix&Match never does: its lines carry deal prices (e.g. "buy one, get one free"), not the item's price.
 */
export const liveOffers = (offers, today) =>
  offers.filter((o) => o.no && o.enabled && o.discount && (!o.price_group || o.price_group.toUpperCase() === 'RRP') && (!o.ends || o.ends >= today))

/** One OData row -> an offer line, or null when it does not give one item a price (a product group, an excluded or variant line, no price). */
export function toOfferLine(row, F) {
  const line = {
    offer_no: String(row[F.offer_no] ?? '').trim(),
    line_no: num(row[F.line_no]),
    item_code: String(row[F.item_code] ?? '').trim(),
    price: Math.round(num(row[F.price]) * 100) / 100,
  }
  if (!/^item$/i.test(String(row[F.type] ?? '').trim()) || bool(row[F.exclude]) || str(row[F.variant])) return null
  return line.offer_no && line.item_code && line.price > 0 ? line : null
}

/** OData filter for the lines of these offers only. */
export const offerFilter = (field, nos) => nos.map((n) => `${field} eq '${String(n).replace(/'/g, "''")}'`).join(' or ')

// ---------- Purchase prices (what a store pays its vendor) ----------
// HSWorderApp_PurchasePrice: one row per vendor, item and date range. The sync picks ONE cost per store and item, for the vendor
// that store orders it from, and only that cost is written to Supabase. The price list itself never leaves the sync, so another
// vendor's cost (above all an outside supplier's cost for an item the stores order from MYHO001) can never reach the app.
export const PRICE_FIELDS = {
  vendor_no: 'Vendor_No', item_code: 'Item_No', starts: 'Starting_Date', ends: 'Ending_Date', cost: 'Direct_Unit_Cost',
  currency: 'Currency_Code', variant: 'Variant_Code', uom: 'Unit_of_Measure_Code', min_qty: 'Minimum_Quantity',
}

/**
 * Price rows -> Map("vendor|item" -> [{ starts, ends, cost }]). Kept out: foreign-currency lines (import costs), variant lines,
 * units other than EA, and quantity breaks (Minimum Quantity above 1: ordering has its own MOQ).
 */
export function priceLines(rows, F) {
  const byKey = new Map()
  for (const r of rows) {
    if (str(r[F.currency]) || str(r[F.variant]) || !/^(ea)?$/i.test(String(r[F.uom] ?? '').trim()) || num(r[F.min_qty]) > 1) continue
    const vendor = str(r[F.vendor_no]), item = str(r[F.item_code])
    if (!vendor || !item) continue
    const key = `${vendor}|${item}`
    byKey.set(key, [...(byKey.get(key) ?? []), { starts: navDate(r[F.starts]), ends: navDate(r[F.ends]), cost: Math.round(num(r[F.cost]) * 10000) / 10000 }])
  }
  return byKey
}

/**
 * The cost on `today` (YYYY-MM-DD) from one vendor's lines for one item, or null when none applies:
 *   1. a promotion: a start and an end date, today between them (the lowest if two overlap);
 *   2. else the normal cost: a start date and no end, the latest start that has begun;
 *   3. else the base cost: no start date (with no end, or an end still to come), the lowest.
 * A line whose end date has passed, or whose start is still to come, never counts.
 * Returns { cost, promoUntil, promoFrom, normal }: promoUntil and promoFrom are the promotion's end and start dates, and normal the cost
 * without the promotion (rule 2, else rule 3; null when there is none). All three are null when the cost is not a promotion.
 */
export function costOn(lines, today) {
  const on = (lines ?? []).filter((l) => (!l.starts || l.starts <= today) && (!l.ends || l.ends >= today))
  const promo = on.filter((l) => l.starts && l.ends).sort((a, b) => a.cost - b.cost)[0]
  const normal = on.filter((l) => l.starts && !l.ends).sort((a, b) => b.starts.localeCompare(a.starts))[0]
    ?? on.filter((l) => !l.starts).sort((a, b) => a.cost - b.cost)[0]
  if (promo) return { cost: promo.cost, promoUntil: promo.ends, promoFrom: promo.starts, normal: normal?.cost ?? null }
  return normal ? { cost: normal.cost, promoUntil: null, promoFrom: null, normal: null } : null
}
