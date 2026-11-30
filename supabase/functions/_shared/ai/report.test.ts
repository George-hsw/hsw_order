// The sales report: the words decide the grouping and filters, and every figure and remark is code.
import { describe, expect, it } from 'vitest'
import { buildReport, parseReport, reportText } from './report'
import { checkOutput } from './guards'
import { reportCsv } from '../../../../src/lib/ai/chartFor'

const dims = { category: ['Kitchen', 'Beach', 'Picnic'], division: ['Home', 'Outdoor'], status: ['ACTIVE', 'NEW', 'TOS'] }
const ask = (q: string) => parseReport(q, dims)

describe('reading what report was asked for', () => {
  it.each([['What are my sales?'], ['most sold item this month'], ['create a new quote']])('%s: not a report', (q) => { expect(ask(q)).toBeNull() })
  it.each([['Sales report', { by: 'category' }], ['sales by vendor last week', { by: 'vendor' }], ['top suppliers this month', { by: 'vendor' }], ['sales breakdown by division', { by: 'division' }], ['sales by status', { by: 'status' }], ['sales by item for vendor V100', { by: 'item', vendor: 'V100' }]])('%s', (q, want) => { expect(ask(q)).toMatchObject(want) })
  it.each([
    ['vendor V100 sales for the last 4 weeks', { vendor: 'V100', by: 'item' }],
    ['how are Kitchen sales', { category: 'Kitchen', by: 'item' }],
    ['Outdoor sales by category', { division: 'Outdoor', by: 'category' }],
    ['sales of NEW items', { status: 'NEW', by: 'item' }],
    ['status TOS sales by vendor', { status: 'TOS', by: 'vendor' }],
    ['least sold categories', { by: 'category', lowest: true }],
  ])('%s', (q, want) => { expect(ask(q)).toMatchObject(want) })
  it('a name that does not exist is said back with the ones that do, never ignored', () => {
    expect(ask('sales for category Bedroom')).toEqual({ unknown: expect.stringMatching(/no category called “bedroom”.*Kitchen/) })
  })
})

const data = [
  { key: 'V1', label: 'V1', qty: 30, net_sales: 900, prev_qty: 10, prev_sales: 300, items: 3 },
  { key: 'V2', label: 'V2', qty: 10, net_sales: 100, prev_qty: 40, prev_sales: 500, items: 1 },
]
describe('building the report', () => {
  const built = buildReport({ by: 'vendor', lowest: false }, data, true, 'week 45', '')
  const text = reportText(built.rows, { ...built.summary, week: 45 }, built.report, '2026-11-29T23:59:59.000Z')
  it('totals, shares, changes and the biggest movers are worked out in code', () => {
    expect(built.summary).toMatchObject({ total_sales: 1000, total_units: 40, previous_sales: 800, change_pct_size: 25, items_sold: 4 })
    expect(built.rows[0]).toMatchObject({ label: 'Vendor V1', share_pct: 90, change: 600, change_pct: 200 })
    expect(built.report).toMatchObject({ direction: 'up', rise: { label: 'Vendor V1', change: 600 }, fall: { label: 'Vendor V2', change: 400 } })
    expect(text).toContain('Total $1,000 from 40 units. The period before: $800, up 25%.'); expect(text).toContain('- Vendor V2: $100 (10% of the total), 10 units, down 80%')
  })
  it('every figure in the words passes the answer check', () => {
    const result = { ...built, summary: { ...built.summary, week: 45 }, as_of: '2026-11-29T23:59:59.000Z', row_count: 2 }
    expect(checkOutput(text, { results: [result], question: 'sales by vendor', otherStores: [], session: { userId: 'u', email: 'a@b.c', roles: ['admin'], storeIds: [], storeId: null, admin: true }, relevance: false })).toMatchObject({ ok: true })
  })
  it('without the weeks before, no change is shown and that is said', () => {
    const b = buildReport({ by: 'vendor', lowest: false }, data, false, 'week 45', '')
    expect(b.rows[0]).not.toHaveProperty('change'); expect(reportText(b.rows, b.summary, b.report, 'now')).toContain('no comparison')
  })
  it('offers the other groupings, keeping the filters and the period', () => {
    const b = buildReport({ by: 'item', lowest: false, vendor: 'V1' }, data, false, 'the last 4 weeks', 'for the last 4 weeks')
    expect(b.report.follow.map((f) => f.question)).toContain('Sales report by category, vendor V1, for the last 4 weeks')
    for (const f of b.report.follow) expect(ask(f.question)).toMatchObject({ vendor: 'V1' })
  })
  it('points out concentration, the biggest decliners, what stopped selling and what is new', () => {
    const row = (k: string, now: number, before: number) => ({ key: k, label: k, qty: now ? 1 : 0, net_sales: now, prev_qty: before ? 1 : 0, prev_sales: before, items: 1 })
    const b = buildReport({ by: 'vendor', lowest: false }, [row('A', 500, 900), row('B', 200, 300), row('C', 100, 100), row('D', 100, 0), row('E', 50, 50), row('F', 50, 0), row('G', 0, 400)], true, 'week 45', '')
    expect(b.report.insights.join(' ')).toBe('The top 5 vendors make up 95% of sales. Falling the most: Vendor A (down $400); Vendor B (down $100). Nothing sold this period from 1 that sold before ($400), led by Vendor G. New this period: 2, worth $150.')
    const result = { ...b, summary: { ...b.summary, week: 45 }, as_of: 'now', row_count: b.rows.length }
    expect(checkOutput(reportText(b.rows, result.summary, b.report, 'now'), { results: [result], question: 'q', otherStores: [], session: { userId: 'u', email: 'a@b.c', roles: ['admin'], storeIds: [], storeId: null, admin: true }, relevance: false })).toMatchObject({ ok: true })
  })
  it.each([['which store sold the most?'], ['compare the stores'], ['sales by store']])('%s is a report by store', (q) => { expect(ask(q)).toMatchObject({ by: 'store' }) })
  it('the download holds plain numbers and no cell can run as a formula', () => {
    const csv = reportCsv([{ key: 'A1', label: '=HYPERLINK("x")', net_sales: -5, share_pct: 1, qty: 2 }], false)
    expect(csv.split('\r\n')[1]).toBe('A1,"\'=HYPERLINK(""x"")",-5,1,2')
  })
})
