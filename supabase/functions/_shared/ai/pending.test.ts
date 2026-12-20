import { describe, expect, it } from 'vitest'
import { amountCents, apply, draftObjective, keptNote, live, open, patches, readDelta, sentence } from './pending'

const T0 = Date.parse('2026-10-21T00:00:00Z')
const base = () => open(draftObjective({ budgetCents: 200000 }), 'vendor', 'Which supplier?', T0)

describe('an open request keeps everything the person said until they change it', () => {
  it('a bare supplier answer completes the request and keeps the budget', () => {
    const o = base(); const d = readDelta('ELFV01', o.needs)
    expect(d).toEqual({ vendor: 'ELFV01' })
    const n = apply(o, d, T0 + 1000)
    expect(n.needs).toBeNull(); expect(n.revision).toBe(1)
    expect(sentence(n)).toBe('prepare a draft order for vendor ELFV01 within a budget of $2000.00')
  })
  it('"actually make it $1,500" changes only the budget; the supplier stays', () => {
    const done = apply(base(), { vendor: 'ELFV01' }, T0)
    const d = readDelta('Actually make it $1,500.', done.needs)
    expect(d).toEqual({ budgetCents: 150000 })
    expect(sentence(apply(done, d, T0))).toBe('prepare a draft order for vendor ELFV01 within a budget of $1500.00')
  })
  it('"exclude products already on order" adds the exclusion and keeps supplier and budget', () => {
    const done = apply(apply(base(), { vendor: 'ELFV01' }, T0), { budgetCents: 150000 }, T0)
    const d = readDelta('Exclude products already on order.', done.needs)
    expect(d).toEqual({ excludeOnOrder: true })
    const n = apply(done, d, T0)
    expect(sentence(n)).toBe('prepare a draft order for vendor ELFV01 within a budget of $1500.00, excluding anything already on order')
    expect(n.revision).toBe(3)
    expect(keptNote(n)).toBe('I have kept the budget of $1500.00, leaving out anything already on order.')
  })
  it('without a supplier it stays open and still asks for one', () => {
    const n = apply(base(), { budgetCents: 100000 }, T0)
    expect(n.needs).toBe('vendor'); expect(sentence(n)).toBe('prepare a draft order within a budget of $1000.00')
  })
  it('a bare word is a supplier ONLY while a supplier is what was asked for', () => {
    expect(readDelta('ELFV01', null)).toEqual({})
    expect(readDelta('ELFV01', 'vendor')).toEqual({ vendor: 'ELFV01' })
    expect(readDelta('what are my sales', 'vendor')).toEqual({})
  })
  it('an explicit "supplier X" works either way, and a long message is a request of its own', () => {
    expect(readDelta('make it for supplier ABC001', null)).toEqual({ vendor: 'ABC001' })
    expect(readDelta('please prepare a completely new draft order for the vendor I mentioned earlier with the budget changed to $1,000 and also the stock excluded where it is on order', null)).toEqual({})
  })
  it('a message about something else is not a patch', () => {
    expect(patches('what did ELF sell over $500 last week', readDelta('what did ELF sell over $500 last week', null))).toBe(false)
    expect(patches('how are sales going, under $300 a day', readDelta('how are sales going, under $300 a day', null))).toBe(false)
    expect(patches('make it $900', readDelta('make it $900', null))).toBe(true)
  })
  it('the LAST amount of one sentence is the budget (a correction inside the sentence wins)', () => {
    expect(amountCents('within $5,000. Actually make that $2,000')).toBe(200000)
    expect(amountCents('no money mentioned')).toBeUndefined()
  })
  it('expires, and ignores a clock that is in the future', () => {
    const o = base()
    expect(live(o, T0 + 29 * 60_000)).toBe(true)
    expect(live(o, T0 + 31 * 60_000)).toBe(false)
    expect(live(o, T0 - 10 * 60_000)).toBe(false)
    expect(live(undefined, T0)).toBe(false)
  })
})
