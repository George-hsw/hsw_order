import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { MAX_LINES, adjustWeeks, checkRule, planOrder } from './context'
import type { Candidate, Rule } from './context'

const rule = (o: Partial<Rule>): Rule => ({ id: 'r', name: 'Beach summer', store_tag: 'beach', theme: 'beach', boost_pct: 50, months: [11, 12, 1, 2], min_sold_weeks: 0, active: true, ...o })
const cand = (o: Partial<Candidate> = {}): Candidate => ({ item_code: 'A1', description: 'Beach tub', vendor_no: 'V1', division: 'Outdoor', series: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4], storeUnits: Array(13).fill(100), inventory: 0, onOrder: 0, transferIn: 0, inOrder: 0, waiting: 0, moq: 1, unitCost: 10, themes: ['beach'], ...o })
const plan = (c: Candidate[], rules: Rule[], tags: string[], month = 12) => planOrder(c, { weeks: 4, storeTags: tags, month }, rules)

describe('the suggest copy', () => {
  it('matches the app source (run node scripts/ai-build-order.mjs if this fails)', () => {
    expect(() => execFileSync('node', ['scripts/ai-build-order.mjs', '--check'], { stdio: 'pipe' })).not.toThrow()
  })
})

describe('local knowledge: store tags, item themes, seasons', () => {
  it('a beach store orders more beach items in summer, and says why', () => {
    const base = plan([cand()], [], ['beach']).lines[0]
    const boosted = plan([cand()], [rule({})], ['beach']).lines[0]
    expect(base.qty).toBe(16) // 4 a week for 4 weeks: the Order screen's own answer
    expect(boosted.qty).toBe(24) // 6 weeks of cover
    expect(boosted.why).toContain('Beach summer: +50% (a beach store, beach item)')
    expect(boosted.adjusted).toBe(true); expect(base.adjusted).toBe(false)
  })
  it('a store without the tag, an item without the theme, or the wrong month is untouched', () => {
    const base = plan([cand()], [], []).lines[0].qty
    expect(plan([cand()], [rule({})], ['city']).lines[0].qty).toBe(base)
    expect(plan([cand({ themes: ['picnic'] })], [rule({})], ['beach']).lines[0].qty).toBe(base)
    expect(plan([cand()], [rule({})], ['beach'], 6).lines[0].qty).toBe(base)
  })
  it('an inactive rule does nothing', () => {
    expect(plan([cand()], [rule({ active: false })], ['beach']).lines[0].qty).toBe(16)
  })
  it('works for the other example: picnic items near picnic spots', () => {
    const picnic = rule({ id: 'p', name: 'Near picnic spots', store_tag: 'picnic spot', theme: 'picnic', boost_pct: 40, months: [] })
    const r = plan([cand({ themes: ['picnic'] })], [picnic], ['Picnic Spot']).lines[0] // tags and themes ignore case
    expect(r.qty).toBeGreaterThan(16); expect(r.rules[0]).toContain('+40%')
  })
  it('a good-mover rule applies only to items that sold in enough weeks', () => {
    const mover = rule({ name: 'Good movers', store_tag: '', theme: '', boost_pct: 25, months: [], min_sold_weeks: 10 })
    const steady = plan([cand()], [mover], []).lines[0], patchy = plan([cand({ series: [0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 12], })], [mover], []).lines[0]
    expect(steady.rules.join()).toContain('sold in 10+ weeks'); expect(patchy?.rules.join() ?? '').not.toContain('Good movers')
  })
  it('rules add up but never past the limit', () => {
    const many = [rule({ id: '1', boost_pct: 80 }), rule({ id: '2', name: 'Again', boost_pct: 80 })]
    const a = adjustWeeks(4, { storeTags: ['beach'], themes: ['beach'], month: 12, soldWeeks: 13 }, many)
    expect(a.pct).toBe(100); expect(a.weeks).toBe(8); expect(a.applied.at(-1)!.because).toContain('Held to +100%')
    const down = adjustWeeks(4, { storeTags: ['beach'], themes: ['beach'], month: 12, soldWeeks: 13 }, [rule({ boost_pct: -90 })])
    expect(down.pct).toBe(-50); expect(down.weeks).toBe(2)
  })
  it('keeps the Order screen\'s own rules: nothing needed stays nothing, and a stocked item is not ordered because of a boost', () => {
    expect(plan([cand({ inventory: 60 })], [rule({})], ['beach']).lines).toHaveLength(0)
  })
  it('does not count what is already in the order or on a purchase order', () => {
    expect(plan([cand({ inOrder: 10, onOrder: 6 })], [], []).lines).toHaveLength(0) // 16 already covers 4 weeks
    expect(plan([cand({ inOrder: 10 })], [], []).lines).toHaveLength(0) // 10 is still over half of 16, so it waits
    expect(plan([cand({ inOrder: 6 })], [], []).lines[0].qty).toBe(10) // 6 is under half: back up to 16
  })
  it('lists the biggest spend first and stops at the cap, saying how many were left out', () => {
    const items = Array.from({ length: MAX_LINES + 5 }, (_, i) => cand({ item_code: `I${String(i).padStart(3, '0')}`, unitCost: i + 1 }))
    const r = plan(items, [], [])
    expect(r.lines).toHaveLength(MAX_LINES); expect(r.skipped).toBe(5); expect(r.lines[0].item_code).toBe(`I${String(MAX_LINES + 4).padStart(3, '0')}`)
  })
  it('is the same every time', () => {
    expect(JSON.stringify(plan([cand()], [rule({})], ['beach']))).toBe(JSON.stringify(plan([cand()], [rule({})], ['beach'])))
  })
})

describe('checking a rule before it is saved', () => {
  it('accepts a sensible rule', () => expect(checkRule(rule({}))).toEqual([]))
  it.each([
    [{ name: ' ' }, 'name'], [{ boost_pct: 0 }, 'does nothing'], [{ boost_pct: 500 }, 'between'], [{ boost_pct: Number.NaN }, 'number'],
    [{ months: [13] }, 'Months'], [{ store_tag: '', theme: '', min_sold_weeks: 0 }, 'every item in every store'],
  ])('refuses %j', (o, word) => expect(checkRule(rule(o as Partial<Rule>)).join(' ')).toContain(word))
})
