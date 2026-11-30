import { describe, expect, it } from 'vitest'
import { noOrderReason } from './vendorRules'

describe('which items can be ordered', () => {
  it('allows ACTIVE, NEW and TOS from any vendor, whatever the case or spacing', () => {
    for (const s of ['ACTIVE', 'NEW', 'TOS', ' tos ', 'new']) expect(noOrderReason('ANAS001', s)).toBeNull()
    expect(noOrderReason(null, 'TOS')).toBeNull()
  })
  it('refuses every other status, and none at all', () => {
    for (const s of ['XNRX', 'EX-APL', 'DRAFT', 'NON-APL', 'DELETED', '', null, undefined]) {
      expect(noOrderReason('ANAS001', s)).toBe('Items can be ordered only with status ACTIVE, NEW or TOS.')
    }
  })
  it('allows only ACTIVE and NEW from My Home Storage', () => {
    expect(noOrderReason('MYHO001', 'ACTIVE')).toBeNull()
    expect(noOrderReason('myho001', ' new ')).toBeNull()
    expect(noOrderReason('MYHO001', 'TOS')).toBe('My Home Storage items can be ordered only with status ACTIVE or NEW.')
    expect(noOrderReason('MYHO001', 'XNRX')).not.toBeNull()
    expect(noOrderReason('MYHO001', null)).not.toBeNull()
  })
})
