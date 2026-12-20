import { describe, expect, it } from 'vitest'
import { decide, fingerprint } from './briefSchedule.ts'
import type { BriefItem } from './planner.ts'

const rows: BriefItem[] = [{ area: 'money', priority: 1, text: '2 invoices are overdue.' }]
const on = { enabled: true, hour: 7, days: [1, 2, 3, 4, 5] }
const mon9 = { hour: 9, weekday: 1, dayKey: '2026-12-14' }

describe('opt-in briefings', () => {
  it('only a person who opted in is ever prepared for', () => {
    expect(decide(null, rows, null, 0, mon9, null, true)).toEqual({ prepare: false, why: 'not_opted_in' })
    expect(decide({ ...on, enabled: false }, rows, null, 0, mon9, null, true)).toEqual({ prepare: false, why: 'not_opted_in' })
  })
  it('on a chosen day, after the chosen hour, once a day', () => {
    expect(decide(on, rows, null, 0, mon9, null, true)).toEqual({ prepare: true })
    expect(decide(on, rows, null, 0, { ...mon9, weekday: 6 }, null, true)).toMatchObject({ why: 'not_today' })
    expect(decide(on, rows, null, 0, { ...mon9, hour: 6 }, null, true)).toMatchObject({ why: 'too_early' })
    expect(decide(on, rows, null, 0, mon9, '2026-12-14', true)).toMatchObject({ why: 'already_prepared_today' })
  })
  it('never from stale data, and never an empty brief', () => {
    expect(decide(on, rows, null, 0, mon9, null, false)).toMatchObject({ why: 'stale_data' })
    expect(decide(on, [{ area: 'clear', priority: 9, text: 'Nothing needs your attention right now.' }], null, 0, mon9, null, true)).toMatchObject({ why: 'nothing_to_say' })
  })
  it('the same list is not repeated within two days, but a changed one is, and so is the same list after two days', () => {
    const last = { at: 0, fingerprint: fingerprint(rows) }
    expect(decide(on, rows, last, 24 * 36e5, mon9, '2026-12-13', true)).toMatchObject({ why: 'nothing_new' })
    expect(decide(on, [...rows, { area: 'risk', priority: 2, text: 'x' }], last, 24 * 36e5, mon9, '2026-12-13', true)).toEqual({ prepare: true })
    expect(decide(on, rows, last, 49 * 36e5, mon9, '2026-12-12', true)).toEqual({ prepare: true })
  })
  it('a note about what could not be checked does not make an unchanged brief look new', () => {
    expect(fingerprint([...rows, { area: 'note', priority: 9, text: 'I could not check stock.' }])).toBe(fingerprint(rows))
  })
})
