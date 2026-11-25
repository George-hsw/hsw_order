import { describe, expect, it } from 'vitest'
import { labelFor, parseWhen, zonedToUtc } from './when'

// "Now" for every test: Wednesday 25 November 2026, 10:15 in Melbourne (daylight saving, UTC+11).
const NOW = zonedToUtc(2026, 11, 25, 10, 15)
const at = (y: number, m: number, d: number, h = 9, min = 0) => zonedToUtc(y, m, d, h, min)
const go = (s: string) => parseWhen(s, NOW)

describe('zonedToUtc', () => {
  it('knows Melbourne is 11 hours ahead of UTC in November and 10 in winter', () => {
    expect(new Date(zonedToUtc(2026, 11, 25, 10, 15)).toISOString()).toBe('2026-11-24T23:15:00.000Z')
    expect(new Date(zonedToUtc(2026, 7, 1, 10, 0)).toISOString()).toBe('2026-07-01T00:00:00.000Z')
  })
  it('a time on the day daylight saving starts or ends is still the right wall-clock time', () => {
    expect(labelFor(zonedToUtc(2026, 10, 4, 9, 0))).toBe('Sun 4 Oct, 9:00 am') // starts 4 Oct 2026
    expect(labelFor(zonedToUtc(2027, 4, 4, 9, 0))).toBe('Sun 4 Apr, 9:00 am') // ends 4 Apr 2027
  })
})

describe('parseWhen: the moment', () => {
  it.each([
    ['remind me to call Pat tomorrow at 3pm', at(2026, 11, 26, 15), 'Call Pat'],
    ['remind me to call Pat tomorrow', at(2026, 11, 26, 9), 'Call Pat'],
    ['remind me to phone the vendor today at 4:30pm', at(2026, 11, 25, 16, 30), 'Phone the vendor'],
    ['remind me about the stocktake on Friday', at(2026, 11, 27, 9), 'The stocktake'],
    ['remind me to order tubs next Monday at 8am', at(2026, 11, 30, 8), 'Order tubs'],
    ['remind me to check the delivery next week', at(2026, 11, 30, 9), 'Check the delivery'],
    ['remind me to ring Sam on 28 Nov', at(2026, 11, 28, 9), 'Ring Sam'],
    ['remind me to ring Sam on November 28th at 2pm', at(2026, 11, 28, 14), 'Ring Sam'],
    ['remind me to send the invoice on 3/12', at(2026, 12, 3, 9), 'Send the invoice'],
    ['remind me to send the invoice on 3/12/2026 at 11:00', at(2026, 12, 3, 11), 'Send the invoice'],
    ['remind me to count the front shelf in 3 days', at(2026, 11, 28, 9), 'Count the front shelf'],
    ['remind me to follow up in two weeks', at(2026, 12, 9, 9), 'Follow up'],
    ['remind me to take the parcel in 2 hours', NOW + 2 * 3_600_000, 'Take the parcel'],
    ['remind me to call back in 30 minutes', NOW + 30 * 60_000, 'Call back'],
    ['remind me to lock the cage at 5pm', at(2026, 11, 25, 17), 'Lock the cage'],
    ['remind me to lock the cage this afternoon', at(2026, 11, 25, 14), 'Lock the cage'],
    ['remind me to lock up tonight', at(2026, 11, 25, 18), 'Lock up'],
    ['remind me to call Pat the day after tomorrow at noon', at(2026, 11, 27, 12), 'Call Pat'],
    ['set a reminder to pay the freight on Thursday', at(2026, 11, 26, 9), 'Pay the freight'],
    ['please remind me to open the new range tomorrow morning', at(2026, 11, 26, 9), 'Open the new range'],
  ])('%s', (q, due, text) => { const r = go(q); expect(r.due).toBe(due); expect(r.text).toBe(text) })

  it('a time that has already passed today means the next day; a weekday that is today means next week', () => {
    expect(go('remind me to call Pat at 8am').due).toBe(at(2026, 11, 26, 8))
    expect(go('remind me to call Pat on Wednesday').due).toBe(at(2026, 12, 2, 9)) // today is Wednesday
    expect(go('remind me to call Pat on Tuesday').due).toBe(at(2026, 12, 1, 9))
  })
  it('"28 Nov" said after it has passed means next year; an explicit year is kept', () => {
    const later = zonedToUtc(2026, 11, 30, 10, 0)
    expect(parseWhen('remind me to ring Sam on 28 Nov', later).due).toBe(at(2027, 11, 28, 9))
    expect(parseWhen('remind me to ring Sam on 28 Nov 2026', later).due).toBeNull() // that was in the past
  })
  it('gives the label the store would say', () => { expect(go('remind me to call Pat tomorrow at 3pm').label).toBe('Thu 26 Nov, 3:00 pm') })
})

describe('parseWhen: what it will not guess', () => {
  it.each([
    'remind me to call Pat',
    'remind me about it sometime',
    'remind me to ring Sam on 31 Feb',
    'remind me to ring Sam on 45/13',
    'remind me to call Pat in 5000 days',
    'remind me to call Pat on 28 Nov 2020',
    'remind me to call Pat at 25:99',
  ])('%s: no moment, so the person is asked', (q) => { expect(go(q).due).toBeNull(); expect(go(q).label).toBe('') })
  it('with nothing left to remember, the text is empty (the caller asks what to remember)', () => {
    expect(go('remind me tomorrow at 3pm').text).toBe('')
    expect(go('remind me to').text).toBe('')
  })
  it('a reminder more than a year away is not accepted', () => { expect(go('remind me to renew the lease on 1 Jan 2030').due).toBeNull() })
})
