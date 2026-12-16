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
  // Many suppliers on promotion at once: reading them all together ran past the time allowed, and George said the data was unavailable.
  it('reads only the vendors with the most promo items, a few at a time, and names the rest', async () => {
    const many = Array.from({ length: 10 }, (_, v) => Array.from({ length: 10 - v }, (_, k) => ({ item_code: `I${v}-${k}`, vendor_no: `V${v}`, store_cost: 8, normal_cost: 10, cost_promo_until: day(13) }))).flat()
    const base = db()
    const read: string[] = []
    let together = 0, most = 0
    const stockQuery = () => { const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'gt', 'order', 'limit', 'in']) c[m] = () => c; c.range = () => Promise.resolve({ data: many, error: null }); c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: many, error: null }).then(r); return c }
    const items = () => { const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'order', 'limit']) c[m] = () => c; c.in = (_k: string, codes: string[]) => ({ then: (r: (v: unknown) => unknown) => Promise.resolve({ data: codes.map((code) => ({ code, status: 'ACTIVE' })), error: null }).then(r) }); return c }
    const d = {
      from: (t: string) => (t === 'store_stock' ? stockQuery() : t === 'items' ? items() : base.from(t)),
      rpc: async (_f: string, p: { p_vendor: string }) => {
        read.push(p.p_vendor); together++; most = Math.max(most, together)
        await new Promise((r) => setTimeout(r, 5)); together--
        return { data: many.filter((m) => m.vendor_no === p.p_vendor).map((m) => ({ ...input(m.item_code), vendor_no: m.vendor_no })), error: null }
      },
    }
    const t = buildTools(d as never).promo_buys
    const r = await t.run({ store_id: 'c' } as never)
    expect(read).toEqual(['V0', 'V1', 'V2', 'V3', 'V4', 'V5'])
    expect(most).toBeLessThanOrEqual(3)
    expect((r.rows[0] as { vendor_no: string }).vendor_no).toBe('V0')
    expect(r.note).toContain('Also on promotion, not worked out here: V6, V7, V8, V9.')
    read.length = 0
    const one = await t.run({ store_id: 'c', vendor_no: 'v8' } as never)
    expect(read).toEqual(['V8'])
    expect((one.rows[0] as { vendor_no: string }).vendor_no).toBe('V8')
  })
})
