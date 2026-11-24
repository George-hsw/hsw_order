import { describe, expect, it } from 'vitest'
import { checkOutput } from './guards'
import { forModel } from './minimise'
import { fitSpace, maxCount, spaceTools } from './space'
import type { Db } from './tools'
import type { Session } from './types'

const S: Session = { userId: 'u', email: 'a@b.c', roles: ['store'], storeIds: ['A'], storeId: 'A', admin: false }
const box = (code: string, qty: number, w: number, d: number, h: number, stackable = false) => ({ code, qty, w, d, h, stackable })

describe('shelves and cupboards (levels)', () => {
  const unit = { w: 900, d: 400, h: 1800 } // 900 wide, 400 deep, 1800 high
  it('each level is its own box, as tall as one gap, so a tall item does not fit however much room there is above it', () => {
    const tall = box('TALL', 1, 300, 300, 700) // 700 high
    expect(fitSpace(unit, [tall], 1).rows[0].status).toBe('fits') // one big space 1800 high
    expect(fitSpace(unit, [tall], 3).rows[0].status).toBe('too big') // three gaps of 600
    expect(fitSpace(unit, [tall], 2).rows[0].status).toBe('fits') // two gaps of 900
  })
  it('capacity multiplies by the number of levels, and the floor to fill is every level added together', () => {
    const it = box('BOX', 6, 300, 400, 200) // 3 across a 900 x 400 level
    expect(maxCount({ w: 900, d: 400, h: 600 }, { ...it, stackable: false })).toBe(3)
    const r = fitSpace(unit, [it], 3)
    expect(r.rows[0].max_alone).toBe(9) // 3 per level x 3 levels
    expect(r.rows[0].floor_pct).toBe(66.7) // 6 boxes over 3 levels of floor
    expect(r.rows[0].status).toBe('fits')
  })
  it('stacking happens inside a gap, not across shelves', () => {
    const stack = box('STK', 1, 300, 400, 250, true)
    expect(maxCount({ w: 900, d: 400, h: 600 }, stack)).toBe(6) // 3 across, 2 high in a 600 gap
    expect(fitSpace(unit, [stack], 3).rows[0].max_alone).toBe(18)
  })
  it('levels below 1 or fractional are treated as one level', () => {
    expect(fitSpace(unit, [box('A', 1, 300, 300, 300)], 0).rows[0].max_alone).toBe(fitSpace(unit, [box('A', 1, 300, 300, 300)], 1).rows[0].max_alone)
    expect(fitSpace(unit, [box('A', 1, 300, 300, 300)], 2.9).rows[0].max_alone).toBe(fitSpace(unit, [box('A', 1, 300, 300, 300)], 2).rows[0].max_alone)
  })
})

describe('check_space with levels and a measurement error', () => {
  const sizes = [{ item_code: 'X1', width_mm: 400, depth_mm: 300, height_mm: 300, stackable: false }]
  const db = { from: () => ({ select: () => ({ in: () => Promise.resolve({ data: sizes, error: null }) }) }), rpc: () => Promise.resolve({ data: null, error: null }) } as unknown as Db
  const tool = spaceTools(db, () => '2026-01-01T00:00:00Z').check_space
  const run = (a: Record<string, unknown>) => tool.run({ store_id: 'A', limit: 8, width_mm: 1200, depth_mm: 400, height_mm: 900, items: 'X1:5', ...a }, S)

  it('echoes the levels the person gave, so they can see what was used', async () => {
    const r = await run({ levels: 3 })
    expect(r.rows[0]).toMatchObject({ levels: 3, width_mm: 1200, depth_mm: 400, height_mm: 900 })
    expect(tool.template!(forModel(r, tool.def))).toContain('3 levels')
  })
  it('a measurement error shrinks the space used for the verdict, so an error can only make the answer more cautious', async () => {
    // 1200 x 400 x 400: three 400 x 300 items fit across. With 10% off the space is 1080 wide, which fits only 2.
    const exact = await run({ items: 'X1:3', levels: 1, height_mm: 400 })
    const noisy = await run({ items: 'X1:3', levels: 1, height_mm: 400, uncertainty_pct: 10 })
    expect((exact.rows[0] as { status: string }).status).toBe('fits')
    expect((noisy.rows[0] as { status: string }).status).toBe('too many')
    expect(noisy.summary).toMatchObject({ uncertainty_pct: 10 })
    expect(noisy.rows[0]).toMatchObject({ width_mm: 1200 }) // what is echoed is what the person measured, not the shrunk figure
  })
  it('says the size came from a photo and the allowance made, and every figure in the answer is in the data', async () => {
    const r = await run({ uncertainty_pct: 5, levels: 2 })
    const shown = forModel(r, tool.def)
    const text = tool.template!(shown)
    expect(text).toContain('Measured from a photo, so I allowed 5% for error')
    expect(checkOutput(text, { results: [shown], question: 'will it fit', otherStores: [], session: S, relevance: false }).ok).toBe(true)
  })
  it('an absurd error figure is capped, and bad levels fall back to one', async () => {
    const r = await run({ uncertainty_pct: 999, levels: -4 })
    expect(r.summary).toMatchObject({ uncertainty_pct: 50, levels: 1 })
  })
})
