import { describe, expect, it } from 'vitest'
import { isPasscode, isStaffCode, isWeakPasscode } from './staff'

describe('staff ID and passcode rules (the same as the database)', () => {
  it('a staff ID is exactly 4 digits', () => {
    expect(isStaffCode('1001')).toBe(true)
    expect(isStaffCode('0007')).toBe(true)
    for (const bad of ['', '101', '10011', 'abcd', '10 1', '١٢٣٤']) expect(isStaffCode(bad)).toBe(false)
  })
  it('a passcode is exactly 6 digits', () => {
    expect(isPasscode('482915')).toBe(true)
    for (const bad of ['', '48291', '4829150', '48291a', ' 482915']) expect(isPasscode(bad)).toBe(false)
  })
  it('refuses one repeated digit and straight runs either way', () => {
    for (const weak of ['000000', '111111', '999999', '012345', '123456', '456789', '987654', '654321', '543210']) expect(isWeakPasscode(weak)).toBe(true)
    for (const ok of ['482915', '271828', '112233', '121212', '135790', '890123']) expect(isWeakPasscode(ok)).toBe(false)
  })
})
