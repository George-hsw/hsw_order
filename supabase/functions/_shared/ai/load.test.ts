import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'

// A synthetic load check, all in memory (no network, no model): 30 stores ask for their promo buys at the same moment. Each store has its own items and vendor.
// What is held: no store ever receives another's items (isolation under concurrency), every request finishes inside a generous bound, and results do not depend on the order requests arrive.
const STORES = 30
const day = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' })
const stockOf = (s: number) => [0, 1, 2].map((k) => ({ store_id: `s${s}`, item_code: `S${s}I${k}`, vendor_no: `V${s}`, store_cost: 8, normal_cost: 10 + k, cost_promo_until: day(13) }))
const inputOf = (s: number) => [0, 1, 2].map((k) => ({ item_code: `S${s}I${k}`, description: `Item ${s}-${k}`, division: 'Home', vendor_no: `V${s}`, moq: 1, inventory: 0, on_order: 0, transfer_in: 0, in_order: 0, series: Array(13).fill(2 + k) }))

function db() {
  const all = Array.from({ length: STORES }, (_, s) => stockOf(s)).flat()
  const q = (rows: Record<string, unknown>[]) => {
    let r = rows
    const c: Record<string, unknown> = {}
    for (const m of ['select', 'gte', 'gt', 'order', 'limit', 'in']) c[m] = () => c
    c.eq = (k: string, v: unknown) => { r = r.filter((x) => x[k] === v); return c }
    c.range = () => Promise.resolve({ data: r, error: null })
    c.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: r, error: null }).then(f)
    c.insert = () => q([{ id: 'd' }])
    return c
  }
  return {
    from: (t: string) => q(t === 'store_stock' ? all : t === 'sync_runs' ? [{ finished_at: '2026-12-09' }] : t === 'items' ? all.map((x) => ({ code: x.item_code, status: 'ACTIVE' })) : []),
    rpc: async (f: string, p: { p_store?: string; p_vendors?: string[] }) => {
      if (f !== 'ai_order_inputs_many') return { data: null, error: { message: 'not here' } }
      await new Promise((r) => setTimeout(r, 1))
      return { data: inputOf(Number(String(p.p_store).slice(1))).filter((x) => p.p_vendors!.includes(x.vendor_no)), error: null }
    },
  }
}
const who = (s: number) => ({ userId: `u${s}`, email: `u${s}@x.y`, roles: ['manager'], storeIds: [`s${s}`], storeId: `s${s}`, admin: false })

describe('26+ stores at once', () => {
  it('every store gets only its own promo buys, with its own totals, under concurrent load', async () => {
    const t = buildTools(db() as never).promo_buys
    const t0 = Date.now()
    const out = await Promise.all(Array.from({ length: STORES }, (_, s) => t.run({ store_id: `s${s}` } as never, who(s) as never)))
    expect(Date.now() - t0).toBeLessThan(10_000)
    out.forEach((r, s) => {
      const codes = (r.rows as { item_code: string }[]).map((x) => x.item_code)
      expect(codes.length, `store ${s}`).toBe(3)
      for (const c of codes) expect(c.startsWith(`S${s}I`), `store ${s} got ${c}`).toBe(true)
      expect(JSON.stringify(r)).not.toMatch(new RegExp(`S(?!${s}I)\\d+I\\d`)) // no other store's item appears anywhere in the result
    })
  })
  it('the same requests in the opposite order give the same answers', async () => {
    const t = buildTools(db() as never).promo_buys
    const run = (order: number[]) => Promise.all(order.map((s) => t.run({ store_id: `s${s}` } as never, who(s) as never).then((r) => [s, JSON.stringify(r.rows)] as const)))
    const ids = Array.from({ length: STORES }, (_, s) => s)
    const a = new Map(await run(ids)), b = new Map(await run([...ids].reverse()))
    for (const s of ids) expect(b.get(s), `store ${s}`).toBe(a.get(s))
  })
})
