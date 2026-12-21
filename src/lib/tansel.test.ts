import { describe, expect, it } from 'vitest'
import data from '../data/tansel.json'
import { BLANK, EXAMPLE, fit, type CabinetInput } from './tansel'

const line = (r: ReturnType<typeof fit>) => r.codes.map((c) => `${c.code}x${c.qty}`)
const cab = (over: Partial<CabinetInput>): CabinetInput => ({ ...BLANK, ...over })

// Expected answers below were taken from the workbook itself: the Example tab, and its formulas recalculated for each case.
describe('Tansel finder', () => {
  it('the workbook example: a pantry 568 wide, hinge 22 on the right', () => {
    const r = fit(EXAMPLE)
    expect(r.fits).toBe(true)
    expect(r.pick).toBe('500mm wide basket, 485mm deep  -  5 baskets high: 4 x 100mm high + 1 x 150mm high')
    expect(r.slides).toContain('Side mount slides with ADJUSTABLE spacer (TAN070)')
    expect(r.packersLeft).toBe('None')
    expect(r.packersRight).toBe('None (spacer clears the hinge)')
    expect(r.weight).toBe('40 kg per drawer')
    expect(line(r)).toEqual(['TAN009x4', 'TAN029x1', 'TAN088x5', 'TAN070x5'])
    expect(r.codes[0].description).toBe('S/S basket 500W x 100H x 485D')
  })

  it('asks for the missing measurements one at a time', () => {
    expect(fit(BLANK).headline).toBe('Enter the internal cabinet width (step 2)')
    expect(fit(cab({ width: 568 })).headline).toBe('Enter the internal cabinet depth (step 2)')
    expect(fit(cab({ width: 568, depth: 560 })).headline).toBe('Enter the cabinet height (step 2)')
  })

  it('warns when centimetres were typed', () => {
    expect(fit(cab({ width: 56.8 as number, depth: 560, heightFree: 1400 })).headline).toContain('type millimetres')
    expect(fit(cab({ width: 568, depth: 56, heightFree: 1400 })).headline).toContain('type millimetres')
  })

  it('says a cabinet is too shallow, and not enough height', () => {
    const shallow = fit(cab({ width: 568, depth: 390, heightFree: 1400 }))
    expect(shallow.fits).toBe(false)
    expect(shallow.headline).toBe('✗ Cabinet too shallow - need at least 400mm deep. Call Tansel 02 9440 9800')
    expect(fit(cab({ width: 568, depth: 560, heightFree: 200 })).headline).toBe('✗ Not enough height - needs 250mm, cabinet has 200mm')
  })

  it('splits a wide space into baskets side by side with bottom mount', () => {
    const r = fit(cab({ width: 991, depth: 520, heightFree: 1400, hinges: 'none', across: 2, count: 5, tall: 3 }))
    expect(r.fits).toBe(true)
    expect(r.slides).toContain('Bottom mount slides (TAN072)')
    expect(r.slides).toContain('(2 pairs per level)')
    expect(r.pick).toMatch(/^2 x 450mm baskets side by side, 485mm deep/)
  })

  it('treats 400, 600 and 700 deep baskets as made to order', () => {
    const r = fit(cab({ width: 520, depth: 420, heightFree: 1400, hinges: 'none', depthChoice: 400 }))
    expect(r.fits).toBe(true)
    expect(r.pick).toContain('(made to order)')
    expect(r.notes).toContain('Made to order by Tansel')
  })

  it('never lists a code that is missing from the table, and never a zero quantity', () => {
    for (const c of [EXAMPLE, cab({ ...EXAMPLE, product: 'laundry', width: 560, heightFree: 900 }), cab({ ...EXAMPLE, product: 'undersink', width: 400, heightFree: 600 })]) {
      for (const l of fit(c).codes) { expect(l.qty).toBeGreaterThan(0); expect(l.description).not.toBe('') }
    }
  })

  it('fits a laundry hamper, and tells the user to check the pipes for an under-sink rack', () => {
    const l = fit(cab({ product: 'laundry', width: 560, depth: 560, heightFree: 900, hinges: 'none' }))
    expect(l.fits).toBe(true)
    expect(l.pick).toContain('laundry hamper')
    const u = fit(cab({ product: 'undersink', width: 400, depth: 560, heightFree: 600, hinges: 'none' }))
    expect(u.notes).toContain('Check the sink plumbing')
  })

  it('the multi-frame needs its minimum height and depth', () => {
    expect(fit(cab({ product: 'frame', width: 400, depth: 500, heightFree: 500 })).headline).toContain('Not enough height - frame needs 580mm')
    const ok = fit(cab({ product: 'frame', width: 400, depth: 500, heightFree: 700, hinges: 'none', mf100: 2 }))
    expect(ok.fits).toBe(true)
    expect(line(ok)[0]).toBe('TAN055x1')
  })

  // The non-APL range: TAN4xx, TAN6xx and TAN7xx, 300-550 wide, 11/16/18mm battens only.
  describe('non-APL range', () => {
    const base = { heightFree: 1000, hinges: 'left' as const, hingeWidth: 22 }
    it('picks the deepest range that fits', () => {
      expect(line(fit(cab({ ...base, width: 568, depth: 650 })))).toEqual(['TAN609x4', 'TAN688x4', 'TAN670x4'])
      expect(line(fit(cab({ ...base, width: 568, depth: 720 })))).toEqual(['TAN709x4', 'TAN788x4', 'TAN770x4'])
      expect(line(fit(cab({ ...base, width: 568, depth: 450 })))).toEqual(['TAN409x4', 'TAN488x4', 'TAN470x4'])
    })
    it('keeps 485 exactly as it was when chosen', () => {
      expect(line(fit(cab({ ...base, width: 568, depth: 650, depthChoice: 485 })))).toEqual(['TAN009x4', 'TAN088x4', 'TAN070x4'])
    })
    it('side mount uses an 18mm batten and never a 21 or 25mm one', () => {
      const r = fit(cab({ ...base, width: 590, depth: 650, mount: 'side' }))
      expect(r.codes.map((x) => x.code)).toEqual(expect.arrayContaining(['TAN609', 'TAN670', 'TAN675']))
      expect(r.codes.some((x) => /BAT\.2[15]/.test(x.code))).toBe(false)
    })
    it('falls back to 485 with a note when the best width is outside 300-550', () => {
      const wide = fit(cab({ ...base, hinges: 'none', width: 868, depth: 650 }))
      expect(wide.codes[0].code).toBe('TAN015')
      expect(wide.notes).toContain('300-550mm wide')
      const narrow = fit(cab({ ...base, hinges: 'none', width: 300, depth: 650 }))
      expect(narrow.codes[0].code).toBe('TAN004')
      expect(narrow.notes).toContain('start at 300mm wide')
    })
    it('two side by side use the deep range, each basket 300-550', () => {
      expect(line(fit(cab({ ...base, hinges: 'none', width: 868, depth: 650, across: 2 })))).toEqual(['TAN607x8', 'TAN686x8', 'TAN672x8'])
    })
    it('only ever lists codes from the 72 made-to-order items', () => {
      const allowed = new Set((data.codes as string[][]).map((r) => r[1]).filter((c) => /^TAN[467]\d\d$/.test(c)))
      expect(allowed.size).toBe(72)
      for (const depth of [450, 650, 720]) for (const width of [400, 568, 700, 868, 1200]) for (const across of [1, 2] as const) {
        for (const l of fit(cab({ ...base, hinges: 'none', width, depth, across })).codes) if (/^TAN[467]/.test(l.code)) expect(allowed.has(l.code)).toBe(true)
      }
    })
  })
})
