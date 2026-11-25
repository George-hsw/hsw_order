import { describe, expect, it } from 'vitest'
import { cleanCode } from './MfaStep'

describe('MfaStep', () => {
  it('keeps six digits and drops everything else (people paste codes with a space)', () => {
    expect(cleanCode('123 456')).toBe('123456'); expect(cleanCode('12ab34')).toBe('1234'); expect(cleanCode('1234567890')).toBe('123456'); expect(cleanCode('')).toBe('')
  })
})
