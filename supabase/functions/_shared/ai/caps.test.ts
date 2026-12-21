import { describe, expect, it } from 'vitest'
import { DEFAULT_CAPS, capsFor } from './handler'
import { checkCaps } from './policy'

describe('the daily limit per person', () => {
  const used = { request: 0, userDay: 250_000, storeMonth: 1_000, globalMonth: 1_000 }
  it('stops a staff member who has used today\'s allowance', () => {
    expect(checkCaps(used, capsFor(DEFAULT_CAPS, { admin: false }))).toMatchObject({ ok: false, reason: 'You have reached today\'s limit for the assistant.' })
  })
  it('never stops an admin for the day', () => expect(checkCaps(used, capsFor(DEFAULT_CAPS, { admin: true })).ok).toBe(true))
  it('still holds an admin to the store and business monthly limits', () => {
    expect(checkCaps({ ...used, storeMonth: DEFAULT_CAPS.storeMonth }, capsFor(DEFAULT_CAPS, { admin: true })).ok).toBe(false)
    expect(checkCaps({ ...used, globalMonth: DEFAULT_CAPS.globalMonth }, capsFor(DEFAULT_CAPS, { admin: true })).ok).toBe(false)
  })
})
