import { describe, expect, it } from 'vitest'
import { genericSummary } from './generic'
import type { ToolResult } from './types'

const res = (o: Partial<ToolResult>): ToolResult => ({ rows: [], as_of: null, row_count: 0, ...o })
describe('genericSummary', () => {
  it('states the figures in the result and nothing else', () => {
    const t = genericSummary(res({ rows: [{ item_code: 'ELF001', inventory: 4, qty_on_po: 0 }, { item_code: 'ELF002', inventory: 5, qty_on_po: 0 }], row_count: 2, as_of: '2026-10-21T01:00:00Z', summary: { total_inventory: 9 } }))
    expect(t).toContain('2 results'); expect(t).toContain('ELF001'); expect(t).toContain('inventory 4'); expect(t).toContain('total inventory: 9')
    expect(t).not.toMatch(/undefined|\[object/)
  })
  it('puts money in dollars by column name and says how many are not shown', () => {
    const t = genericSummary(res({ rows: Array.from({ length: 7 }, (_, i) => ({ code: `X${i}`, net_sales: 1200 + i })), row_count: 7 }))
    expect(t).toContain('$1,200.00'); expect(t).toContain('showing 5')
  })
  it('an empty result says so, and never invents a row', () => {
    expect(genericSummary(res({}))).toBe('The lookup ran and found nothing.')
  })
  it('only reads the fields it is given (a model-safe view has no cost columns)', () => {
    expect(genericSummary(res({ rows: [{ code: 'A1', qty: 3 }], row_count: 1 }))).not.toMatch(/cost/i)
  })
})
