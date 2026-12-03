import { describe, expect, it } from 'vitest'
import { staffDecision, staffSessionOf } from './staff'

const req = (h?: string) => new Request('https://x.test', { headers: h === undefined ? {} : { 'x-staff-session': h } })
const ann = { id: 'staff-ann', storeId: 'store-1', name: 'Ann' }

describe('staff session on the server functions', () => {
  it('reads the session id from the header, and ignores anything that is not one', () => {
    expect(staffSessionOf(req('5c000000-0000-4000-8000-00000000000a'))).toBe('5c000000-0000-4000-8000-00000000000a')
    expect(staffSessionOf(req(' 5C000000-0000-4000-8000-00000000000A '))).toBe('5C000000-0000-4000-8000-00000000000A')
    expect(staffSessionOf(req())).toBeNull()
    expect(staffSessionOf(req(''))).toBeNull()
    expect(staffSessionOf(req('1001'))).toBeNull()
    expect(staffSessionOf(req("x' or 1=1 --"))).toBeNull()
  })
  it('a personal login is unchanged: no staff needed, none recorded', () => {
    expect(staffDecision(false, null, 'store-1')).toEqual({ ok: true, staff: null })
    expect(staffDecision(false, ann, 'store-2')).toEqual({ ok: true, staff: null })
  })
  it('a store login needs a live staff session for the document\'s store', () => {
    expect(staffDecision(true, null, 'store-1')).toMatchObject({ ok: false, status: 403, code: 'staff_session_required' })
    expect(staffDecision(true, ann, 'store-2')).toMatchObject({ ok: false, status: 403, code: 'staff_wrong_store' })
    expect(staffDecision(true, ann, 'store-1')).toEqual({ ok: true, staff: ann })
  })
})
