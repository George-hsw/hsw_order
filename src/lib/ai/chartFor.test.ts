import { describe, expect, it } from 'vitest'
import { asksLine, chartAsk, chartFor, dollars, reshape, shaped, type ChartSpec } from './chartFor'

describe('chartFor: every bar is a number from the rows', () => {
  const trend = [{ fy: 2026, week: 45, ty_sales: 33440, ly_sales: 31100 }, { fy: 2026, week: 44, ty_sales: 39900, ly_sales: 35000 }, { fy: 2026, week: 43, ty_sales: 38000, ly_sales: 0 }]
  it('sales_trend: oldest week first, this year beside last year, with a table that matches', () => {
    const c = chartFor('sales_trend', { rows: trend })!
    expect(c.kind).toBe('columns')
    if (c.kind !== 'columns') return
    expect(c.cats).toEqual(['W43', 'W44', 'W45']); expect(c.series.map((s) => s.name)).toEqual(['This year', 'Last year'])
    expect(c.series[0].values).toEqual([38000, 39900, 33440]); expect(c.series[1].values).toEqual([0, 35000, 31100])
    expect(c.table.rows[2]).toEqual(['Week 45', '$33,440', '$31,100'])
  })
  it('sales_trend with no last-year figures draws one series only; one week or none is no chart', () => {
    const c = chartFor('sales_trend', { rows: trend.map((r) => ({ ...r, ly_sales: 0 })) })!
    expect(c.kind === 'columns' && c.series).toHaveLength(1)
    expect(chartFor('sales_trend', { rows: [trend[0]] })).toBeNull(); expect(chartFor('sales_trend', { rows: [] })).toBeNull()
  })
  it('compare_weeks: last year, the week before and this week, leaving out what is missing', () => {
    const c = chartFor('compare_weeks', { rows: [{ ty_sales: 33440, prev_sales: 39900, ly_sales: 31100 }] })!
    expect(c.kind === 'columns' && [c.cats, c.series[0].values]).toEqual([['Same week last year', 'Week before', 'This week'], [31100, 39900, 33440]])
    const some = chartFor('compare_weeks', { rows: [{ ty_sales: 100 }] })
    expect(some).toBeNull() // a single bar is not a comparison
  })
  it('item_movers: bars by size of change, rises and falls told apart by tone and sign', () => {
    const c = chartFor('item_movers', { rows: [{ item_code: 'Z1', description: 'Zed tub', sales_change: 600 }, { item_code: 'Z2', description: 'Zee crate', sales_change: -500 }] })!
    expect(c.kind === 'bars' && c.rows.map((r) => [r.label, r.value, r.text, r.tone])).toEqual([['Z1', 600, '+$600', 'ty'], ['Z2', 500, '−$500', 'ly']])
  })
  it('outlook: the weeks so far, then 13 expected weeks at the recent average, in units for an item and dollars for the store', () => {
    const item = chartFor('item_outlook', { rows: [{ item_code: 'ECH100', rate_per_week: 7.2, weekly: [6, 6, 6, 6, 6, 6, 6, 6, 6, 10, 10, 10, 10] }] })!
    expect(item.kind === 'columns' && [item.cats.length, item.cats[12], item.cats[13], item.series[1].values.slice(13, 16), item.money]).toEqual([26, 'now', '+1', [7.2, 7.2, 7.2], false])
    const store = chartFor('sales_outlook', { rows: [{ average_weekly_sales: 11538.46, weekly: [10000, 10000, 10000, 15000] }] })!
    expect(store.kind === 'columns' && store.money).toBe(true)
    expect(chartFor('sales_outlook', { rows: [{ average_weekly_sales: 5, weekly: [1, 2] }] })).toBeNull() // too little history to draw
  })
  it('quote_summary: counts by type and state, skipping empty ones', () => {
    const c = chartFor('quote_summary', { rows: [{ doc_type: 'Quote', status: 'open', count: 3 }, { doc_type: 'Tax Invoice', status: 'overdue', count: 0 }, { doc_type: 'Tax Invoice', status: 'unpaid', count: 2 }] })!
    expect(c.kind === 'bars' && c.rows.map((r) => [r.label, r.sub, r.value])).toEqual([['Quote', 'open', 3], ['Tax Invoice', 'unpaid', 2]])
  })
  it('a tool with nothing worth drawing, and rows with bad numbers, never make a chart or a NaN', () => {
    expect(chartFor('get_stock', { rows: [{ item_code: 'A' }] })).toBeNull()
    const c = chartFor('sales_trend', { rows: [{ week: 2, ty_sales: 'oops' }, { week: 3, ty_sales: 10 }] })!
    expect(c.kind === 'columns' && c.series[0].values).toEqual([10, 0])
  })
  it('stock, top items, orders and store usage: ranked bars from the rows, only when there are two or more to compare', () => {
    const stock = chartFor('get_stock', { rows: [{ item_code: 'A1', actual_stock: 2 }, { item_code: 'B2', actual_stock: 0 }, { item_code: 'C3', actual_stock: 9 }] })!
    expect(stock.kind === 'bars' && stock.rows.map((r) => [r.label, r.value, r.text])).toEqual([['A1', 2, '2'], ['C3', 9, '9']]) // zero is left out
    expect(chartFor('get_stock', { rows: [{ item_code: 'A1', actual_stock: 5 }] })).toBeNull()
    const items = chartFor('get_item_sales', { rows: [{ item_code: 'Z1', description: 'Zed', qty: 1234 }, { item_code: 'Z2', description: 'Zee', qty: 12 }] })!
    expect(items.kind === 'bars' && items.rows.map((r) => r.text)).toEqual(['1,234', '12'])
    const orders = chartFor('get_orders', { rows: [{ nav_ref: 'PO1', status: 'open', units: 40 }, { nav_ref: '', created_at: '2026-11-20T01:00:00Z', status: 'copied', units: 5 }] })!
    expect(orders.kind === 'bars' && orders.rows.map((r) => [r.label, r.sub, r.value])).toEqual([['PO1', 'open', 40], ['2026-11-20', 'copied', 5]])
    const use = chartFor('analytics_by_store', { rows: [{ store: 'Artarmon', events: 90 }, { store: 'Bondi', events: 'x' }] })
    expect(use).toBeNull() // one real bar is not a comparison, and a bad number is never a NaN
  })
  it('avg_sales: weeks drawn oldest first whatever order the tool lists them in', () => {
    const c = chartFor('avg_sales', { rows: [{ fy: 2026, week: 45, ty_sales: 3 }, { fy: 2026, week: 43, ty_sales: 1 }, { fy: 2026, week: 44, ty_sales: 2 }] })!
    expect(c.kind === 'columns' && [c.cats, c.series[0].values]).toEqual([['W43', 'W44', 'W45'], [1, 2, 3]])
  })
  it('dollars are whole dollars with separators', () => { expect(dollars(1234567.6)).toBe('$1,234,568'); expect(dollars(-500)).toBe('−$500') })
  it('draws the weekly series from its own rows, labelled with its scope, and not without evidence or for a store-wide shape', () => {
    const rows = [{ week_key: 202634, week_to: '2026-08-30', net_sales: 400, units: 4 }, { week_key: 202635, week_to: '2026-09-06', net_sales: 800, units: 8 }, { week_key: 202636, week_to: '2026-09-13', net_sales: 0, units: 0 }]
    const ev = { filters: [{ field: 'item_code', op: 'starts_with', value: 'ELF' }], weeks: { asked: 3, covered: 3, missing: [] }, matched: 2, totals: { net_sales: 1200, units: 12 } }
    const c = chartFor('sales_series', { rows, evidence: ev })!
    expect(c.kind).toBe('columns')
    if (c.kind === 'columns') { expect(c.series[0].values).toEqual([400, 800, 0]); expect(c.cats).toEqual(['30 Aug', '6 Sep', '13 Sep']); expect(c.sub).toContain('items starting with ELF'); expect(c.sub).toContain('3 of 3 weeks') }
    expect(chartFor('sales_series', { rows })).toBeNull() // no evidence of what it is: no chart
    expect(chartFor('sales_series', { rows, evidence: { ...ev, matched: 0, totals: { net_sales: 0, units: 0 } } })).toBeNull()
    const gap = chartFor('sales_series', { rows, evidence: { ...ev, weeks: { asked: 4, covered: 3, missing: [{}] } } })!
    expect(gap.sub).toContain('1 not loaded and left out')
  })
  it('draws a grouped series as bars per group with the week-by-group table', () => {
    const rows = [{ week_key: 1, week_to: '2026-10-04', group: 'Shelving', net_sales: 300, units: 3 }, { week_key: 1, week_to: '2026-10-04', group: 'Boxes', net_sales: 100, units: 1 }, { week_key: 2, week_to: '2026-10-11', group: 'Shelving', net_sales: 200, units: 2 }, { week_key: 2, week_to: '2026-10-11', group: 'Boxes', net_sales: 0, units: 0 }]
    const c = chartFor('sales_series', { rows, evidence: { filters: [{ field: 'group_by', op: 'eq', value: 'category' }], weeks: { asked: 2, covered: 2, missing: [] }, matched: 3, totals: { net_sales: 600, units: 6 } } })!
    expect(c.kind).toBe('bars')
    if (c.kind === 'bars') { expect(c.rows.map((r) => [r.label, r.value])).toEqual([['Shelving', 500], ['Boxes', 100]]); expect(c.table.head).toEqual(['Week ending', 'Shelving', 'Boxes']); expect(c.table.rows[1]).toEqual(['11 Oct', '$200', '$0']) }
  })
})

