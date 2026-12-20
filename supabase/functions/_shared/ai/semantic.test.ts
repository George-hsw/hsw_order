import { describe, expect, it } from 'vitest'
import { claimsOfItsOwn, compileRequest } from './semantic'
import { validateBusinessRequest } from './request'

const req = (objectives: unknown[]) => { const v = validateBusinessRequest({ v: 1, objectives }); if (!v.ok) throw new Error(v.errors.join()); return v.request }
const ctx = { storeNames: ['Alpha'], otherStores: ['Bravo'] }
const read = (extra: Record<string, unknown> = {}) => ({ id: 'o1', kind: 'read', domain: 'sales', metrics: ['sales'], selectors: [{ kind: 'item_prefix', value: 'CRT' }], period: { weeks: 6 }, ...extra })

describe('what a request may claim for itself', () => {
  it('numbers and codes must come from the person\'s words', () => {
    expect(claimsOfItsOwn(req([read()]), 'sales of CRT items over 6 weeks', ctx)).toEqual([])
    expect(claimsOfItsOwn(req([read()]), 'sales of CRT items over a fortnight', ctx).join()).toMatch(/period of 6/)
    expect(claimsOfItsOwn(req([read()]), 'sales of items over 6 weeks', ctx).join()).toMatch(/“CRT” was not in the conversation/)
  })
  it('a fortnight, a month and a dollar amount are the person\'s numbers; a different budget is not', () => {
    expect(claimsOfItsOwn(req([read({ period: { weeks: 2 } })]), 'CRT sales for a fortnight', ctx)).toEqual([])
    expect(claimsOfItsOwn(req([read({ kind: 'draft', domain: 'purchasing', period: undefined, budgetCents: 200000 })]), 'CRT draft within $2,000', ctx)).toEqual([])
    expect(claimsOfItsOwn(req([read({ kind: 'draft', domain: 'purchasing', budgetCents: 500000 })]), 'CRT draft within $2,000 over 6 weeks', ctx).join()).toMatch(/budget of 500000/)
  })
  it('a store the person cannot see is rejected, never widened to', () => {
    const r = req([read({ selectors: [{ kind: 'store', value: 'Bravo' }] })])
    expect(claimsOfItsOwn(r, 'CRT sales for Bravo over 6 weeks', ctx).join()).toMatch(/not one this person can see/)
    expect(claimsOfItsOwn(req([read({ selectors: [{ kind: 'store', value: 'Alpha' }] })]), 'sales for Alpha over 6 weeks', ctx)).toEqual([])
  })
})

describe('capability resolution', () => {
  const allowed = new Set(['sales_by_items', 'stock_by_items', 'draft_reminder'])
  it('resolves a read to the typed operation with arguments built by code', () => {
    const { steps, unsupported } = compileRequest(req([read()]), allowed, 'x')
    expect(unsupported).toEqual([])
    expect(steps[0]).toMatchObject({ tool: 'sales_by_items', args: { prefix: 'CRT', weeks: 6 } })
  })
  it('an operation the person\'s assistants do not have is said, not substituted', () => {
    const { steps, unsupported } = compileRequest(req([read()]), new Set(['stock_by_items']), 'x')
    expect(steps).toEqual([]); expect(unsupported.join()).toMatch(/sales_by_items is not available/)
  })
  it('a reminder always carries the person\'s own words; an order without an item and quantity is not guessed', () => {
    const r = req([read(), { id: 'o2', kind: 'reminder', domain: 'planner', dependsOn: ['o1'], action: { type: 'reminder', when: 'tomorrow' } }, { id: 'o3', kind: 'order', domain: 'orders', action: { type: 'add_to_order' } }])
    const { steps, unsupported } = compileRequest(r, allowed, 'remind me tomorrow')
    expect(steps.map((s) => s.kind)).toEqual(['read', 'reminder'])
    expect(steps[1]).toMatchObject({ tool: 'draft_reminder', args: { text: 'remind me tomorrow' }, dependsOn: ['o1'] })
    expect(unsupported.join()).toMatch(/needs an item code and a quantity/)
  })
})
