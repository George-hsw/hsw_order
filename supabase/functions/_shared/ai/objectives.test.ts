import { describe, expect, it } from 'vitest'
import { objectivesLead, outcomeOf, prerequisiteMet, splitObjectives, statusLines } from './objectives'

describe('splitObjectives', () => {
  it('splits an order and a reminder into two objectives and says what "it" is', () => {
    const o = splitObjectives('put 12 of ELF002 on order and remind me friday to chase it')!
    expect(o.parts.map((p) => p.kind)).toEqual(['order', 'reminder'])
    expect(o.parts[0].text).toBe('put 12 of ELF002 on order')
    expect(o.parts[1].text).toBe('remind me friday to chase the ELF002 order')
    expect(o.item).toBe('ELF002')
    expect(o.parts[1].dependsOn).toBe(0) // the reminder is about that order
  })
  it('works for other items, wording and the other order', () => {
    expect(splitObjectives('Order 6 of PLT7007, then set a reminder for Monday to check it arrived')!.parts.map((p) => p.kind)).toEqual(['order', 'reminder'])
    const r = splitObjectives('remind me tomorrow to check it and add 4 x ABC123 to the order')!
    expect(r.parts.map((p) => p.kind)).toEqual(['reminder', 'order'])
    expect(r.parts[0].text).toContain('ABC123')
  })
  it('the three-step request: check, recommend within a budget, remind to review the draft, with their dependencies', () => {
    const o = splitObjectives('Check which products are running low, exclude anything already ordered, recommend purchases within $2,000 and remind me tomorrow to review the draft')!
    expect(o.parts.map((p) => p.kind)).toEqual(['read', 'draft', 'reminder'])
    expect(o.parts[0].text).toMatch(/what should I reorder.*exclude anything already ordered/i) // the check carries its own exclusion
    expect(o.parts[1].text).toBe('prepare a draft within a budget of $2,000')
    expect(o.parts[1].dependsOn).toBe(0)
    expect(o.parts[2].dependsOn).toBe(1) // the reminder needs the draft
  })
  it('different items, budget and day give a different plan with the same shape', () => {
    const o = splitObjectives('find the items running short, leave out what is on order, suggest what to buy under $750 and remind me on friday to look at the draft')!
    expect(o.parts.map((p) => p.kind)).toEqual(['read', 'draft', 'reminder'])
    expect(o.parts[1].text).toContain('$750')
    expect(o.parts[2].text).toContain('friday')
  })
  it('leaves single requests and unrelated compounds alone', () => {
    for (const q of ['remind me friday to chase the supplier', 'put 12 of ELF002 on order', 'remind me to call Pat and check sales', 'what did we order and remind me what is low', 'what were sales last week and which invoices are overdue', '']) expect(splitObjectives(q), q).toBeNull()
  })
  it('the lead sentence has no figures other than the count', () => {
    const o = splitObjectives('put 12 of ELF002 on order and remind me friday to chase it')!
    expect(objectivesLead(o).replace(/ELF002/g, '').replace(/\d\)/g, '')).not.toMatch(/\d|\$/)
  })
})

describe('outcomes, prerequisites and the closing status', () => {
  const tool = (result: object) => ({ type: 'tool_end', result })
  it('reads what a part produced from its events', () => {
    expect(outcomeOf([{ type: 'token' }, tool({ draft: { id: 'x' } })])).toEqual({ outcome: 'done', prepared: true })
    expect(outcomeOf([tool({ row_count: 3 })])).toEqual({ outcome: 'done', prepared: false })
    expect(outcomeOf([{ type: 'token' }])).toEqual({ outcome: 'asked', prepared: false })
    expect(outcomeOf([{ type: 'guardrail_block' }])).toEqual({ outcome: 'failed', prepared: false })
    expect(outcomeOf([tool({ draft: {} }), { type: 'guardrail_block' }]).outcome).toBe('failed')
  })
  it('a draft is only a prerequisite when it was actually prepared; a lookup only when it ran', () => {
    expect(prerequisiteMet('draft', { outcome: 'done', prepared: false })).toBe(false) // a list is not a draft
    expect(prerequisiteMet('draft', { outcome: 'done', prepared: true })).toBe(true)
    expect(prerequisiteMet('draft', { outcome: 'failed', prepared: false })).toBe(false)
    expect(prerequisiteMet('read', { outcome: 'done', prepared: false })).toBe(true)
    expect(prerequisiteMet('read', { outcome: 'asked', prepared: false })).toBe(false)
  })
  it('the status never lets a reminder stand in for an order that was not prepared', () => {
    const o = splitObjectives('put 12 of ELF002 on order and remind me friday to chase it')!
    const text = statusLines(o, [{ outcome: 'failed' }, { outcome: 'skipped' }])
    expect(text).toContain('the order for ELF002: not done')
    expect(text).toContain('the reminder: not prepared, because the order for ELF002 was not')
    expect(text).not.toMatch(/prepared for you to confirm/)
    const listOnly = statusLines(splitObjectives('Check which products are running low, exclude anything already ordered, recommend purchases within $2,000 and remind me tomorrow to review the draft')!, [{ outcome: 'done', prepared: false }, { outcome: 'done', prepared: false }, { outcome: 'skipped' }])
    expect(listOnly).toContain('the check: done'); expect(listOnly).toContain('the draft: not prepared'); expect(listOnly).toContain('the reminder: not prepared, because the draft was not')
    const ok = statusLines(o, [{ outcome: 'done', prepared: true }, { outcome: 'done', prepared: true }])
    expect(ok.match(/prepared for you to confirm, not saved or sent yet/g)).toHaveLength(2)
  })
})

describe('requests that only ask', () => {
  it('splits three lookups into independent objectives, each with its own words', () => {
    const o = splitObjectives('show sales by category last week, find which products are running low, and what suppliers have promo pricing')!
    expect(o).not.toBeNull()
    expect(o.parts.map((p) => p.kind)).toEqual(['read', 'read', 'read'])
    expect(o.parts.map((p) => p.dependsOn)).toEqual([undefined, undefined, undefined]) // nothing is inherited between them
    expect(objectivesLead(o)).toMatch(/three questions/)
    expect(objectivesLead(o)).not.toMatch(/saved/)
  })
  it('a clause that points back depends on the one before it, and only that one', () => {
    const o = splitObjectives("compare this month's sales with last month's sales, then show the items whose sales fell most, and list those by supplier")!
    expect(o.parts.length).toBe(3)
    expect(o.parts[2].dependsOn).toBe(1)
    expect(o.parts[1].dependsOn).toBeUndefined()
  })
  it('a single question with an "and" inside it is not split, and nor is the ordinary two-area question', () => {
    expect(splitObjectives('what were sales of ELF and ABC items last week')).toBeNull()
    expect(splitObjectives('what were our sales last week and which items are low on stock')).toBeNull() // already the usual two-part question
  })
  it('names each part by its own words in the closing status, and never calls a part done that did not run', () => {
    const o = splitObjectives('show sales by category last week, find which products are running low, and what suppliers have promo pricing')!
    const s = statusLines(o, [{ outcome: 'done' }, { outcome: 'failed' }, { outcome: 'asked' }])
    expect(s.split('\n')).toHaveLength(3)
    expect(s).toContain('“show sales by category last week”: ')
    expect(s.split('\n')[1]).not.toMatch(/: done/)
  })
})
