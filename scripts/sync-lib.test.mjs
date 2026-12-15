import { describe, expect, it } from 'vitest'
import { ITEM_FIELDS, PRICE_FIELDS, costOn, priceLines, OFFER_FIELDS, OFFER_LINE_FIELDS, PERIOD_FIELDS, liveOffers, memberByName, toPeriods, offerFilter, toOffer, toOfferLine, STOCK_FIELDS, bool, groupStock, itemFingerprint, locationFilter, num, planChanges, removalLooksWrong, stockFingerprint, storeProblem, toItem, toStock, unrangedItems } from './sync-lib.mjs'

describe('values', () => {
  it('reads NAV numbers and Yes/No', () => {
    expect(num('1,250.5')).toBe(1250.5)
    expect(num(null)).toBe(0)
    expect(num('x', null)).toBeNull()
    expect(bool('Yes')).toBe(true)
    expect(bool('No')).toBe(false)
    expect(bool(true)).toBe(true)
    expect(bool(undefined)).toBe(false)
  })
})

describe('items', () => {
  it('keeps item numbers as text, leading zeros and all', () => {
    const i = toItem({ No: '00123', Description: ' Soap dish ', Unit_Price_Including_VAT: '12.949', Exclude_from_Replenishment: true, BarcodeNo: '', Minimum_Order_Quantity: 6, Store_Cost: 5.12 }, ITEM_FIELDS)
    expect(i).toMatchObject({ code: '00123', description: 'Soap dish', price: 12.95, exclude_from_replen: true, blocked: false, barcode: null, _moq: 6, _store_cost: 5.12 })
  })
  it('a changed field changes the fingerprint, an unrelated one does not', () => {
    const a = toItem({ No: 'A', Description: 'x' }, ITEM_FIELDS)
    expect(itemFingerprint(a)).toBe(itemFingerprint({ ...a, _moq: 6 }))
    expect(itemFingerprint(a)).not.toBe(itemFingerprint({ ...a, blocked: true }))
  })
  it('an item is on promotion when its Shelf No. has a value', () => {
    expect(toItem({ No: 'A', Shelf_No: ' KITCHEN ' }, ITEM_FIELDS).promotion).toBe('KITCHEN')
    expect(toItem({ No: 'A', Shelf_No: '   ' }, ITEM_FIELDS).promotion).toBeNull()
    expect(toItem({ No: 'A' }, ITEM_FIELDS).promotion).toBeNull()
  })
  it('a promotion changes the fingerprint only when there is one, so items without one keep their old fingerprint', () => {
    const a = toItem({ No: 'A', Description: 'x' }, ITEM_FIELDS)
    expect(itemFingerprint(a)).toBe(itemFingerprint({ ...a, promotion: null }))
    expect(itemFingerprint(a)).not.toBe(itemFingerprint({ ...a, promotion: 'KITCHEN' }))
  })
})

describe('stock', () => {
  const items = new Map([['A1', { _moq: 6, _store_cost: 5.12 }]])
  it('takes MOQ and cost from the item list when the stock service has none', () => {
    const s = toStock({ Item_No: 'A1', Location_Code: '14122', Inventory: 6, Quantity_on_Purchase_Order: '2', Quantity_in_Transfer_In: 4, Unavailable_Qty: 1, Vendor_No: 'MYHO001' }, STOCK_FIELDS, items)
    expect(s).toMatchObject({ location: '14122', inventory: 6, qty_on_po: 2, transfer_in: 4, unavailable: 1, moq: 6, store_cost: 5.12, vendor_no: 'MYHO001', po_blocked: false })
    expect(s).not.toHaveProperty('sales_qty') // never overwrite uploaded sales
  })
  it('falls back to MOQ 1 and cost 0 when neither has them', () => {
    expect(toStock({ Item_No: 'A1', Location_Code: '14122', Inventory: 6, Qty_Sold_not_Posted: 2 }, STOCK_FIELDS, items).qty_sold_not_posted).toBe(2)
    expect(toStock({ Item_No: 'ZZ', Location_Code: '1' }, STOCK_FIELDS, new Map())).toMatchObject({ moq: 1, store_cost: 0 })
  })
  it('groups by store, and keeps out unknown locations, variants and unknown items', () => {
    const stores = [{ id: 's1', code: '14122' }, { id: 's2', code: '12064' }]
    const mk = (location, item_code, variant = null) => ({ location, item_code, variant, inventory: 1 })
    const { byStore, skipped } = groupStock([mk('14122', 'A1'), mk('14122', 'A2'), mk('99999', 'A1'), mk('12064', 'A1', 'RED'), mk('12064', 'NOPE'), mk('12064', 'A1')], stores, new Set(['A1', 'A2']))
    expect([...byStore.get('s1').rows.keys()]).toEqual(['A1', 'A2'])
    expect([...byStore.get('s2').rows.keys()]).toEqual(['A1'])
    expect(skipped).toEqual({ unknownLocation: 1, variant: 1, unknownItem: 1 })
  })
  it('reports an item that appears twice for one store', () => {
    const { byStore } = groupStock([{ location: '1', item_code: 'A1' }, { location: '1', item_code: 'A1' }], [{ id: 's', code: '1' }], new Set(['A1']))
    expect(byStore.get('s').duplicates).toEqual(['A1'])
  })
})

