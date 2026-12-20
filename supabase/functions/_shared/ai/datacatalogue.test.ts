import { describe, expect, it } from 'vitest'
import { USE_CASES } from './catalogue'
import { CAPABILITIES } from './capabilities'
import { DATASETS, datasetOf, limitsFor, maxAgeHours } from './datacatalogue'

describe('the business data catalogue agrees with the tools and the capability registry', () => {
  it('every tool it names has a use case, and every typed tool is in a dataset', () => {
    for (const d of DATASETS) for (const t of d.tools) expect(USE_CASES[t], `${d.id}: ${t}`).toBeTruthy()
    for (const t of Object.keys(CAPABILITIES)) expect(datasetOf(t), t).toBeTruthy()
  })
  it('a tool is read from one dataset only (so its limits are unambiguous)', () => {
    const seen = new Map<string, string>()
    for (const d of DATASETS) for (const t of d.tools) { expect(seen.has(t), `${t} in ${seen.get(t)} and ${d.id}`).toBe(false); seen.set(t, d.id) }
  })
  it('freshness classes are real and give a finite age', () => { for (const d of DATASETS) expect(maxAgeHours(d), d.id).toBeGreaterThan(0) })
  it('says plainly what item sales cannot do', () => { expect(limitsFor('sales_by_items').join(' ')).toMatch(/no profit per item/); expect(limitsFor('not_a_tool')).toEqual([]) })
  it('restricted fields are named where the tools strip them', () => { expect(datasetOf('stock_by_items')?.restricted).toMatch(/cost/) })
})

describe('a limit is said four ways', () => {
  it('says what was asked, what exists (from the catalogue), what is missing, what to do instead and what it would take', async () => {
    const { limitText } = await import('./constraints')
    const t = limitText(['prior_year_item'])
    expect(t).toMatch(/^You asked for item sales against last year\./)
    expect(t).toMatch(/I do not have last year’s sales for individual items/) // missing
    expect(t).toMatch(/I do have item sales by week/) // from the catalogue, not typed again
    expect(t).toMatch(/What I can do instead:/); expect(t).toMatch(/What it would take: .*full year/)
    for (const k of ['prior_year_item', 'item_gp'] as const) expect(limitText([k]).split(/\s+/).length).toBeLessThanOrEqual(80) // short enough to be spoken
    expect(limitText(['item_gp'])).toMatch(/What it would take: item gross profit/)
  })
})
