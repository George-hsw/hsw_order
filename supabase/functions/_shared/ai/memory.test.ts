// What George remembers: short replies carry a report on, and only the choices a person asks for are kept.
import { describe, expect, it } from 'vitest'
import { applyPrefs, continueReport, memoryReply, parseMemory } from './memory'
import { parseReport } from './report'

const dims = { category: ['Kitchen', 'Bathroom'], division: ['Home'], status: ['ACTIVE'] }
const last = { by: 'category', filters: ['vendor V1'], period: 'for the last 4 weeks' }

describe('a short reply carries the report on', () => {
  it.each([
    ['by item', 'Sales report by item, vendor V1, for the last 4 weeks'],
    ['and by vendor?', 'Sales report by vendor, vendor V1, for the last 4 weeks'],
    ['and last month?', 'Sales report by category, vendor V1, last month'],
    ['just Kitchen', 'Sales report by item, vendor V1, just Kitchen, for the last 4 weeks'],
    ['what about vendor V2', 'Sales report by item, vendor V2, for the last 4 weeks'],
  ])('%s', (reply, want) => { expect(continueReport(reply, last)).toBe(want) })
  it('what it builds asks for the same filters again', () => { expect(parseReport(continueReport('just Kitchen', last)!, dims)).toMatchObject({ by: 'item', vendor: 'V1', category: 'Kitchen' }) })
  it.each([['What are my reminders?'], ['sales by item for Brookvale'], ['draft an order for vendor V100'], ['how many quotes are open last week'], ['thanks'], ['yes']])('%s is a question of its own', (q) => { expect(continueReport(q, last)).toBeNull() })
})

describe('remembering across chats', () => {
  it('reads what to remember', () => {
    expect(parseMemory('From now on group reports by vendor')).toEqual({ kind: 'set', items: [{ key: 'report_by', value: 'vendor' }] })
    expect(parseMemory('always show categories for the last 4 weeks in reports')).toEqual({ kind: 'set', items: [{ key: 'report_by', value: 'category' }, { key: 'period', value: 'weeks:4' }] })
    expect(parseMemory('forget everything')).toEqual({ kind: 'forget' }); expect(parseMemory('forget the period')).toEqual({ kind: 'forget', key: 'period' })
    expect(parseMemory('What do you remember about me?')).toEqual({ kind: 'list' })
    expect(parseMemory('remember I like blue')).toEqual({ kind: 'help' }) // only offers what it can do
  })
  it.each([['remember to call Pat tomorrow'], ['remind me always on Friday'], ['What are my sales by vendor?'], ['forget it'], ['sales report for the last 4 weeks']])('%s is not a memory request', (q) => { expect(parseMemory(q)).toBeNull() })
  it('applies only to reports, and what is said wins', () => {
    const prefs = { report_by: 'vendor', period: 'weeks:4' }
    expect(applyPrefs('Sales report', prefs)).toBe('Sales report, by vendor, for the last 4 weeks')
    expect(applyPrefs('Sales report by item last month', prefs)).toBe('Sales report by item last month')
    expect(applyPrefs('What were sales last week?', prefs)).toBe('What were sales last week?')
    expect(applyPrefs('How are my sales going?', prefs)).toBe('How are my sales going?')
    expect(parseReport(applyPrefs('Sales report', prefs), dims)).toMatchObject({ by: 'vendor' })
  })
  it('says what it will do in plain words', () => {
    expect(memoryReply({ kind: 'set', items: [{ key: 'period', value: 'weeks:8' }] }, {})).toContain('the last 8 weeks')
    expect(memoryReply({ kind: 'list' }, {})).toContain('not remembering anything')
  })
})

describe('spelling slips in names', () => {
  it.each([['sales report for Kitchne', 'Kitchen'], ['sales breakdown Bathrom', 'Bathroom']])('%s', (q, name) => { expect(parseReport(q, dims)).toMatchObject({ category: name }) })
})
