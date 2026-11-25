import { describe, expect, it } from 'vitest'
import { aalOf, mayUseAdminRights } from './access'

const jwt = (claims: object) => `x.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`

describe('two-step sign-in on the server', () => {
  it('reads the sign-in level from the token, and treats anything odd as password only', () => {
    expect(aalOf(jwt({ aal: 'aal2' }))).toBe('aal2'); expect(aalOf(jwt({ aal: 'aal1' }))).toBe('aal1')
    expect(aalOf(jwt({}))).toBe('aal1'); expect(aalOf('garbage')).toBe('aal1'); expect(aalOf('')).toBe('aal1')
  })
  it('off changes nothing; on needs the code; the owner is exempt in on only until they set it up; strict has no exemption', () => {
    const p = { aal: 'aal1', owner: false, enrolled: false }
    expect(mayUseAdminRights({ ...p, mode: 'off' })).toBe(true)
    expect(mayUseAdminRights({ ...p, mode: 'on' })).toBe(false)
    expect(mayUseAdminRights({ ...p, mode: 'on', aal: 'aal2' })).toBe(true)
    expect(mayUseAdminRights({ ...p, mode: 'on', owner: true })).toBe(true)
    expect(mayUseAdminRights({ ...p, mode: 'on', owner: true, enrolled: true })).toBe(false)
    expect(mayUseAdminRights({ ...p, mode: 'strict', owner: true })).toBe(false)
    expect(mayUseAdminRights({ ...p, mode: 'strict', owner: true, aal: 'aal2' })).toBe(true)
  })
})
