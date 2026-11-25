import { describe, expect, it } from 'vitest'
import { staleNote } from './fresh'

const now = new Date('2026-11-25T03:00:00Z')

describe('staleNote', () => {
  it('says nothing about data from this week', () => {
    expect(staleNote('2026-11-23T23:59:59.000Z', now)).toBeUndefined()
    expect(staleNote('2026-11-18T05:00:00Z', now)).toBeUndefined() // 7 days
  })
  it('names the date once the data is older than 8 days', () => {
    expect(staleNote('2026-11-10T23:59:59Z', now)).toBe('Based on data from 11 Nov') // Melbourne is ahead of UTC, so late on the 10th is the 11th there
  })
  it('says nothing when there is no date or it cannot be read', () => {
    expect(staleNote(null, now)).toBeUndefined(); expect(staleNote(undefined, now)).toBeUndefined(); expect(staleNote('not a date', now)).toBeUndefined()
  })
})
