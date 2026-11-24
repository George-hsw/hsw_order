import { describe, expect, it } from 'vitest'
import { compareWeeks, itemMovers, pctChange, salesTrend } from './analyst'
import type { Wk } from './analyst'

const wk = (week: number, sales: number, trans: number, ly = 0, units = 0): Wk => ({ fy: 2026, week, ty_sales: sales, ly_sales: ly, ty_trans: trans, qty_sold: units })

describe('pctChange', () => {
  it('one decimal place; nothing to compare with gives null, never a divide by zero', () => {
    expect(pctChange(110, 100)).toBe(10); expect(pctChange(90, 100)).toBe(-10); expect(pctChange(1, 3)).toBe(-66.7)
    expect(pctChange(5, 0)).toBeNull(); expect(pctChange(5, -2)).toBeNull()
  })
})

describe('compareWeeks', () => {
  it('works out the change, the percentages and the basket', () => {
    const { row } = compareWeeks(wk(45, 12000, 300, 10000, 900), wk(44, 10000, 250, 0, 800))
    expect(row).toMatchObject({ week: 45, ty_sales: 12000, prev_week: 44, prev_sales: 10000, vs_prev: 2000, vs_prev_pct: 20, vs_ly: 2000, vs_ly_pct: 20, basket: 40, prev_basket: 40, trans_change: 50, units: 900, units_change: 100 })
  })
  it('splits the change into volume and basket so the two add up to the dollar change exactly', () => {
    // 250 transactions at $40 = $10,000; then 300 transactions at $45 = $13,500
    const { row } = compareWeeks(wk(45, 13500, 300), wk(44, 10000, 250))
    expect(row.vs_prev).toBe(3500); expect(row.volume_effect).toBe(2000); expect(row.basket_effect).toBe(1500)
    expect((row.volume_effect as number) + (row.basket_effect as number)).toBe(row.vs_prev)
    // fewer transactions but a bigger basket
    const down = compareWeeks(wk(45, 10200, 200), wk(44, 10000, 250)).row
    expect(down.volume_effect).toBe(-2000); expect(down.basket_effect).toBe(2200); expect((down.volume_effect as number) + (down.basket_effect as number)).toBe(down.vs_prev)
  })
  it('the effects add up to the cent even with awkward figures', () => {
    for (const [a, b, c, d] of [[1234.56, 77, 1100.1, 61], [999.99, 13, 1010.5, 17], [50.05, 3, 49.95, 7]]) {
      const r = compareWeeks(wk(2, a, b), wk(1, c, d)).row
      expect(Math.round(((r.volume_effect as number) + (r.basket_effect as number)) * 100)).toBe(Math.round((r.vs_prev as number) * 100))
    }
  })
  it('leaves out what cannot be worked out: no last-year figure, no earlier week, no transactions', () => {
    const lone = compareWeeks(wk(45, 12000, 300, 0), undefined)
    expect(lone.row).not.toHaveProperty('vs_ly_pct'); expect(lone.row).not.toHaveProperty('vs_prev'); expect(lone.summary.weeks_compared).toBe(1)
    const noTrans = compareWeeks(wk(45, 100, 0), wk(44, 100, 0)).row
    expect(noTrans).not.toHaveProperty('volume_effect'); expect(noTrans.basket).toBe(0)
  })
})

describe('salesTrend', () => {
  const weeks = [wk(45, 12000, 0, 10000), wk(44, 10000, 0, 10000), wk(43, 11000, 0, 9000), wk(42, 8000, 0, 9000)] // newest first
  it('totals, average, best and worst, direction and the change over the window', () => {
    const { rows, summary } = salesTrend(weeks)
    expect(rows).toHaveLength(4); expect(rows[0]).toMatchObject({ week: 45, ty_sales: 12000, vs_ly_pct: 20 })
    expect(summary).toMatchObject({ weeks: 4, total_sales: 41000, average_weekly_sales: 10250, highest_week: 45, highest_week_sales: 12000, lowest_week: 42, lowest_week_sales: 8000, weeks_up: 2, weeks_down: 1, change_first_to_latest_pct: 50, last_year_total: 38000, vs_last_year_pct: 7.9 })
  })
  it('one week and no weeks do not break', () => {
    expect(salesTrend([wk(45, 100, 1)]).summary).not.toHaveProperty('change_first_to_latest_pct')
    expect(salesTrend([])).toEqual({ rows: [], summary: { weeks: 0 } })
  })
})

describe('itemMovers', () => {
  const now = [{ item_code: 'A', description: 'Tub', qty: 30, net_sales: 900 }, { item_code: 'B', qty: 10, net_sales: 500 }, { item_code: 'D', qty: 4, net_sales: 80 }]
  const prev = [{ item_code: 'A', qty: 10, net_sales: 300 }, { item_code: 'B', qty: 20, net_sales: 1000 }, { item_code: 'C', description: 'Crate', qty: 5, net_sales: 150 }]
  it('the biggest risers and fallers, with an item missing from one week counted as zero there', () => {
    const { rows, summary } = itemMovers(now, prev)
    expect(rows.map((r) => `${r.item_code}:${r.direction}:${r.sales_change}`)).toEqual(['A:up:600', 'D:up:80', 'B:down:-500', 'C:down:-150'])
    expect(rows[0]).toMatchObject({ qty: 30, prev_qty: 10, qty_change: 20, description: 'Tub' })
    expect(rows[3]).toMatchObject({ description: 'Crate', qty: 0, prev_qty: 5, sales: 0 })
    expect(summary).toEqual({ items_compared: 4, total_sales_change: 30, items_up: 2, items_down: 2 })
  })
  it('keeps only the top few of each direction, and handles empty weeks', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ item_code: `I${i}`, qty: i + 1, net_sales: (i + 1) * 10 }))
    expect(itemMovers(many, [], 3).rows).toHaveLength(3)
    expect(itemMovers([], [])).toEqual({ rows: [], summary: { items_compared: 0, total_sales_change: 0, items_up: 0, items_down: 0 } })
  })
})
