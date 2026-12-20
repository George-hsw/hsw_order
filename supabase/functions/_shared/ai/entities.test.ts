import { describe, expect, it } from 'vitest'
import { askAbout, candidateTerms, interpret, readAs, resolveTerms, rewrite } from './entities'
import type { TermCounts } from './entities'

const counts = (o: Partial<TermCounts> = {}): TermCounts => ({ n_exact: 0, exact_code: null, n_prefix: 0, sample: null, n_desc: 0, n_desc_outside: 0, n_vendor: 0, ...o })

describe('interpret: what a word means in the person\'s own stock', () => {
  it('a code range, with a description hit on the same word, is read as the range (codes are what staff abbreviate)', () => {
    const r = interpret('ELF', counts({ n_prefix: 4, sample: ['ELF001'], n_desc: 5, n_desc_outside: 1 }))
    expect(r).toMatchObject({ kind: 'prefix', n: 4 })
  })
  it('an exact code that is not the start of anything else is that code, whatever its length', () => {
    expect(interpret('X1', counts({ n_exact: 1, exact_code: 'X1', n_prefix: 1 }))).toEqual({ kind: 'code', term: 'X1', code: 'X1' })
  })
  it('an exact code that also starts a range is read as the range that contains it', () => {
    const r = interpret('X1', counts({ n_exact: 1, exact_code: 'X1', n_prefix: 3, n_vendor: 0 }))
    expect(r.kind).toBe('prefix') // exact plus siblings: the range (it contains the item); the answer names how many
  })
  it('a word that is both a code range and a supplier is ambiguous and the question names both', () => {
    const r = interpret('ELFV', counts({ n_prefix: 2, n_vendor: 1 }))
    expect(r.kind).toBe('ambiguous')
    expect(askAbout(r)).toMatch(/could mean .* or .*Which one/)
  })
  it('a description-only word is a description search; nothing at all is said plainly with a way forward', () => {
    expect(interpret('crate', counts({ n_desc: 3, n_desc_outside: 3 })).kind).toBe('description')
    const none = interpret('qqq', counts())
    expect(none.kind).toBe('none')
    expect(askAbout(none)).toMatch(/could not find anything in your stock called “qqq”.*item code/)
  })
})

describe('candidateTerms', () => {
  it('takes the planner\'s unresolved word, a short code, and a lowercase word after a preposition; never ordinary words', () => {
    expect(candidateTerms('how much X1 do I have', [])).toEqual([{ term: 'X1', strong: true }])
    expect(candidateTerms('whats the stock like on elf', [])).toEqual([{ term: 'elf', strong: false }])
    expect(candidateTerms('sales of items last week', [])).toEqual([])
    expect(candidateTerms('which store sold more ELF', ['ELF'])).toEqual([{ term: 'ELF', strong: true }])
    expect(candidateTerms('what is on order at the moment', [])).toEqual([])
  })
  it('does not treat quote numbers, weeks or financial years as codes, and caps the list', () => {
    expect(candidateTerms('invoice Q14 for week W12 in FY26', [])).toEqual([])
    expect(candidateTerms('stock on aa and on bb and on cc and on dd', []).length).toBeLessThanOrEqual(3)
  })
})

describe('resolveTerms and rewrite', () => {
  const lookup = async (t: string) => (t.toLowerCase() === 'elf' ? counts({ n_prefix: 4, sample: ['ELF001'] }) : t === 'X1' ? counts({ n_exact: 1, exact_code: 'X1', n_prefix: 1 }) : t === 'boom' ? Promise.reject(new Error('x')) as never : counts())
  it('a failing lookup is skipped (the older path is used), not fatal', async () => {
    const out = await resolveTerms([{ term: 'boom', strong: true }, { term: 'elf', strong: false }], lookup)
    expect(out.map((o) => o.kind)).toEqual(['prefix'])
  })
  it('rewrites the word so the typed rules read it as intended, keeping everything else', () => {
    expect(rewrite('whats the stock like on elf', { kind: 'prefix', term: 'elf', n: 4, sample: [] })).toBe('whats the stock like on items starting with ELF')
    expect(rewrite('how much X1 do I have', { kind: 'code', term: 'X1', code: 'X1' })).toBe('how much items starting with X1 do I have')
    expect(rewrite('sales of elf', { kind: 'prefix', term: 'zzz', n: 1, sample: [] })).toBeNull()
  })
  it('says how it read the word, in one line with no figures of its own', () => {
    expect(readAs({ kind: 'prefix', term: 'elf', n: 4, sample: [] })).toBe('I read “elf” as items whose code starts with ELF.')
  })
})
