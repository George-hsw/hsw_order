// Stock across several stores: one with an old sync is left out and said, so it neither stops the answer nor is passed off as new.
import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import type { Db } from './tools'

type Row = Record<string, unknown>
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
const fake = (tables: Record<string, Row[]>, needs: Row[] = []) => {
  const query = (rows: Row[]) => {
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done) }
    q.eq = (k: string, v: unknown) => query(rows.filter((r) => r[k] === v))
    for (const m of ['select', 'order', 'limit', 'in']) q[m] = () => q
    return q
  }
  return { from: (t: string) => query(tables[t] ?? []), rpc: () => Promise.resolve({ data: needs, error: null }) } as unknown as Db
}
const session = { userId: 'a', email: 'a@b.c', roles: ['admin' as const], storeIds: ['A', 'B'], storeId: null, admin: true, whole: 'all' as const }
const runs = (a: number, b: number) => [{ store_id: 'A', ok: true, finished_at: hoursAgo(a) }, { store_id: 'B', ok: true, finished_at: hoursAgo(b) }]
const stock = [{ store_id: 'A', item_code: 'X1', inventory: 14, qty_sold_not_posted: 0, qty_on_po: 2 }, { store_id: 'B', item_code: 'X1', inventory: 999, qty_sold_not_posted: 0, qty_on_po: 0 }]
const needs = [{ store_id: 'A', vendor_no: 'V1', items: 2, units: 10, cost: 5, held: 0, customers: 0 }, { store_id: 'B', vendor_no: 'V1', items: 3, units: 90, cost: 9, held: 0, customers: 0 }]
const item = (s: Row[]) => buildTools(fake({ sync_runs: s, store_stock: stock })).get_stock.run({ store_id: null, item_code: 'X1' }, session)

describe('whole-business stock', () => {
  it('adds up every store when all are recent', async () => {
    expect((await item(runs(1, 2))).rows[0]).toMatchObject({ actual_stock: 1013, qty_on_po: 2 })
  })
  it('leaves out a store with an old sync, says so, and dates the answer by what it used', async () => {
    const r = await item(runs(1, 40))
    expect(r.rows[0]).toMatchObject({ actual_stock: 14 }); expect(r.summary).toMatchObject({ stores: 1, left_out_stores: 1 })
    expect(Date.now() - Date.parse(r.as_of!)).toBeLessThan(2 * 3600_000)
    expect(buildTools(fake({})).get_stock.template!(r, 'q')).toContain('1 store is left out')
  })
  it('with nothing recent it keeps the old date, so the answer is refused as out of date', async () => {
    expect(Date.now() - Date.parse((await item(runs(40, 50))).as_of!)).toBeGreaterThan(14 * 3600_000)
  })
  it('what needs ordering counts only stores with recent stock', async () => {
    const r = await buildTools(fake({ sync_runs: runs(1, 40) }, needs)).get_orders.run({ store_id: null, words: 'what do we need to reorder' }, session)
    expect(r.rows).toEqual([expect.objectContaining({ vendor_no: 'V1', units: 10, stores: 1 })]); expect(r.summary).toMatchObject({ left_out_stores: 1 })
  })
})
