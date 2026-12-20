import { describe, expect, it } from 'vitest'
import { extractConstraints, typedPlan } from './constraints'
import { canonicalQuestion, comparePlan, constraintsOf, planOf, questionFor, requestFromConstraints, validateBusinessRequest } from './request'

// A spread of different ranges, periods, limits and measures: the contract must carry every one of them, whatever the words.
const QUESTIONS = [
  'sales of items starting with CRT over the last 6 weeks', 'stock of HNG items with fewer than 5 on hand', 'what should I reorder from LMP excluding anything already on order',
  'weekly sales of BSK items for the last 12 weeks', 'ELF items with under 3 weeks of cover', 'which ELF items are overstocked', 'sales by category over 8 weeks',
  'items starting with ABC on order', 'items starting with XYZ that sold nothing in the last 10 weeks', 'reorder items from vendor ELFV01',
]

describe('the contract carries what the typed constraints carry (modes A and B build it; the same engine runs it)', () => {
  for (const q of QUESTIONS) {
    it(`round trip: ${q}`, () => {
      const c = extractConstraints(q)
      const req = requestFromConstraints(c, q)
      expect(validateBusinessRequest(JSON.parse(JSON.stringify(req))).ok).toBe(true)
      const back = constraintsOf(req.objectives[0])
      expect(typedPlan(back)).toEqual(typedPlan(c))
      // a question no typed operation covers (a whole-store figure with no limit) stays untyped in the contract too, and is said not to be covered
      expect(comparePlan(req.objectives[0], planOf(req.objectives[0])).ok).toBe(typedPlan(c) !== null)
    })
  }
  it('the canonical question reads back into the same plan (so the pipeline\'s own checks agree with the contract)', () => {
    for (const q of QUESTIONS) {
      const o = requestFromConstraints(extractConstraints(q), q).objectives[0]
      const again = typedPlan(extractConstraints(canonicalQuestion(o)))
      expect(again, q).toEqual(planOf(o))
    }
  })
})

describe('validateBusinessRequest is strict', () => {
  const good = () => ({ v: 1, text: 'x', channel: 'text', objectives: [{ id: 'o1', kind: 'read', domain: 'sales', metrics: ['sales'], dimensions: [], selectors: [{ kind: 'item_prefix', value: 'CRT' }], filters: [], exclusions: [], period: { weeks: 8 }, dependsOn: [] }], missing: [], ambiguity: [], references: [] })
  it('accepts a well-formed request and fills in what the model may not decide', () => {
    const v = validateBusinessRequest({ ...good(), objectives: [{ ...good().objectives[0], kind: 'draft', domain: 'purchasing', needsConfirmation: false, evidenceRequired: false }] })
    expect(v.ok && v.request.objectives[0].needsConfirmation).toBe(true) // an action always needs confirmation, whatever was written
    const r = validateBusinessRequest(good())
    expect(r.ok && r.request.objectives[0].evidenceRequired).toBe(true)
  })
  it.each([
    ['an unknown top-level field (a store id, a role, a user)', { ...good(), storeId: 'aaaa', roles: ['admin'] }],
    ['an unknown objective field', { ...good(), objectives: [{ ...good().objectives[0], sql: 'select 1' }] }],
    ['a selector with SQL-ish characters', { ...good(), objectives: [{ ...good().objectives[0], selectors: [{ kind: 'item_prefix', value: "CRT'; drop table x;--" }] }] }],
    ['a period of 400 weeks', { ...good(), objectives: [{ ...good().objectives[0], period: { weeks: 400 } }] }],
    ['a fractional budget', { ...good(), objectives: [{ ...good().objectives[0], budgetCents: 10.5 }] }],
    ['an unknown metric', { ...good(), objectives: [{ ...good().objectives[0], metrics: ['profit_margin_secret'] }] }],
    ['a dependency on nothing', { ...good(), objectives: [{ ...good().objectives[0], dependsOn: ['zz'] }] }],
    ['five objectives', { ...good(), objectives: Array.from({ length: 5 }, (_, i) => ({ ...good().objectives[0], id: `o${i}` })) }],
    ['a wrong version', { ...good(), v: 2 }],
    ['a string instead of an object', 'select * from sales'],
  ])('rejects %s', (_n, raw) => { expect(validateBusinessRequest(raw).ok).toBe(false) })
})

describe('comparePlan and questionFor', () => {
  it('a plan that dropped a constraint is caught, with the constraint named', () => {
    const o = requestFromConstraints(extractConstraints('stock of HNG items with fewer than 5 on hand excluding anything on order'), 'x').objectives[0]
    const plan = planOf(o)!
    const dropped = { ...plan, args: { ...plan.args, stock_below: undefined } }
    const cmp = comparePlan(o, dropped)
    expect(cmp.ok).toBe(false); expect(cmp.issues.join(' ')).toMatch(/stock level/)
    expect(comparePlan(o, null).ok).toBe(false)
  })
  it('an ambiguity or a missing item becomes one targeted question; nothing missing means it can run', () => {
    const r = requestFromConstraints(extractConstraints('sales of items starting with CRT'), 'x')
    expect(questionFor(r)).toBeNull()
    expect(questionFor({ ...r, ambiguity: [{ term: 'ELFV', options: ['a code range', 'a supplier'] }] })).toMatch(/could mean a code range or a supplier/)
    expect(questionFor({ ...r, missing: ['Which supplier'] })).toBe('Which supplier?')
  })
})