describe('location filter', () => {
  it('asks NAV for just our stores', () => {
    expect(locationFilter('Location_Code', ['14122', '12064'])).toBe("Location_Code eq '14122' or Location_Code eq '12064'")
    expect(locationFilter('Location_Code', [])).toBe('')
  })
})

describe('keeping yesterday when today looks wrong', () => {
  it('refuses duplicates, an empty feed and a feed that halved', () => {
    expect(storeProblem(100, 100, ['A1'])).toMatch(/more than once/)
    expect(storeProblem(0, 100, [])).toMatch(/empty/)
    expect(storeProblem(40, 100, [])).toMatch(/partial/)
    expect(storeProblem(95, 100, [])).toBeNull()
    expect(storeProblem(10, 20, [])).toBeNull() // small stores are not judged by the 50% rule
    expect(storeProblem(5, 0, [])).toBeNull() // first sync
  })
  it('refuses a mass removal', () => {
    expect(removalLooksWrong(30, 100)).toBe(false)
    expect(removalLooksWrong(3000, 10000)).toBe(true)
  })
})

describe('planChanges', () => {
  const row = (item_code, inventory) => ({ item_code, inventory, qty_on_po: 0, transfer_in: 0, unavailable: 0, moq: 1, store_cost: 0, sales_qty: 0, vendor_no: null, po_blocked: false })
  it('writes only new and changed rows, and lists what has gone', () => {
    const a = row('A', 1), b = row('B', 2)
    const existing = new Map([['A', { fingerprint: stockFingerprint(a) }], ['B', { fingerprint: 'old' }], ['C', { fingerprint: 'x' }], ['D', { fingerprint: 'y', removed: true }]])
    const plan = planChanges([a, b, row('E', 5)], existing, 'item_code', stockFingerprint)
    expect(plan.toUpsert.map((r) => r.item_code)).toEqual(['B', 'E'])
    expect(plan.unchanged).toBe(1)
    expect(plan.toRemove).toEqual(['C'])
  })
})

describe('unrangedItems', () => {
  it('keeps every item no store ranges, whatever its status, and only the label fields', () => {
    const item = (code, status) => ({ code, description: `${code} desc`, price: 279, status, barcode: `93${code}`, vendor_no: 'MADR001', _moq: 1 })
    const rows = unrangedItems([item('A', 'ACTIVE'), item('MAD26142', 'NON-APL'), item('X', 'XNRX')], new Set(['A']))
    expect(rows).toEqual([
      { code: 'MAD26142', description: 'MAD26142 desc', price: 279, status: 'NON-APL', barcode: '93MAD26142' },
      { code: 'X', description: 'X desc', price: 279, status: 'XNRX', barcode: '93X' },
    ])
  })
})

