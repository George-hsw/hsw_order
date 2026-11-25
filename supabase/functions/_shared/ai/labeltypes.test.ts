import { describe, expect, it } from 'vitest'
import { TEMPLATES } from '../../../../src/lib/labels'
import { A4, BASES, MARGIN, baseIn, draftLabelType, fitGrid, nameIn, scaleFor, sizeIn } from './labeltypes'

describe('the four standard designs', () => {
  it('equal the ones the Labels screen prints, so a custom type is always based on the real design', () => {
    for (const t of TEMPLATES) expect(BASES[t.id as keyof typeof BASES]).toEqual({ name: t.name, w: t.w, h: t.h, cols: t.cols, rows: t.rows })
  })
})

describe('sizeIn', () => {
  it.each([
    ['a shelf label 40 x 20 mm', 40, 20], ['40x20mm', 40, 20], ['4cm by 2cm', 40, 20], ['40 mm × 20 mm', 40, 20], ['4.5 x 2.5 cm', 45, 25],
    ['40mm wide and 20mm high', 40, 20], ['50 mm wide, 30 mm tall', 50, 30], ['4 x 2', 40, 20], ['60 x 30', 60, 30], ['4cm x 20mm', 40, 20],
  ])('%s', (q, w, h) => { const s = sizeIn(q); expect(s).not.toBeNull(); expect(Math.round(s!.w * 10) / 10).toBe(w); expect(Math.round(s!.h * 10) / 10).toBe(h) })
  it.each(['a shelf label', 'make it nice and small', '40 mm', 'hook 12'])('%s: no size', (q) => expect(sizeIn(q)).toBeNull())
})

describe('baseIn and nameIn', () => {
  it('reads the design from the words, the longer names first', () => {
    expect(baseIn('a clearance strip label')).toBe('strip'); expect(baseIn('a clearance label')).toBe('clearance'); expect(baseIn('hook label')).toBe('hook')
    expect(baseIn('a shelf label')).toBe('shelf'); expect(baseIn('shelf strip')).toBe('shelf'); expect(baseIn('a label')).toBeNull()
  })
  it('reads a name only when one is given', () => {
    expect(nameIn('make a shelf label 40 x 20 mm called Small tag')).toBe('Small tag')
    expect(nameIn('a shelf label named "Bin label" with a teal band')).toBe('Bin label')
    expect(nameIn('a shelf label 40 x 20 mm')).toBeNull()
  })
})

describe('fitGrid', () => {
  it('stays inside the margin on every side', () => {
    for (const [w, h] of [[40, 20], [58, 25], [30, 15], [95, 60], [194, 281]]) {
      const g = fitGrid(w, h)
      expect(g.cols * w).toBeLessThanOrEqual(A4.w - 2 * MARGIN); expect(g.rows * h).toBeLessThanOrEqual(A4.h - 2 * MARGIN)
      expect((g.cols + 1) * w).toBeGreaterThan(A4.w - 2 * MARGIN) // and it is as many as fit
    }
    expect(fitGrid(40, 20)).toEqual({ cols: 4, rows: 14 })
  })
})

describe('draftLabelType', () => {
  it('a clear request becomes a draft, with the grid worked out by code', () => {
    const r = draftLabelType('make me a shelf label 40 x 20 mm called Small tag', [])
    expect(r).toEqual({ ok: true, draft: { name: 'Small tag', base: 'shelf', design: 'Shelf strip', w: 40, h: 20, cols: 4, rows: 14, per_sheet: 56, notes: ['Small sizes print the barcode number very small, or you can leave it off.'] } })
  })
  it('with no name it gives one from the design and size', () => {
    const r = draftLabelType('a hook label 45 x 30 mm', [])
    expect(r.ok && r.draft.name).toBe('Hook 45×30')
  })
  it('asks, never guesses, when the size or the design is missing', () => {
    expect(draftLabelType('a shelf label', [])).toMatchObject({ ok: false }); expect((draftLabelType('a shelf label', []) as { ask: string }).ask).toMatch(/What size/)
    expect((draftLabelType('a label 40 x 20 mm', []) as { ask: string }).ask).toMatch(/Which design/)
    expect((draftLabelType('make a new label', []) as { ask: string }).ask).toMatch(/Which design.*What size/)
  })
  it('refuses a size that would make an unreadable or a different label, and says the limits', () => {
    const small = draftLabelType('a shelf label 25 x 12 mm', []) as { ask: string }
    expect(small.ask).toMatch(/too small/); expect(small.ask).toMatch(/34\.8 x 15 mm/)
    const big = draftLabelType('a hook label 150 x 90 mm', []) as { ask: string }
    expect(big.ask).toMatch(/too big/)
    expect((draftLabelType('a shelf label 300 x 20 mm', []) as { ask: string }).ask).toMatch(/between 20 and 200 mm wide/)
    expect((draftLabelType('a shelf label 5 x 5 mm', []) as { ask: string }).ask).toMatch(/between/)
  })
  it('refuses a name already used in the store, whatever the case', () => {
    expect((draftLabelType('a shelf label 40 x 20 mm called Small tag', ['small TAG']) as { ask: string }).ask).toMatch(/already have a label type called "Small tag"/)
  })
  it('warns about a very different shape, and still drafts it', () => {
    const r = draftLabelType('a shelf label 120 x 30 mm called Long strip', [])
    expect(r.ok && r.draft.notes.some((n) => /quite different from the standard Shelf strip/.test(n) && /above and below/.test(n))).toBe(true)
  })
  it('every draft really fits A4 inside the margins and keeps its design scale in range', () => {
    for (const base of ['shelf', 'hook', 'clearance', 'strip'] as const) for (const f of [0.6, 0.8, 1, 1.5, 2.5]) {
      const w = Math.round(BASES[base].w * f * 10) / 10, h = Math.round(BASES[base].h * f * 10) / 10
      const r = draftLabelType(`a ${base === 'strip' ? 'clearance strip' : base} label ${w} x ${h} mm`, [])
      if (!r.ok) { expect(w > 200 || h > 280 || w < 20 || h < 12 || r.ask.length > 0).toBe(true); continue }
      expect(r.draft.cols * r.draft.w).toBeLessThanOrEqual(A4.w - 2 * MARGIN); expect(r.draft.rows * r.draft.h).toBeLessThanOrEqual(A4.h - 2 * MARGIN)
      expect(scaleFor(base, r.draft.w, r.draft.h)).toBeGreaterThanOrEqual(0.6 - 1e-9)
    }
  })
})
