import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import { numbersIn } from './guards'

// promo_buys against a stand-in database: the e2e's Charlie store (BEACH1 save $2 for 14 days, PIC1 save $1 for 7 days, 4 a week each, no stock).
const day = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
const stock = [
  { item_code: 'BEACH1', vendor_no: 'V100', store_cost: 8, normal_cost: 10, cost_promo_until: day(13) },
  { item_code: 'PIC1', vendor_no: 'V100', store_cost: 4, normal_cost: 5, cost_promo_until: day(6) },
]
const input = (code: string) => ({ item_code: code, description: code, division: 'Home', vendor_no: 'V100', moq: 1, inventory: 0, on_order: 0, transfer_in: 0, in_order: 0, series: Array(13).fill(4) })
function db() {
  const q = (rows: unknown[]) => {
    const c: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'gte', 'gt', 'order', 'limit', 'in']) c[m] = () => c
    c.range = () => Promise.resolve({ data: rows, error: null })
    c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(r)
    c.insert = () => q([{ id: 'd1' }])
    return c
  }
  return {
    from: (t: string) => q(t === 'store_stock' ? stock : t === 'sync_runs' ? [{ finished_at: '2026-12-09' }] : t === 'items' ? [{ code: 'BEACH1', status: 'ACTIVE' }, { code: 'PIC1', status: 'ACTIVE' }] : []),
    rpc: () => Promise.resolve({ data: [input('BEACH1'), input('PIC1')], error: null }),
  }
}

describe('promo_buys', () => {
  it('ranks by total saving and says the figures the golden set looks for', async () => {
    const t = buildTools(db() as never).promo_buys
    const r = await t.run({ store_id: 'c' } as never)
    expect(r.rows.map((x) => [(x as { item_code: string }).item_code, (x as { qty: number }).qty])).toEqual([['BEACH1', 40], ['PIC1', 36]])
    const text = t.template!(r)
    expect(numbersIn(text)).toEqual(expect.arrayContaining([2, 76, 116]))
  })
})
