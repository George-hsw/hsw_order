import { describe, expect, it, vi } from 'vitest'
import { applyDraft, chosen, summary, wholeQty } from './draft'
import type { Choice, Deps, DraftLine } from './draft'
import type { ItemRow } from '../supabase'

const line = (code: string, qty = 10): DraftLine => ({ item_code: code, description: code, vendor_no: 'V1', division: 'D', qty, unit_cost: 5, why: '', rules: [] })
const choice = (code: string, o: Partial<Choice> = {}): Choice => ({ line: line(code), keep: true, qty: 10, ...o })
const item = (code: string, o: Partial<ItemRow> = {}): ItemRow => ({ code, description: code, vendor_no: 'V1', vendor_item_no: null, barcode: null, division: 'D', category: null, status: 'ACTIVE', price: null, sales_uom: null, base_uom: null, blocked: false, exclude_from_replen: false, ...o })

function deps(o: { costs?: Record<string, number>; existing?: { item_code: string; qty: number; revision: number }[]; items?: ItemRow[]; fail?: Record<string, Error> } = {}) {
  const saved: { orderId: string; code: string; qty: number; base: number; cost?: number }[] = []
  const d: Deps = {
    openOrder: vi.fn(async () => ({ order: { id: 'o1' }, lines: o.existing ?? [] })),
    saveLine: vi.fn(async (orderId, input, base) => { if (o.fail?.[input.item.code]) throw o.fail[input.item.code]; saved.push({ orderId, code: input.item.code, qty: input.qty, base, cost: input.unitCost }) }),
    items: vi.fn(async (codes: string[]) => (o.items ?? codes.map((c: string) => item(c))).filter((i: ItemRow) => codes.includes(i.code))),
    costs: vi.fn(async (_s: string, codes: string[]) => new Map(codes.filter((c) => o.costs?.[c] !== undefined).map((c) => [c, o.costs![c]]))),
    isConflict: (e) => e instanceof Error && e.message === 'conflict',
  }
  return { d, saved }
}

describe('quantities', () => {
  it('accepts whole numbers from 1 to 99,999 and nothing else', () => {
    expect([wholeQty(5), wholeQty('7'), wholeQty(2.9), wholeQty(0), wholeQty(-3), wholeQty('x'), wholeQty(100000), wholeQty(null)]).toEqual([5, 7, 2, 0, 0, 0, 0, 0])
  })
  it('counts only lines that are ticked and have a quantity', () => {
    expect(chosen([choice('A'), choice('B', { keep: false }), choice('C', { qty: 0 })]).map((c) => c.line.item_code)).toEqual(['A'])
  })
})

describe('adding a draft to the order', () => {
  it('adds new lines at revision 0 using the order screen functions, only for the lines chosen', async () => {
    const { d, saved } = deps()
    const r = await applyDraft('s1', 'V1', [choice('A', { qty: 12 }), choice('B', { keep: false })], d)
    expect(saved).toEqual([{ orderId: 'o1', code: 'A', qty: 12, base: 0, cost: 5 }]); expect(r.added).toEqual(['A'])
    expect(d.openOrder).toHaveBeenCalledWith('s1', 'V1')
  })
  it('adds to a line already in the order and sends its revision, so a change by someone else is noticed', async () => {
    const { d, saved } = deps({ existing: [{ item_code: 'A', qty: 4, revision: 3 }] })
    const r = await applyDraft('s1', 'V1', [choice('A', { qty: 6 })], d)
    expect(saved).toEqual([{ orderId: 'o1', code: 'A', qty: 10, base: 3, cost: 5 }]); expect(r.changed).toEqual(['A'])
  })
  it('leaves out a line someone else changed meanwhile, and says so, without stopping the rest', async () => {
    const { d, saved } = deps({ fail: { A: new Error('conflict') } })
    const r = await applyDraft('s1', 'V1', [choice('A'), choice('B')], d)
    expect(saved.map((s) => s.code)).toEqual(['B']); expect(r.skipped).toEqual([{ code: 'A', why: 'someone else changed it just now' }])
  })
  it('leaves out an item that is no longer in the catalogue or is blocked', async () => {
    const { d } = deps({ items: [item('B', { blocked: true })] })
    const r = await applyDraft('s1', 'V1', [choice('A'), choice('B')], d)
    expect(r.skipped).toEqual([{ code: 'A', why: 'not in the catalogue' }, { code: 'B', why: 'blocked' }])
  })
  it('leaves out an item whose status cannot be ordered', async () => {
    const { d, saved } = deps({ items: [item('A', { status: 'EX-APL' }), item('B', { status: 'TOS' })] })
    const r = await applyDraft('s1', 'V1', [choice('A'), choice('B')], d)
    expect(saved.map((s) => s.code)).toEqual(['B']); expect(r.skipped).toEqual([{ code: 'A', why: 'status EX-APL cannot be ordered' }])
  })
  it('refuses a line that would pass the most one line can hold', async () => {
    const { d, saved } = deps({ existing: [{ item_code: 'A', qty: 99990, revision: 1 }] })
    const r = await applyDraft('s1', 'V1', [choice('A', { qty: 20 })], d)
    expect(saved).toEqual([]); expect(r.skipped[0].why).toContain('too many')
  })
  it('does not even open an order when nothing is chosen', async () => {
    const { d } = deps()
    const r = await applyDraft('s1', 'V1', [choice('A', { keep: false })], d)
    expect(d.openOrder).not.toHaveBeenCalled(); expect(r).toEqual({ added: [], changed: [], skipped: [] })
  })
  it('takes the cost from the store stock, so a Store-role person whose draft carried no cost does not save lines at cost 0', async () => {
    const { d, saved } = deps({ costs: { A: 7.5 } })
    const noCost = { ...choice('A'), line: { ...line('A'), unit_cost: undefined } }
    await applyDraft('s1', 'V1', [noCost], d)
    expect(saved[0].cost).toBe(7.5)
    expect(d.costs).toHaveBeenCalledWith('s1', ['A'])
  })
  it('says what happened in one plain sentence', () => {
    expect(summary({ added: ['A', 'B'], changed: ['C'], skipped: [] })).toBe('3 lines added to your order.')
    expect(summary({ added: ['A'], changed: [], skipped: [{ code: 'B', why: 'blocked' }] })).toBe('1 line added to your order, 1 left out (B: blocked).')
  })
})