describe('offers', () => {
  const row = { No: 'BF2026', Description: ' Black Friday ', Type: 'Disc. Offer', Status: 'Enabled', Price_Group: 'RRP', Priority: '130', Validation_Period_ID: '0101', Starting_Date: '2026-11-24', Ending_Date: '2026-12-01' }
  it('reads an offer, with blank NAV dates as none', () => {
    expect(toOffer(row, OFFER_FIELDS)).toEqual({ no: 'BF2026', description: 'Black Friday', enabled: true, discount: true, price_group: 'RRP', priority: 130, starts: '2026-11-24', ends: '2026-12-01', member: false })
    expect(toOffer({ ...row, Ending_Date: '0001-01-01' }, OFFER_FIELDS)).toMatchObject({ ends: null })
  })
  it('takes the dates from the Validation Period when the offer has none', () => {
    const periods = toPeriods([{ ID: '0101', Starting_Date: '2026-11-20', Ending_Date: '2026-12-02' }, { ID: '0102', Starting_Date: '0001-01-01', Ending_Date: '0001-01-01' }], PERIOD_FIELDS)
    const blank = { ...row, Starting_Date: '0001-01-01', Ending_Date: '0001-01-01' }
    expect(toOffer(blank, OFFER_FIELDS, periods)).toMatchObject({ starts: '2026-11-20', ends: '2026-12-02' })
    expect(toOffer({ ...blank, Validation_Period_ID: '0102' }, OFFER_FIELDS, periods)).toMatchObject({ starts: null, ends: null })
    expect(toOffer(row, OFFER_FIELDS, periods)).toMatchObject({ starts: '2026-11-24', ends: '2026-12-01' }) // its own dates win
  })
  it('knows a member offer by its name', () => {
    for (const d of ['Members Always Save', 'Simplehuman Members Offer', 'Dreamfarm MAS Offer 2025-26 V3', 'April 2022 Member Offers']) expect(memberByName(d)).toBe(true)
    for (const d of ['Pantry Offer 2026', 'MeshWorks Clearance Offer', 'Christmas Sale']) expect(memberByName(d)).toBe(false)
  })
  it('keeps enabled RRP offers that have not ended', () => {
    const o = (p) => toOffer({ ...row, ...p }, OFFER_FIELDS)
    const kept = liveOffers([o({}), o({ No: 'OFF', Status: 'Disabled' }), o({ No: 'OLD', Ending_Date: '2026-11-30' }), o({ No: 'MEM', Price_Group: 'MEMBER' }), o({ No: 'OPEN', Ending_Date: '0001-01-01' }), o({ No: 'MIX', Type: 'Mix&Match' }), o({ No: 'MULTI', Type: 'Multibuy' })], '2026-12-01')
    expect(kept.map((x) => x.no)).toEqual(['BF2026', 'OPEN']) // a Multibuy or Mix&Match never sets a price
  })
  it('keeps only item lines with a price', () => {
    const l = { Offer_No: 'BF2026', Line_No: 10000, Type: 'Item', No: 'PLF013', Variant_Code: '', Exclude: false, Offer_Price_Including_VAT: 16.949 }
    expect(toOfferLine(l, OFFER_LINE_FIELDS)).toEqual({ offer_no: 'BF2026', line_no: 10000, item_code: 'PLF013', price: 16.95 })
    expect(toOfferLine({ ...l, Type: 'Product Group' }, OFFER_LINE_FIELDS)).toBeNull()
    expect(toOfferLine({ ...l, Exclude: true }, OFFER_LINE_FIELDS)).toBeNull()
    expect(toOfferLine({ ...l, Variant_Code: 'RED' }, OFFER_LINE_FIELDS)).toBeNull()
    expect(toOfferLine({ ...l, Offer_Price_Including_VAT: 0 }, OFFER_LINE_FIELDS)).toBeNull()
  })
  it('filters lines to the offers asked for', () => {
    expect(offerFilter('Offer_No', ['A', "B'1"])).toBe("Offer_No eq 'A' or Offer_No eq 'B''1'")
  })
})

