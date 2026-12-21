import { describe, expect, it } from 'vitest'
import { checkPlan, extractConstraints, foldConstraints, swapRange } from './constraints'
import { expandShorthand } from './lingo'

const f = (q: string) => extractConstraints(q)

describe('extractConstraints: what the person restricted, read from their own words', () => {
  it('reads "starting with ELF" as a code prefix, and the period beside it', () => {
    const c = f('What are the sales of items starting with ELF over the last 8 weeks?')
    expect(c.items).toEqual([{ op: 'starts_with', value: 'ELF', implicit: false }])
    expect(c.weeks).toBe(8)
  })
  it('reads "last month" as the last 4 completed weeks, and a number of months the same way (never the default 8)', () => {
    expect(f('How are my sales for items starting with ELF for the last month?').weeks).toBe(4)
    expect(f('sales of ELF items over the past 3 months').weeks).toBe(13)
    expect(f('sales of ELF items over the last six months').weeks).toBe(26)
    expect(f('sales of ELF items over the last 12 weeks, not the last month').weeks).toBe(12) // weeks said outright win
    expect(f('How many units of PLT7007 have we sold last month').weeks).toBeUndefined() // one named item keeps its calendar month
    expect(f('sales of ELF items').weeks).toBeUndefined()
  })
  it.each([
    ['Sales of items that start with elf', 'ELF'],
    ['sales for items beginning with ELF', 'ELF'],
    ['Show sales of items whose code starts with ELF.', 'ELF'],
    ['items with prefix ELF last 8 weeks', 'ELF'],
    ['Sales of E L F items', 'ELF'],
  ])('%s', (q, v) => expect(f(q).items.map((x) => x.value)).toEqual([v]))

  it('treats a capitalised range word before items as an implicit prefix, and says it was implicit', () => {
    const c = f('Sales of ELF items over the last 8 weeks')
    expect(c.items).toEqual([{ op: 'starts_with', value: 'ELF', implicit: true }])
    expect(f('Top 10 ELF products by revenue').items[0]).toMatchObject({ value: 'ELF', implicit: true })
    expect(f('Weekly sales trends for ELF products').items[0].value).toBe('ELF')
  })
  it('does not invent a prefix from ordinary words', () => {
    for (const q of ['What are my sales?', 'Sales of all items last 8 weeks', 'Top 10 items', 'Show the best selling products', 'Sales for the last 8 weeks']) expect(f(q).items).toEqual([])
  })
  it('asks about a lower-case range word instead of guessing it is a code prefix, and ignores ordinary words', () => {
    expect(f('sales of elf items last 8 weeks').ambiguous).toEqual(['elf'])
    expect(f('sales for Elfa products').ambiguous).toEqual(['Elfa'])
    expect(f('weekly sales trend for ELF over 8 weeks').ambiguous).toEqual(['ELF'])
    for (const q of ['sales for GST last week', 'sales for the last 8 weeks', 'how many of ELF001 should I order', 'compare sales for HSW stores', 'sales of all items', 'sales of top items last 8 weeks', 'sales for these products', 'sales of promo items', 'Sales of ELF items']) expect(f(q).ambiguous, q).toEqual([])
  })
  it('keeps an exact item code distinct from a prefix', () => {
    expect(f('Sales of ELF001 last 8 weeks').items).toEqual([])
    expect(f('Sales of ELF001 last 8 weeks').exactCodes).toEqual(['ELF001'])
  })
  it('reads description words', () => {
    expect(f('Items containing "bamboo" in their description').items).toEqual([{ op: 'description_contains', value: 'bamboo', implicit: false }])
  })
  it('reads period spellings without touching codes', () => {
    expect(f('sales last8 weeks').weeks).toBe(8)
    expect(f('sales for the last eight weeks').weeks).toBe(8)
    expect(f('sales last 8 wks').weeks).toBe(8)
    expect(f('Actually 12 weeks').weeks).toBe(12)
    expect(f('Sales of ELF001 last 8 weeks').exactCodes).toEqual(['ELF001'])
  })
  it('reads stock thresholds, exclusive for "fewer than" and inclusive for "at most"', () => {
    expect(f('only those with fewer than 5 on hand').stock).toEqual({ op: 'lt', n: 5 })
    expect(f('ELF products with fewer than 5 units in stock').stock).toEqual({ op: 'lt', n: 5 })
    expect(f('items with less than 5 in stock').stock).toEqual({ op: 'lt', n: 5 })
    expect(f('items with 5 or fewer in stock').stock).toEqual({ op: 'lte', n: 5 })
    expect(f('items with at most 5 in stock').stock).toEqual({ op: 'lte', n: 5 })
  })
  it('reads an exclusion of incoming stock', () => {
    expect(f('Exclude anything on order').excludeOnOrder).toBe(true)
    expect(f('exclude incoming').excludeOnOrder).toBe(true)
  })
  it('reads a request for the items that did not sell', () => {
    for (const q of ['ELF products with zero sales', 'Which items starting with ELF had no sales over the last 8 weeks?', 'ELF items that have not sold', 'items starting with ELF that never sold']) expect(f(q).zeroSales, q).toBe(true)
    expect(f('Sales of items starting with ELF').zeroSales).toBe(false)
  })
  it('flags restrictive phrases it cannot honour instead of dropping them', () => {
    expect(f('Compare ELF sales against last year').unsupported).toContain('prior_year_item')
    expect(f('Top five ELF products by gross profit').unsupported).toContain('item_gp')
    expect(f('Sales of items starting with ELF').unsupported).toEqual([])
  })
})

