import { describe, expect, it } from 'vitest'
import { coverFor, itemOutlook, rate13, recentTrend, storeOutlook } from './outlook'
import { projectRate, outlook as appOutlook } from '../../../../src/lib/forecast'
import { coverFor as appCoverFor } from '../../../../src/lib/insights'

const flat = (n: number, q: number) => Array(n).fill(q)

describe('the assistant and the Order screen do the same arithmetic', () => {
  it('the same Hold choice for every saved target and number of weeks loaded', () => {
    for (let saved = 1; saved <= 26; saved++) for (let loaded = 0; loaded <= 30; loaded++) expect([saved, loaded, coverFor(saved, loaded)]).toEqual([saved, loaded, appCoverFor(saved, loaded)])
  })
  const histories = [flat(13, 6), [2, 4, 6, 8], [...flat(9, 10), ...flat(4, 20)], flat(26, 3), Array.from({ length: 20 }, (_, i) => (i * 7) % 11)]
  it.each(histories.map((h, i) => [i, h] as const))('history %i: same weekly rate, 13-week units, run-out and suggestion', (_i, h) => {
    expect(rate13(h)).toBe(projectRate(h, 'rate13'))
    const mine = itemOutlook({ code: 'X', description: 'x', history: h, inventory: 17, on_order: 5, moq: 6, cover_target: 4 })!
    const app = appOutlook(h, 'rate13', { inventory: 17, qty_on_po: 5 }, 4, 6)!
    expect(mine.row.next_13_weeks).toBe(app.next13)
    expect(mine.row.stock_lasts_weeks).toBe(app.runsOutIn)
    expect(mine.row.suggested_order).toBe(app.suggest)
  })
})

describe('itemOutlook', () => {
  it('rate 6: 78 units over 13 weeks, 20 lasts 3 weeks, 4 weeks needs 24 so one box of 6 more', () => {
    const o = itemOutlook({ code: 'SYN0004', description: 'Beach crate', history: flat(13, 6), inventory: 15, on_order: 5, moq: 6, cover_target: 4 })!
    expect(o.row).toMatchObject({ rate_per_week: 6, next_13_weeks: 78, stock_lasts_weeks: 3, suggested_order: 6, trend: 'steady', in_stock: 15, on_order: 5 })
  })
  it('counts stock on its way in a transfer and never negative stock', () => {
    const o = itemOutlook({ code: 'A', description: 'a', history: flat(13, 5), inventory: -3, on_order: 0, transfer_in: 10, moq: 1, cover_target: 4 })!
    expect(o.row).toMatchObject({ in_stock: 0, on_order: 10, stock_lasts_weeks: 2, suggested_order: 10 })
  })
  it('an item that does not sell has no run-out and nothing to order', () => {
    const o = itemOutlook({ code: 'A', description: 'a', history: flat(13, 0), inventory: 4, on_order: 0, moq: 1, cover_target: 4 })!
    expect(o.row).toMatchObject({ stock_lasts_weeks: null, suggested_order: 0, next_13_weeks: 0 })
  })
  it('says nothing with fewer than 4 weeks', () => { expect(itemOutlook({ code: 'A', description: 'a', history: [1, 2, 3], inventory: 1, on_order: 0, moq: 1, cover_target: 4 })).toBeNull() })
})

describe('recentTrend', () => {
  it('up or down only when the last 4 weeks are more than a fifth away from the 13-week average', () => {
    expect(recentTrend([...flat(9, 10), ...flat(4, 20)])).toBe('up')
    expect(recentTrend([...flat(9, 10), ...flat(4, 2)])).toBe('down')
    expect(recentTrend([...flat(9, 10), ...flat(4, 11)])).toBe('steady')
    expect(recentTrend([1, 2])).toBeNull()
  })
})

describe('storeOutlook', () => {
  it('carries the 13-week average forward: newest first in, $1,000 a week is $13,000 over 13 weeks', () => {
    const weeks = flat(13, 1000).map((x) => ({ ty_sales: x }))
    const o = storeOutlook(weeks)!
    expect(o.rows[0]).toMatchObject({ average_weekly_sales: 1000, next_13_weeks_sales: 13000, trend: 'steady' })
  })
  it('reads the newest weeks as the recent ones', () => {
    const newestFirst = [...flat(4, 2000), ...flat(9, 1000)].map((x) => ({ ty_sales: x }))
    expect(storeOutlook(newestFirst)!.rows[0].trend).toBe('up')
  })
  it('too few weeks, no outlook', () => { expect(storeOutlook([{ ty_sales: 5 }])).toBeNull() })
})