describe('purchase prices', () => {
  // JOS1000011 from JOSE001, as in NAV
  const rows = [
    [null, '2026-08-30', 22.06], ['2025-02-03', '2025-03-14', 19.85], ['2026-06-15', '2026-07-31', 19.85],
    ['2026-08-31', null, 25.74], ['2026-10-19', '2026-11-30', 21.88],
  ].map(([s, e, c]) => ({ Vendor_No: 'JOSE001', Item_No: 'JOS1000011', Starting_Date: s ?? '0001-01-01', Ending_Date: e ?? '0001-01-01', Direct_Unit_Cost: c, Currency_Code: '', Variant_Code: '', Unit_of_Measure_Code: 'EA', Minimum_Quantity: 0 }))
  const lines = priceLines(rows, PRICE_FIELDS).get('JOSE001|JOS1000011')
  it('picks the promotion, else the newest normal cost, else the base cost', () => {
    expect(costOn(lines, '2026-12-08')).toEqual({ cost: 25.74, promoUntil: null, promoFrom: null, normal: null }) // normal from 31 Aug; the promotion ended 30 Nov
    expect(costOn(lines, '2026-11-20')).toEqual({ cost: 21.88, promoUntil: '2026-11-30', promoFrom: '2026-10-19', normal: 25.74 }) // promotion; normal is the start-only line
    expect(costOn(lines, '2026-07-01')).toEqual({ cost: 19.85, promoUntil: '2026-07-31', promoFrom: '2026-06-15', normal: 22.06 }) // normal is the base line (no dates)
    expect(costOn(lines, '2026-08-15')).toEqual({ cost: 22.06, promoUntil: null, promoFrom: null, normal: null }) // base, until its end date
    expect(costOn(lines, '2026-08-31')).toEqual({ cost: 25.74, promoUntil: null, promoFrom: null, normal: null })
  })
  it('a newer normal cost replaces an older one, and a start still to come never counts', () => {
    const l = [{ starts: '2025-01-01', ends: null, cost: 10 }, { starts: '2026-01-01', ends: null, cost: 12 }, { starts: '2027-01-01', ends: null, cost: 15 }]
    expect(costOn(l, '2026-12-08')).toEqual({ cost: 12, promoUntil: null, promoFrom: null, normal: null })
  })
  it('no line that applies means no cost', () => {
    expect(costOn([{ starts: '2025-01-01', ends: '2025-02-01', cost: 9 }], '2026-12-08')).toBeNull()
    expect(costOn(undefined, '2026-12-08')).toBeNull()
  })
  it('keeps only AUD, single-unit EA lines for one item, per vendor', () => {
    const base = { Item_No: 'CLO1000', Starting_Date: '0001-01-01', Ending_Date: '0001-01-01', Currency_Code: '', Variant_Code: '', Unit_of_Measure_Code: 'EA', Minimum_Quantity: 0 }
    const m = priceLines([
      { ...base, Vendor_No: 'MYHO001', Direct_Unit_Cost: 30 }, { ...base, Vendor_No: 'CLOU001', Direct_Unit_Cost: 12 },
      { ...base, Vendor_No: 'CLOU001', Direct_Unit_Cost: 5, Currency_Code: 'USD' }, { ...base, Vendor_No: 'CLOU001', Direct_Unit_Cost: 4, Minimum_Quantity: 6 },
      { ...base, Vendor_No: 'CLOU001', Direct_Unit_Cost: 3, Unit_of_Measure_Code: 'CTN' },
    ], PRICE_FIELDS)
    expect(m.get('MYHO001|CLO1000')).toEqual([{ starts: null, ends: null, cost: 30 }])
    expect(m.get('CLOU001|CLO1000')).toEqual([{ starts: null, ends: null, cost: 12 }])
  })
})

describe('store cost from purchase prices', () => {
  const items = new Map([['CLO1000', { vendor_no: 'CLOU001', _store_cost: 9.5 }]])
  const lines = new Map([['MYHO001|CLO1000', [{ starts: null, ends: null, cost: 30 }]], ['CLOU001|CLO1000', [{ starts: '2026-12-01', ends: '2026-12-31', cost: 12 }]]])
  const row = (vendor) => ({ Item_No: 'CLO1000', Location_Code: '13931', Vendor_No: vendor, Inventory: 1 })
  it('uses only the vendor the store orders from: a MYHO001 store never gets the outside supplier cost', () => {
    expect(toStock(row('MYHO001'), STOCK_FIELDS, items, { lines, today: '2026-12-08' })).toMatchObject({ store_cost: 30, cost_promo_until: null })
    expect(toStock(row('CLOU001'), STOCK_FIELDS, items, { lines, today: '2026-12-08' })).toMatchObject({ store_cost: 12, cost_promo_until: '2026-12-31', cost_promo_from: '2026-12-01', normal_cost: null })
  })
  it('falls back to the item vendor, and gives no cost when that vendor has no line', () => {
    expect(toStock(row(''), STOCK_FIELDS, items, { lines, today: '2026-12-08' })).toMatchObject({ store_cost: 12 })
    expect(toStock(row('OTHER01'), STOCK_FIELDS, items, { lines, today: '2026-12-08' })).toMatchObject({ store_cost: 0, cost_promo_until: null })
  })
  it('without purchase prices keeps the Retail Items cost, and sends no promotion field', () => {
    const s = toStock(row('MYHO001'), STOCK_FIELDS, items)
    expect(s.store_cost).toBe(9.5)
    expect('cost_promo_until' in s).toBe(false)
  })
})
