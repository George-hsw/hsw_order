// Which store a question is about, for a person who sees many: their words decide it, in code.
import { describe, expect, it } from 'vitest'
import { answersAsk, resolveScope } from './scope'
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
  it.each([['sales at Brokvale last week', 's0'], ['What are the sales for Richmnod store?', 's5'], ['sales for Brookvalle', 's0']])('%s: a slip that can only be one store is that store', (q, id) => { expect(ask(q)).toMatchObject({ kind: 'store', id }) })
  it('asks, never guesses, when the words could mean more than one store', () => {
    expect(ask('sales at Macquarie')).toMatchObject({ kind: 'ask', text: expect.stringMatching(/Macquarie Park or Port Macquarie/) })
  })
  it('a store name sent in reply answers the question that was asked about', () => {
    const last = { q: 'sales at Macquarie', a: (ask('sales at Macquarie') as { text: string }).text }
    for (const reply of ['Port Macquarie', 'I mean Port Macquarie', 'yes, Port Macquarie']) expect(answersAsk(reply, last, stores)).toMatchObject({ question: 'sales at Macquarie', scope: { id: 's3' } })
    expect(answersAsk('all stores', last, stores)).toMatchObject({ scope: { kind: 'all' } })
    expect(answersAsk('how many quotes are open?', last, stores)).toBeNull() // a new question is a new question
    expect(answersAsk('Richmond', { q: 'x', a: 'In week 45 you sold $5.' }, stores)).toBeNull()
  })
  it('two stores named side by side are compared across the business', () => { expect(ask('compare Brookvale and Richmond')).toEqual({ kind: 'all', compare: ['s0', 's5'] }) })
  it.each([['which store sold the most?'], ['sales by store last week'], ['best performing stores']])('%s: answered across the business, even in a chat about one store', (q) => { expect(ask(q, 's0')).toEqual({ kind: 'all' }) })
  it('the chat remembers the last store said, and the whole business', () => {
    expect(storeFrom([{ store: 's0' }, { q: 'x' }])).toBe('s0'); expect(storeFrom([{ store: 's0' }, { store: '' }])).toBe(''); expect(storeFrom([{ q: 'x' }])).toBeUndefined()
  })
})