describe('checkPlan: a plan is held to the question, not to itself', () => {
  const asks = f('What are the sales of items starting with ELF over the last 8 weeks?')
  const tool = { name: 'sales_by_items', filters: ['prefix', 'description'] as const }
  it('passes a plan that carries the prefix and the period', () => {
    expect(checkPlan(asks, 'sales_by_items', { prefix: 'ELF', weeks: 8 }, tool)).toEqual({ ok: true })
  })
  it('blocks the audited failure: sales_trend {weeks:8} for an ELF question', () => {
    const r = checkPlan(asks, 'sales_trend', { weeks: 8 }, undefined)
    expect(r.ok).toBe(false)
  })
  it('blocks a filtered tool whose prefix differs, or is missing', () => {
    expect(checkPlan(asks, 'sales_by_items', { weeks: 8 }, tool).ok).toBe(false)
    expect(checkPlan(asks, 'sales_by_items', { prefix: 'EL', weeks: 8 }, tool).ok).toBe(false)
  })
  it('blocks a different period than the person asked for', () => {
    expect(checkPlan(asks, 'sales_by_items', { prefix: 'ELF', weeks: 4 }, tool).ok).toBe(false)
  })
  it('blocks a tool that cannot filter at all, whatever its arguments', () => {
    expect(checkPlan(asks, 'get_item_sales', { item_code: 'ELF' }, undefined).ok).toBe(false)
  })
  it('does not interfere with a question that has no restriction', () => {
    expect(checkPlan(f('Sales for the last 8 weeks'), 'sales_trend', { weeks: 8 }, undefined)).toEqual({ ok: true })
  })
  it('blocks any plan for a restriction it cannot honour', () => {
    const r = checkPlan(f('Compare ELF sales against last year'), 'compare_weeks', {}, undefined)
    expect(r.ok).toBe(false)
  })
  it('holds a stock threshold and an on-order exclusion to the plan as well', () => {
    const c = f('Sales of items starting with ELF last 8 weeks, only those with fewer than 5 on hand, exclude anything on order')
    expect(checkPlan(c, 'sales_by_items', { prefix: 'ELF', weeks: 8 }, tool).ok).toBe(false)
    expect(checkPlan(c, 'sales_by_items', { prefix: 'ELF', weeks: 8, stock_below: 5, exclude_on_order: 1 }, tool)).toEqual({ ok: true })
  })

  it('a reply that swaps the range keeps everything else already asked for', () => {
    const base = ['sales of items starting with ELF over the last 8 weeks', 'only fewer than 5 on hand']
    for (const q of ['now ABC instead', 'sorry I meant ABC not ELF', 'try ABC']) {
      const c = foldConstraints([...base, q], () => true)
      expect(c.items, q).toEqual([{ op: 'starts_with', value: 'ABC', implicit: false }])
      expect(c.weeks, q).toBe(8)
      expect(c.stock, q).toEqual({ op: 'lt', n: 5 })
    }
    for (const q of ['now twelve weeks', 'make it 12 weeks', 'make it that']) expect(swapRange(q), q).toBeNull()
  })
})

describe('typing slips around a range are read as meant', () => {
  it.each(['items atarting withHSW', 'items starting withHSW', 'items atarting with HSW', 'sales of items strating with HSW'])('"%s" is items starting with HSW', (q) => {
    expect(extractConstraints(q).items).toEqual([{ op: 'starts_with', value: 'HSW', implicit: false }])
  })
  it('a word that only begins with "with" is left alone', () => expect(extractConstraints('items withdrawn last week').items).toEqual([]))
})

describe('a span of months said another way', () => {
  it.each([['sales over 1 month for items starting with HSW', 4], ['items starting with HSW for a month', 4], ['items starting with HSW over two months', 9], ['items starting with HSW over 3 months', 13]])('"%s" is %i weeks', (q, w) => expect(extractConstraints(q).weeks).toBe(w))
  it('the question from the screenshot, typed with slips, reads as HSW items over 4 weeks', () => {
    const c = extractConstraints(expandShorthand('can yoiu create a line cahrt? with sales over 1 moinnth for all the itemms s startaing with HSW'))
    expect(c.items).toEqual([{ op: 'starts_with', value: 'HSW', implicit: false }]); expect(c.weeks).toBe(4)
  })
})

describe('items with no sales, said the way people say it', () => {
  it.each(['list the items that did not had any sales in last 1 month?', 'items that did not have any sales in the last month', 'which items haven\'t had sales over a month', 'items without sales last month', 'items with 0 sales in the last month'])('"%s" is the no-sales list over 4 weeks', (q) => {
    const c = extractConstraints(expandShorthand(q)); expect(c.zeroSales).toBe(true); expect(c.weeks).toBe(4)
  })
  it('a question about sales that is not about none stays as it was', () => expect(extractConstraints('items that had sales last month').zeroSales).toBe(false))
})