describe('asking for the chart just shown in another shape', () => {
  it.each([
    ['Line chart?', 'line'], ['line chart', 'line'], ['show that as a line', 'line'], ['Can you show it as a line graph please?', 'line'], ['make it a line chart', 'line'], ['can yoiu create a line cahrt?', 'line'], ['could you plot it as a line', 'line'],
    ['bar chart', 'columns'], ['show it as bars', 'columns'], ['column chart please', 'columns'], ['switch to columns', 'columns'],
  ])('reads "%s" as %s', (q, want) => expect(chartAsk(q)).toBe(want))
  it.each(['line', 'bars', 'what were my sales last week', 'how many lines are on the order', 'show me the line items', 'which bar stools sold best'])('leaves "%s" alone', (q) => expect(chartAsk(q)).toBeNull())
  const weekly: ChartSpec = { kind: 'columns', title: 'Weekly sales', cats: ['W1', 'W2'], series: [{ name: 'Sales', tone: 'ty', values: [1, 2] }], money: true, label: 'Weekly sales', table: { head: [], rows: [] } }
  it('redraws a weekly chart as a line, with the same figures, and back again', () => {
    const r = reshape(weekly, 'line')
    expect(r.say).toBe('Here it is as a line.'); expect(r.chart).toEqual({ ...weekly, shape: 'line' })
    expect(reshape(r.chart, 'columns').chart).toEqual({ ...weekly, shape: 'columns' })
  })
  it('never offers a line it cannot draw: a ranked list stays bars and says why; no chart says so', () => {
    const ranked: ChartSpec = { kind: 'bars', title: 'Sales', rows: [], table: { head: [], rows: [] } }
    expect(reshape(ranked, 'line')).toEqual({ say: expect.stringContaining('can only be shown as bars') })
    expect(reshape(undefined, 'line').chart).toBeUndefined()
  })
})

describe('a question that asks for a line gets its weekly chart as a line', () => {
  const weekly: ChartSpec = { kind: 'columns', title: 'Weekly sales', cats: ['W1'], series: [{ name: 'Sales', tone: 'ty', values: [1] }], money: true, label: 'Weekly sales', table: { head: [], rows: [] } }
  it('reads it', () => {
    expect(asksLine('can yoiu create a line cahrt? with sales over 1 month for items starting with HSW')).toBe(true)
    expect(asksLine('show weekly sales as a line')).toBe(true)
    expect(asksLine('how many lines are on the order')).toBe(false)
  })
  it('draws only a weekly chart as a line; anything else is as it was', () => {
    expect(shaped(weekly, 'a line chart of weekly sales')).toEqual({ ...weekly, shape: 'line' })
    expect(shaped(weekly, 'weekly sales')).toBe(weekly)
    const ranked: ChartSpec = { kind: 'bars', title: 'Top', rows: [], table: { head: [], rows: [] } }
    expect(shaped(ranked, 'a line chart of the top items')).toBe(ranked)
  })
})
