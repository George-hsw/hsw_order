// Which store a question is about, for a person who sees many: their words decide it, in code.
import { describe, expect, it } from 'vitest'
import { resolveScope } from './scope'
import { storeFrom } from './chats'

const stores = ['Brookvale', 'Moore Park', 'Macquarie Park', 'Port Macquarie', 'Mt. Gravatt', 'Richmond'].map((name, i) => ({ id: `s${i}`, name }))
const ask = (q: string, previous?: string) => resolveScope(q, stores, previous)

describe('which store the words mean', () => {
  it.each([['What were sales last week?'], ['most sold item this month'], ['how many items did we sell']])('%s: no store named, so the whole business', (q) => { expect(ask(q)).toEqual({ kind: 'all' }) })
  it.each([['sales at Brookvale last week', 's0'], ['how is MOORE PARK going', 's1'], ['Port Macquarie sales', 's3'], ['sales for Mount Gravatt', 's4'], ['sales for mt gravatt', 's4']])('%s names one store', (q, id) => { expect(ask(q)).toMatchObject({ kind: 'store', id }) })
  it('a follow-up stays on the store the chat was about, until another is named or all stores are asked for', () => {
    expect(ask('and the week before?', 's0')).toMatchObject({ kind: 'store', id: 's0' })
    expect(ask('and Richmond?', 's0')).toMatchObject({ kind: 'store', id: 's5' })
    for (const q of ['all stores last week', 'and for the whole business?', 'how is the business going']) expect(ask(q, 's0')).toEqual({ kind: 'all' })
    expect(ask('and the week before?', '')).toEqual({ kind: 'all' })
  })
  it('asks, never guesses, when the name is unclear', () => {
    expect(ask('sales at Brokvale last week')).toMatchObject({ kind: 'ask', text: expect.stringContaining('Did you mean Brookvale') })
    expect(ask('sales at Macquarie')).toMatchObject({ kind: 'ask', text: expect.stringMatching(/Macquarie Park or Port Macquarie/) })
    expect(ask('compare Brookvale and Richmond')).toMatchObject({ kind: 'ask', text: expect.stringContaining('one store or the whole business') })
  })
  it.each([['which store sold the most?'], ['sales by store last week'], ['best performing stores']])('%s: ranking stores is said to be not possible yet', (q) => { expect(ask(q)).toMatchObject({ kind: 'ask', text: expect.stringContaining('cannot rank or compare') }) })
  it('app usage by store is not a sales ranking', () => { expect(ask('app usage by store this week')).toEqual({ kind: 'all' }) })
  it('the chat remembers the last store said, and the whole business', () => {
    expect(storeFrom([{ store: 's0' }, { q: 'x' }])).toBe('s0'); expect(storeFrom([{ store: 's0' }, { store: '' }])).toBe(''); expect(storeFrom([{ q: 'x' }])).toBeUndefined()
  })
})
