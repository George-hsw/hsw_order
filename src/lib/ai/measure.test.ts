import { describe, expect, it } from 'vitest'
import { PRESETS, checkQuad, homography, measureLength, measureOpening, project, spaceQuestion } from './measure'
import type { Matrix, Pt, Quad } from './measure'

// A "camera": maps millimetres on a wall to picture pixels. Built from four known wall points so the test knows the TRUE answer.
function camera(corners: Pt[]): (p: Pt) => Pt {
  const wall: Pt[] = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }]
  const H = homography(wall, corners) as Matrix
  return (p) => project(H, p)
}
const IMG = { w: 1600, h: 1200 }
const square = camera([{ x: 300, y: 200 }, { x: 1300, y: 200 }, { x: 1300, y: 1000 }, { x: 300, y: 1000 }]) // looking straight on
const angled = camera([{ x: 300, y: 250 }, { x: 1250, y: 180 }, { x: 1350, y: 1050 }, { x: 250, y: 950 }]) // from the side, perspective on
const refQuad = (cam: (p: Pt) => Pt, x: number, y: number, w: number, h: number): Quad => [cam({ x, y }), cam({ x: x + w, y }), cam({ x: x + w, y: y + h }), cam({ x, y: y + h })]

describe('homography', () => {
  it('maps the four points it was built from, and is its own proof by round trip', () => {
    const src = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], dst = [{ x: 10, y: 20 }, { x: 210, y: 30 }, { x: 190, y: 160 }, { x: 5, y: 120 }]
    const H = homography(src, dst) as Matrix
    src.forEach((p, i) => { const q = project(H, p); expect(q.x).toBeCloseTo(dst[i].x, 6); expect(q.y).toBeCloseTo(dst[i].y, 6) })
  })
  it('refuses points on a line', () => {
    expect(homography([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }])).toBeNull()
  })
})

describe('measuring with a reference of known size (exact taps)', () => {
  const a4 = { w: 297, h: 210 }
  it('recovers the true length of a wall segment, straight on', () => {
    const ref = refQuad(square, 50, 50, 297, 210)
    const m = measureLength(ref, a4, square({ x: 100, y: 600 }), square({ x: 900, y: 600 }), IMG)
    expect(Math.abs(m.mm - 800)).toBeLessThanOrEqual(1)
  })
  it('recovers it through perspective too (a tilted photo)', () => {
    const ref = refQuad(angled, 50, 50, 297, 210)
    const w = measureLength(ref, a4, angled({ x: 100, y: 600 }), angled({ x: 900, y: 600 }), IMG)
    const h = measureLength(ref, a4, angled({ x: 100, y: 100 }), angled({ x: 100, y: 900 }), IMG)
    expect(Math.abs(w.mm - 800)).toBeLessThanOrEqual(1); expect(Math.abs(h.mm - 800)).toBeLessThanOrEqual(1)
  })
  it('measures an opening: width and height with the larger error quoted', () => {
    const ref = refQuad(angled, 20, 20, 297, 210)
    const s = measureOpening(ref, a4, [angled({ x: 100, y: 500 }), angled({ x: 900, y: 500 })], [angled({ x: 500, y: 100 }), angled({ x: 500, y: 700 })], IMG, { tapPx: 1 })
    expect(Math.abs(s.width_mm - 800)).toBeLessThanOrEqual(1); expect(Math.abs(s.height_mm - 600)).toBeLessThanOrEqual(1)
    expect(s.uncertaintyPct).toBeGreaterThan(0); expect(s.usable).toBe(true)
  })
  it('works with the presets (A4 either way, a bank card)', () => {
    expect(PRESETS.map((p) => [p.w, p.h])).toEqual([[297, 210], [210, 297], [86, 54]])
    const ref = refQuad(square, 50, 50, 86, 54)
    const m = measureLength(ref, { w: 86, h: 54 }, square({ x: 100, y: 600 }), square({ x: 500, y: 600 }), IMG)
    expect(Math.abs(m.mm - 400)).toBeLessThanOrEqual(1)
  })
})

