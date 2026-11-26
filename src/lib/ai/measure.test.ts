import { describe, expect, it } from 'vitest'
import { spaceQuestion } from './measure'

describe('the question that goes to George', () => {
  it('carries the width, depth, height, the shelves and the allowance for error, in the words the Will it fit tool reads', () => {
    expect(spaceQuestion({ width_mm: 910, height_mm: 1800, uncertainty_pct: 15 }, 400, 3)).toBe('Will these fit in a space 910 wide, 400 deep and 1800 high, 3 shelves (measured from a photo, about 15% off): ITEMCODE:1?')
    expect(spaceQuestion({ width_mm: 900, height_mm: 600, uncertainty_pct: 10 }, 300, 1)).toBe('Will these fit in a space 900 wide, 300 deep and 600 high (measured from a photo, about 10% off): ITEMCODE:1?')
  })
  it('rounds the allowance up, never down', () => { expect(spaceQuestion({ width_mm: 900, height_mm: 600, uncertainty_pct: 10.2 }, 300, 1)).toContain('about 11% off') })
})
