import { describe, expect, it } from 'vitest'
import { NO_CONTEXT, NO_LIST, unclearFor } from './clarify'
import { UNCLEAR } from './router'

describe('unclearFor names the specific thing that is missing', () => {
  it('a message that points at "those" when the chat holds no list asks for the range, not "I did not quite get that"', () => {
    for (const q of ['Only those sold items with fewer than five', 'just the same ones but in blue', 'and for them?', 'only those under ten dollars']) expect(unclearFor(q, true), q).toBe(NO_LIST)
  })
  it('with no earlier question at all it says so instead', () => {
    expect(unclearFor('and for them?', false)).toBe(NO_CONTEXT)
  })
  it('a message with its own named range is never treated as pointing at a list; and an unrelated message stays generic', () => {
    expect(unclearFor('those ELF things please', true)).toBe(UNCLEAR)
    expect(unclearFor('blah blah', true)).toBe(UNCLEAR)
  })
  it('the wording has no figures', () => { expect(NO_LIST).not.toMatch(/\$\d|\b\d{2,}\b/) })
})

describe('a message that names something but asks nothing', () => {
  it('says what was understood and asks the one missing thing, instead of a generic apology', () => {
    expect(unclearFor('ELF001', false)).toMatch(/I have “ELF001”\. What would you like to know about it/)
    expect(unclearFor('abc001', false)).toMatch(/“ABC001”/)
  })
  it('a message with nothing recognisable keeps the plain question', () => { expect(unclearFor('hmm', false)).toBe(UNCLEAR) })
})
