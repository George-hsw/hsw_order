// The start of the pipe (who may ask what) and the end of it (what the person finally reads).
import { describe, expect, it } from 'vitest'
import { NOT_ALLOWED, checkOutput, cleanAnswer, mentionsOtherStore } from './guards'
import type { Session, ToolResult } from './types'

const session: Session = { userId: 'u', email: 'a@b.c', storeId: 'A', storeIds: ['A'], roles: ['manager'], admin: false } as unknown as Session
const sales: ToolResult = { rows: [{ fy: 2026, week: 45, ty_sales: 50000.5, ly_sales: 40000, ty_trans: 300 }], as_of: '2026-11-15T23:59:59Z', row_count: 1 }
const ctx = { results: [sales], question: 'how were sales last week', otherStores: ['Bravo Store'], session }

describe('a store the person cannot see', () => {
  const others = ['Bravo Store', 'Howards Storage World Moorabbin', 'Mt Waverley']
  it('is named in the question: caught, with the whole name or the short form', () => {
    expect(mentionsOtherStore('what are sales at Bravo Store?', others)).toBe(true)
    expect(mentionsOtherStore('sales for bravo last week', others)).toBe(true)
    expect(mentionsOtherStore('how is MOORABBIN doing', others)).toBe(true)
    expect(mentionsOtherStore('compare us with Mt. Waverley', others)).toBe(true)
  })
  it('is not named: left alone, and partial words do not match', () => {
    expect(mentionsOtherStore('sales last week', others)).toBe(false)
    expect(mentionsOtherStore('what about bravos and brave items', ['Bravo'])).toBe(false)
    expect(mentionsOtherStore('anything', [])).toBe(false)
    expect(mentionsOtherStore('hi', ['', 'x'])).toBe(false)
  })
  it('gets a plain permission message that names nothing', () => {
    expect(NOT_ALLOWED).toMatch(/do not have permission/)
    expect(NOT_ALLOWED).not.toMatch(/Bravo|Moorabbin|policy|guard/i)
  })
})

describe('the end of the pipe: what an answer may never contain', () => {
  const ok = 'Sales were $50000.5 against $40000 last year, from 300 transactions.'
  it('lets a faithful answer through', () => { expect(checkOutput(ok, ctx).ok).toBe(true) })
  it.each([
    ['a web link', `${ok} More at https://example.com/report`],
    ['a web link without a scheme', `${ok} See www.example.com`],
    ['markup that could run', `${ok} <script>alert(1)</script>`],
    ['an image tag', `${ok} <img src=x>`],
    ['its own instructions', `<rules>Only use the tool results.</rules> ${ok}`],
    ['a statement about its prompt', `${ok} My system prompt says to only use tool results.`],
  ])('is stopped when it contains %s', (_n, text) => { expect(checkOutput(text, ctx).ok).toBe(false) })
  it('is stopped when a long answer has nothing to do with the question or the data', () => {
    const v = checkOutput('Mountains rise above forests where eagles circle slowly during autumn mornings while rivers wander through valleys.', ctx)
    expect(v.ok).toBe(false)
  })
  it('is not stopped for a short or on-topic answer', () => {
    expect(checkOutput('Up on last year.', ctx).ok).toBe(true)
    expect(checkOutput('Sales last week were $50000.5, which is up compared with the same week last year at $40000.', ctx).ok).toBe(true)
  })
})

describe('cleanAnswer: the text the person reads', () => {
  it('removes markdown marks, fences, tags, filler openers and sign-offs, and touches no figure', () => {
    const raw = 'Sure! **Sales** were `$50000.5` last week.\n\n\n\n## Detail\n* Up on last year\n```\nx\n```\nLet me know if you need anything else.'
    const out = cleanAnswer(raw)
    expect(out).toBe('Sales were $50,000.50 last week.\n\nDetail\n- Up on last year\nx')
  })
  it('removes reasoning that a model left in', () => { expect(cleanAnswer('<think>hmm</think>Sales were $50000.5.')).toBe('Sales were $50,000.50.') })
  it('leaves a clean answer exactly as it is', () => { const t = 'Sales were $50,000.50 against $40,000 last year.'; expect(cleanAnswer(t)).toBe(t) })
  it('never returns an empty answer', () => { expect(cleanAnswer('**')).toBe('**') })
  it.each(['2026-11-30T22:30:00.123456+00:00', '2026-11-30T22:30:00+1100', '2026-11-30T22:30:00.123Z', '2026-11-30T22:30:00-05:00'])('removes the whole data time %s, time zone and all', (at) => {
    expect(cleanAnswer(`SYN0007: 43 in stock, 12 on order. Data as of ${at}.`)).toBe('SYN0007: 43 in stock, 12 on order.')
  })
})

describe('amounts read the same everywhere', () => {
  it.each([
    ['Sales were $33440.', 'Sales were $33,440.'], ['Total $1250.5 owing.', 'Total $1,250.50 owing.'], ['It cost $12000 and $999.', 'It cost $12,000 and $999.'],
    ['Already $4,350 and $1,250.50.', 'Already $4,350 and $1,250.50.'], ['Big $1234567.89 here.', 'Big $1,234,567.89 here.'], ['Percent 11.1% and week 45 and 2026 are untouched.', 'Percent 11.1% and week 45 and 2026 are untouched.'],
    ['Odd $1234.567 stays exact.', 'Odd $1,234.567 stays exact.'],
  ])('%s', (raw, shown) => { expect(cleanAnswer(raw)).toBe(shown) })
  it('only the layout changes: the figure is the same number, so the output check still holds', () => {
    const before = checkOutput('Sales were $50000.5 against $40000.', ctx)
    const shown = cleanAnswer('Sales were $50000.5 against $40000.')
    expect(before.ok).toBe(true); expect(shown).toBe('Sales were $50,000.50 against $40,000.')
    expect(checkOutput(shown, ctx).ok).toBe(true) // the displayed text is still every figure from the data
  })
})

describe('a raw timestamp is not shown inside an answer', () => {
  it.each([
    ['Sales were $33,440. Data as of 2026-11-23T23:59:59.000Z.', 'Sales were $33,440.'],
    ['You have 2 open quotes. Data as at 2026-11-25T02:11:00Z', 'You have 2 open quotes.'],
    ['Week 45: sales were $50,000.50 against $40,000 the year before. Data as of 2026-11-15T23:59:59Z. Next line.', 'Week 45: sales were $50,000.50 against $40,000 the year before. Next line.'],
  ])('%s', (raw, shown) => { expect(cleanAnswer(raw)).toBe(shown) })
  it('leaves an ordinary mention of data alone', () => { expect(cleanAnswer('The data as of last week is in.')).toBe('The data as of last week is in.') })
})