describe('the error estimate', () => {
  const a4 = { w: 297, h: 210 }
  it('is a few percent for a good photo (a big reference near the middle, careful taps), and the true length falls inside it when taps are a pixel or two out', () => {
    const big = { w: 500, h: 350 }
    const ref = refQuad(square, 250, 300, big.w, big.h)
    const noisy = ref.map((p, i) => ({ x: p.x + [1.5, -1, 1, -1.5][i], y: p.y + [-1, 1.5, -1.5, 1][i] })) as Quad
    const a = square({ x: 100, y: 500 }), b = square({ x: 900, y: 500 })
    const m = measureLength(noisy, big, { x: a.x + 1, y: a.y }, { x: b.x, y: b.y - 1.5 }, IMG, { tapPx: 1.5 })
    expect(m.uncertaintyPct).toBeGreaterThan(0.5); expect(m.uncertaintyPct).toBeLessThan(6); expect(m.usable).toBe(true)
    expect(Math.abs(m.mm - 800)).toBeLessThanOrEqual(m.uncertaintyMm)
  })
  it('says a small reference far from what is measured is NOT good enough, instead of giving a confident wrong number', () => {
    const ref = refQuad(square, 50, 50, 297, 210)
    const m = measureLength(ref, a4, square({ x: 100, y: 600 }), square({ x: 900, y: 600 }), IMG) // default finger-sized tap error
    expect(m.uncertaintyPct).toBeGreaterThan(15); expect(m.usable).toBe(false)
    expect(m.warnings.join(' ')).toContain('too much to use')
  })
  it('is bigger for a small reference than a large one, and bigger for a tilted view than a straight one', () => {
    const at = (cam: (p: Pt) => Pt, rw: number, rh: number) => measureLength(refQuad(cam, 50, 50, rw, rh), { w: rw, h: rh }, cam({ x: 100, y: 600 }), cam({ x: 900, y: 600 }), IMG).uncertaintyPct
    expect(at(square, 60, 40)).toBeGreaterThan(at(square, 400, 280))
    expect(at(angled, 297, 210)).toBeGreaterThan(at(square, 297, 210))
  })
  it('is the same every time for the same taps', () => {
    const ref = refQuad(angled, 50, 50, 297, 210)
    const go = () => measureLength(ref, a4, angled({ x: 100, y: 600 }), angled({ x: 900, y: 600 }), IMG).uncertaintyPct
    expect(go()).toBe(go())
  })
  it('warns about a small reference, a steep angle, and a huge opening', () => {
    const small = measureLength(refQuad(square, 50, 50, 40, 28), { w: 40, h: 28 }, square({ x: 100, y: 600 }), square({ x: 300, y: 600 }), IMG)
    expect(small.warnings.join(' ')).toContain('reference is small')
    const steep = camera([{ x: 300, y: 300 }, { x: 1000, y: 100 }, { x: 1100, y: 1100 }, { x: 250, y: 800 }])
    expect(measureLength(refQuad(steep, 100, 100, 700, 500), { w: 700, h: 500 }, steep({ x: 100, y: 800 }), steep({ x: 900, y: 800 }), IMG, { tapPx: 1 }).warnings.join(' ')).toContain('steep angle')
  })
})

describe('one opening, one warning about the error', () => {
  it('shows a single "could be off" message, for the worse of width and height', () => {
    const a4 = { w: 297, h: 210 }
    const ref = refQuad(square, 50, 50, 297, 210)
    const s = measureOpening(ref, a4, [square({ x: 100, y: 600 }), square({ x: 900, y: 600 })], [square({ x: 500, y: 100 }), square({ x: 500, y: 900 })], IMG)
    const msgs = s.warnings.filter((w) => w.startsWith('The measurement could be off'))
    expect(s.usable).toBe(false)
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toContain(`${Math.round(s.uncertaintyPct)}%`)
  })
})

describe('bad input is refused in plain words', () => {
  const a4 = { w: 297, h: 210 }
  it('corners out of order, a flat line of corners, and two identical points', () => {
    const ok = refQuad(square, 50, 50, 297, 210)
    expect(checkQuad(ok)).toBeNull()
    const crossed: Quad = [ok[0], ok[2], ok[1], ok[3]]
    expect(checkQuad(crossed)).toContain('four-sided')
    expect(() => measureLength(crossed, a4, { x: 10, y: 10 }, { x: 20, y: 20 }, IMG)).toThrow('four-sided')
    const flat: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 300, y: 0 }]
    expect(() => measureLength(flat, a4, { x: 10, y: 10 }, { x: 20, y: 20 }, IMG)).toThrow()
    expect(() => measureLength(ok, a4, { x: 500, y: 500 }, { x: 500, y: 500 }, IMG)).toThrow('two different points')
  })
})

describe('the question that goes to Alex', () => {
  it('carries the sizes, the depth, the shelves and the error, rounded up (never down)', () => {
    expect(spaceQuestion({ width_mm: 912, height_mm: 1804, uncertaintyPct: 2.1, usable: true, warnings: [] }, 400, 3)).toBe('Will these fit in a space 912 wide, 400 deep and 1804 high, 3 shelves (measured from a photo, about 3% off): ITEMCODE:1?')
    expect(spaceQuestion({ width_mm: 900, height_mm: 600, uncertaintyPct: 2, usable: true, warnings: [] }, 300, 1)).not.toContain('shelves')
  })
})
