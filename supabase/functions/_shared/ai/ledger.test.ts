import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { approve, committed, load, remaining, reserve, settle } from '../../../../ai/eval/ledger'

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-')), 'l.json')

describe('the cumulative spending ledger', () => {
  it('authorises nothing by default: a paid run is refused, a free run is not', () => {
    const f = tmp()
    expect(load(f).authorisedUsd).toBe(0)
    expect(() => reserve('paid-1', 0.01, f)).toThrow(/PAID RUN REFUSED/)
    expect(() => reserve('local-1', 0, f)).not.toThrow()
  })
  it('one pool is shared by every run: two runs cannot both spend the same money', () => {
    const f = tmp(); approve(5, 'test', f)
    reserve('model-a-A', 3, f)
    expect(() => reserve('model-b-A', 3, f)).toThrow(/only \$2 .* authorised and unreserved/)
    reserve('model-b-A', 2, f)
    expect(remaining(load(f))).toBe(0)
  })
  it('settling releases what was not spent, and never records more than was reserved', () => {
    const f = tmp(); approve(5, 'test', f)
    reserve('r1', 4, f); settle('r1', 1.25, f)
    expect(remaining(load(f))).toBe(3.75)
    reserve('r2', 3, f); settle('r2', 99, f) // the run stops itself at its cap, so a larger figure is clamped
    expect(committed(load(f))).toBe(4.25)
  })
  it('a run that never settles keeps its reservation (errs towards spending less)', () => {
    const f = tmp(); approve(2, 'test', f)
    reserve('crashed', 2, f)
    expect(remaining(load(f))).toBe(0)
  })
  it('a malformed ledger refuses everything instead of being read as zero spent', () => {
    const f = tmp(); fs.writeFileSync(f, '{"authorisedUsd":-1}')
    expect(() => load(f)).toThrow(/malformed/)
  })
  it('rejects a non-numeric cap', () => { expect(() => reserve('x', Number.NaN, tmp())).toThrow(/number of dollars/) })
})
