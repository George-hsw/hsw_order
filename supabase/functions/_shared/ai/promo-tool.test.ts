import { describe, expect, it } from 'vitest'
import { buildTools, promoBudget } from './tools'
import { numbersIn } from './guards'

// promo_buys against a stand-in database: the e2e's Charlie store (BEACH1 save $2 for 14 days, PIC1 save $1 for 7 days, 4 a week each, no stock).
const MANAGER = { userId: 'u', email: 'm@x.y', roles: ['manager'], storeIds: ['c'], storeId: 'c', admin: false }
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
    const r = await t.run({ store_id: 'c' } as never, MANAGER as never)
    expect(r.rows.map((x) => [(x as { item_code: string }).item_code, (x as { qty: number }).qty])).toEqual([['BEACH1', 40], ['PIC1', 36]])
    const text = t.template!(r)
    expect(numbersIn(text)).toEqual(expect.arrayContaining([2, 76, 116]))
  })
  // Many suppliers on promotion at once: reading them all together ran past the time allowed, and George said the data was unavailable.
  it('reads every eligible vendor, a few at a time, most promo items first', async () => {
    const many = Array.from({ length: 10 }, (_, v) => Array.from({ length: 10 - v }, (_, k) => ({ item_code: `I${v}-${k}`, vendor_no: `V${v}`, store_cost: 8, normal_cost: 10, cost_promo_until: day(13) }))).flat()
    const base = db()
    const read: string[] = []
    let together = 0, most = 0
    const stockQuery = () => { const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'gt', 'order', 'limit', 'in']) c[m] = () => c; c.range = () => Promise.resolve({ data: many, error: null }); c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: many, error: null }).then(r); return c }
    const items = () => { const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'order', 'limit']) c[m] = () => c; c.in = (_k: string, codes: string[]) => ({ then: (r: (v: unknown) => unknown) => Promise.resolve({ data: codes.map((code) => ({ code, status: 'ACTIVE' })), error: null }).then(r) }); return c }
    const d = {
      from: (t: string) => (t === 'store_stock' ? stockQuery() : t === 'items' ? items() : base.from(t)),
      rpc: async (_f: string, p: { p_vendor: string }) => {
        if (_f === 'ai_action_propose') return { data: null, error: { message: 'not here' } } // the action record is not a vendor read
        read.push(p.p_vendor); together++; most = Math.max(most, together)
        await new Promise((r) => setTimeout(r, 5)); together--
        return { data: many.filter((m) => m.vendor_no === p.p_vendor).map((m) => ({ ...input(m.item_code), vendor_no: m.vendor_no })), error: null }
      },
    }
    const t = buildTools(d as never).promo_buys
    const r = await t.run({ store_id: 'c' } as never, MANAGER as never)
    expect(read).toEqual(['V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9']) // every eligible vendor is read, three at a time
    expect(most).toBeLessThanOrEqual(3)
    expect((r.rows[0] as { vendor_no: string }).vendor_no).toBe('V0')
    expect(r.note ?? '').not.toContain('not worked out here')
    expect(r.summary).toMatchObject({ vendors_eligible: 10, vendors_checked: 10 })
    read.length = 0
    const one = await t.run({ store_id: 'c', vendor_no: 'v8' } as never, MANAGER as never)
    expect(read).toEqual(['V8'])
    expect((one.rows[0] as { vendor_no: string }).vendor_no).toBe('V8')
  })

  // A vendor beyond the first few can be the best buy: the scan reads every eligible vendor, so V9 (one item, a big saving) beats V0 (ten items, small savings).
  const mixed = () => {
    const stockRows = [...Array.from({ length: 10 }, (_, k) => ({ item_code: `A-${k}`, vendor_no: 'V0', store_cost: 9.5, normal_cost: 10, cost_promo_until: day(13) })), ...Array.from({ length: 9 }, (_, v) => ({ item_code: `B${v}`, vendor_no: `V${v + 1}`, store_cost: 9.5, normal_cost: 10, cost_promo_until: day(13) })), { item_code: 'BIG', vendor_no: 'V9', store_cost: 5, normal_cost: 50, cost_promo_until: day(13) }]
    const inserted: { payload: { lines: Record<string, unknown>[] } }[] = []
    const chain = (rows: unknown[], ins?: (x: never) => void) => { const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'gt', 'order', 'limit']) c[m] = () => c; c.in = (_k: string, codes: string[]) => ({ then: (r: (v: unknown) => unknown) => Promise.resolve({ data: codes.map((x) => ({ code: x, status: 'ACTIVE' })), error: null }).then(r) }); c.range = () => Promise.resolve({ data: rows, error: null }); c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(r); c.insert = (x: never) => { ins?.(x); return chain([{ id: 'd1' }]) }; return c }
    const read: string[] = []
    const d = {
      from: (tb: string) => (tb === 'store_stock' ? chain(stockRows) : tb === 'sync_runs' ? chain([{ finished_at: '2026-12-09' }]) : tb === 'ai_drafts' ? chain([], (x) => inserted.push(x)) : chain([])),
      rpc: async (_f: string, p: { p_vendor: string }) => { if (_f === 'ai_action_propose') return { data: null, error: { message: 'not here' } }; read.push(p.p_vendor); await new Promise((r) => setTimeout(r, 3)); return { data: stockRows.filter((s) => s.vendor_no === p.p_vendor).map((s) => ({ ...input(s.item_code), vendor_no: s.vendor_no })), error: null } },
    }
    return { d, read, inserted }
  }
  it('picks the best buy from ALL eligible vendors: V9 is read though it has few promo items, and wins on total saving', async () => {
    const { d, read, inserted } = mixed()
    const r = await buildTools(d as never).promo_buys.run({ store_id: 'c' } as never, MANAGER as never)
    expect(read).toHaveLength(10)
    expect((r.rows[0] as { vendor_no: string }).vendor_no).toBe('V9')
    expect(inserted).toHaveLength(1); expect(inserted[0].payload.lines.map((l) => l.item_code)).toEqual(['BIG', 'B8'])
  })
  it('when the time budget runs out it still reads the first six, names the vendors it did not read, and says how many it checked', async () => {
    const { d, read } = mixed()
    const was = promoBudget.ms; promoBudget.ms = -1
    try {
      const t = buildTools(d as never).promo_buys
      const r = await t.run({ store_id: 'c' } as never, MANAGER as never)
      expect(read.length).toBe(6)
      expect(r.summary).toMatchObject({ vendors_eligible: 10, vendors_checked: 6 })
      expect(r.note).toContain('not worked out here'); expect(t.template!(r)).toContain('Best among the 6 of 10 suppliers checked')
    } finally { promoBudget.ms = was }
  })
  it('a Store-role person is not handed costs in their draft row: no unit cost, normal cost or saving is stored; a manager keeps them', async () => {
    const STORE = { ...MANAGER, roles: ['store'] }
    const a = mixed(), b = mixed()
    await buildTools(a.d as never).promo_buys.run({ store_id: 'c' } as never, STORE as never)
    await buildTools(b.d as never).promo_buys.run({ store_id: 'c' } as never, MANAGER as never)
    const keys = (l: Record<string, unknown>) => Object.keys(l)
    for (const k of ['unit_cost', 'normal_cost', 'saving_each', 'total_saving', 'promo_cost']) expect(keys(a.inserted[0].payload.lines[0]), k).not.toContain(k)
    expect(JSON.stringify(a.inserted[0].payload)).not.toMatch(/\$\d/)
    expect(keys(b.inserted[0].payload.lines[0])).toContain('unit_cost')
    expect(a.inserted[0].payload.lines[0]).toMatchObject({ item_code: 'BIG', qty: expect.any(Number) }) // the line is still usable
  })
  it('a draft that cannot be saved does not take the recommendation with it: the list is returned, with no draft and a plain line saying so', async () => {
    const { d } = mixed()
    const failing = { ...d, from: (tb: string) => (tb === 'ai_drafts' ? { insert: () => ({ select: () => Promise.resolve({ data: null, error: { message: 'new row violates row-level security' } }) }) } : d.from(tb)) }
    const t = buildTools(failing as never).promo_buys
    const r = await t.run({ store_id: 'c' } as never, MANAGER as never)
    expect(r.rows.length).toBeGreaterThan(0); expect(r.draft).toBeUndefined(); expect(r.summary).toMatchObject({ draft_failed: 1 })
    expect(t.template!(r)).toContain('I could not save a draft'); expect(t.template!(r)).not.toContain('tap Add to my order')
  })
  it('asking for the same promo buy again finds the draft already waiting instead of saving another', async () => {
    const { d, inserted } = mixed()
    let waiting: { id: string; payload: unknown } | null = null
    const store = { ...d, from: (tb: string) => { if (tb !== 'ai_drafts') return d.from(tb); const c: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'order', 'limit']) c[m] = () => c; c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: waiting ? [waiting] : [], error: null }).then(r); c.insert = (x: { payload: unknown }) => { inserted.push(x as never); waiting = { id: 'd1', payload: JSON.parse(JSON.stringify(x.payload)) }; return { select: () => Promise.resolve({ data: [{ id: 'd1' }], error: null }) } }; return c } }
    const t = buildTools(store as never).promo_buys
    const one = await t.run({ store_id: 'c' } as never, MANAGER as never)
    const two = await t.run({ store_id: 'c' } as never, MANAGER as never)
    expect(inserted).toHaveLength(1); expect(two.draft!.id).toBe(one.draft!.id)
  })
})

