import { describe, expect, it } from 'vitest'
import { resultCsv, scopeChips } from './scope'

describe('scope chips', () => {
  it('say what the answer was worked out from, in plain words', () => {
    expect(scopeChips({ filters: [{ field: 'item_code', op: 'starts_with', value: 'ELF' }, { field: 'cover_weeks', op: 'lt', value: '2' }], weeks: { asked: 8, covered: 6, missing: [{}, {}] }, matched: 40, shown: 20 }))
      .toEqual(['Code starts with ELF', 'Under 2 weeks of cover', '6 of 8 weeks, 2 not loaded', 'Showing 20 of 40'])
  })
  it('nothing to show without evidence, and no weeks chip when none were asked for', () => {
    expect(scopeChips(null)).toEqual([]); expect(scopeChips({ filters: [], weeks: { asked: 0, covered: 0, missing: [] } })).toEqual([])
  })
  it('a long value is cut, never stretching the chip', () => {
    expect(scopeChips({ filters: [{ field: 'description', op: 'contains', value: 'x'.repeat(80) }] })[0].length).toBeLessThan(70)
  })
})

describe('resultCsv', () => {
  it('writes a header in words and one line per row, CRLF', () => {
    expect(resultCsv([{ item_code: 'ELF001', net_sales: 1200 }, { item_code: 'ELF002', net_sales: -5.5 }])).toBe('Item code,Net sales\r\nELF001,1200\r\nELF002,-5.5')
  })
  it('a text cell that would run as a formula is made plain text; a negative number stays a number', () => {
    const out = resultCsv([{ a: '=HYPERLINK("http://x")', b: '+1', c: '@SUM(1)', d: '-2', e: -2 }])
    expect(out.split('\r\n')[1]).toBe('"\'=HYPERLINK(""http://x"")",\'+1,\'@SUM(1),\'-2,-2')
  })
  it('commas, quotes and line breaks are quoted; objects are left out rather than written as [object Object]', () => {
    const out = resultCsv([{ name: 'a, "b"\nc', nested: { x: 1 } }])
    expect(out).toBe('Name\r\n"a, ""b""\nc"'); expect(out).not.toContain('object')
  })
})