describe('promo_buys with a purchase budget (whole cents)', () => {
  it('fits the buys to the budget: best saving per dollar first, never over, and says what was cut back', async () => {
    const t = buildTools(db() as never).promo_buys
    const r = await t.run({ store_id: 'c', budget: 400 } as never, MANAGER as never)
    expect(r.rows.map((x) => [(x as { item_code: string }).item_code, (x as { qty: number }).qty])).toEqual([['BEACH1', 40], ['PIC1', 20]]) // $320 + $80 = exactly $400
    expect(r.summary).toMatchObject({ budget: 400, spent: 400, cut_back: 1, left_out: 0 })
    const text = t.template!(r)
    expect(text).toContain('Within your $400.00 budget: $400.00 is spent'); expect(text).toContain('1 line was cut back to fit')
  })
  it('a budget too small to buy one whole box says nothing fits instead of guessing', async () => {
    const t = buildTools(db() as never).promo_buys
    const r = await t.run({ store_id: 'c', budget: 3 } as never, MANAGER as never)
    expect(r.rows).toEqual([]); expect(r.summary).toMatchObject({ budget: 3, nothing_fits: 1 })
  })
  it('a role that does not see costs is not told what is spent: the list comes back whole, with a plain note', async () => {
    const t = buildTools(db() as never).promo_buys
    const r = await t.run({ store_id: 'c', budget: 400 } as never, { ...MANAGER, roles: ['store'] } as never)
    expect(r.summary).toMatchObject({ budget_hidden: 1 }); expect(r.summary).not.toHaveProperty('spent')
    expect(t.template!(r)).toContain('needs cost figures, which your role does not see')
  })
})
