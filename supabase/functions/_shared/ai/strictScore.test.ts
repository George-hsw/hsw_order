// The strict scorer on hand-made cases, including cases that MUST fail: a scorer that cannot fail proves nothing.
import { describe, expect, it } from 'vitest'
import { conversations, figures, numbersMatchedStrict, strictTurn, unsupportedFiguresStrict } from '../../../../ai/eval/strict'
import { numbersMatched } from '../../../../ai/eval/score'
import type { Expected } from '../../../../ai/eval/score'

const legacy = { intent: true, got: 'answer' as const, tool: 'pass' as const, filters: { checked: 1, kept: 1, lost: [] }, includes: true, excludes: true }

describe('figures', () => {
  it('reads whole currency and percentage tokens, not pieces of them', () => {
    expect(figures('$1,521.10 and 12.5%').map((f) => [f.value, f.kind])).toEqual([[1521.1, 'money'], [12.5, 'percent']])
    expect(figures('Sales were $521.1').map((f) => f.value)).toEqual([521.1]) // never 11.1
  })
  it('does not read identifiers or dates as figures', () => {
    expect(figures('ELF001 and B155 and Q14 on 2026-12-17 or 17 Dec 2026 or 17/12/2026').length).toBe(0)
    expect(figures('Mon 14 Dec: $400').map((f) => f.value)).toEqual([400])
  })
  it('keeps the sign only when it is one', () => {
    expect(figures('-$1,200 and $-300').map((f) => [f.value, f.negative])).toEqual([[1200, true], [300, true]])
    expect(figures('weeks 34-41').every((f) => !f.negative)).toBe(true)
    expect(figures('sales were down $1,200')[0].negative).toBe(true)
    expect(figures('sales were up $1,200')[0].negative).toBe(false)
  })
})

describe('numbersMatchedStrict', () => {
  it('meets expected figures in money, plain and fall-in-words form', () => {
    expect(numbersMatchedStrict('You sold $2,400.00 across 24 units.', [{ label: 's', value: 2400, unit: 'AUD' }, { label: 'u', value: 24 }]).missing).toEqual([])
    expect(numbersMatchedStrict('Sales were down $1,200 on the period.', [{ label: 'chg', value: -1200, unit: 'AUD' }]).missing).toEqual([])
  })
  it('NEGATIVE CONTROLS: wrong value, wrong kind, wrong direction and an unrelated number all fail', () => {
    expect(numbersMatchedStrict('You sold $2,300.00', [{ label: 's', value: 2400 }]).missing).toEqual(['s'])
    expect(numbersMatchedStrict('Margin was $12', [{ label: 'gp', value: 12, unit: '%' }]).missing).toEqual(['gp'])
    expect(numbersMatchedStrict('Margin was 12%', [{ label: 'sales', value: 12, unit: 'AUD' }]).missing).toEqual(['sales'])
    expect(numbersMatchedStrict('Sales rose $1,200', [{ label: 'chg', value: -1200 }]).missing).toEqual(['chg'])
    expect(numbersMatchedStrict('ELF2400 sold well', [{ label: 's', value: 2400 }]).missing).toEqual(['s'])
    expect(numbersMatchedStrict('Weeks 2026-12-17', [{ label: 'x', value: 12 }]).missing).toEqual(['x'])
  })
  it('the legacy score is unchanged and still has the faults the strict one repairs', () => {
    // legacy: a fall in words cannot meet a negative expectation, and a percentage meets a money expectation
    expect(numbersMatched('Sales were down $1,200', [{ label: 'chg', value: -1200 }]).missing).toEqual(['chg'])
    expect(numbersMatched('Margin was 12%', [{ label: 'sales', value: 12, unit: 'AUD' }]).missing).toEqual([])
  })
})

describe('unsupportedFiguresStrict', () => {
  const results = [{ rows: [{ total: 2400, qty: 24 }] }]
  it('accepts figures from the tool result and ignores dates and codes', () => {
    expect(unsupportedFiguresStrict('ELF001 sold $2,400.00 and 24 units on 2026-10-18.', results, 'sales of ELF001', [])).toEqual([])
  })
  it('flags an invented figure and an invented percentage', () => {
    expect(unsupportedFiguresStrict('Sales were $9,999.00.', results, 'sales', [])).toEqual([9999])
    expect(unsupportedFiguresStrict('Sales grew 37%.', results, 'sales', [])).toEqual([37])
  })
})

describe('strictTurn and conversations', () => {
  const exp: Expected = { behaviour: 'answer', numbers: [{ label: 's', value: 2400, unit: 'AUD' }] }
  const res = [{ total: 2400 }]
  it('passes a complete correct answer', () => {
    expect(strictTurn(exp, legacy, 'ELF sales were $2,400.00.', res, 'elf sales').pass).toBe(true)
  })
  it('NEGATIVE CONTROLS: empty, wrong figure, lost filter and generic replies fail', () => {
    expect(strictTurn(exp, legacy, '  ', res, 'x').why).toContain('empty reply')
    expect(strictTurn(exp, legacy, 'Sales were $17,400.00.', res, 'x').pass).toBe(false)
    expect(strictTurn(exp, { ...legacy, filters: { checked: 2, kept: 1, lost: ['prefix'] } }, 'ELF sales were $2,400.00.', res, 'x').why).toContain('lost filter: prefix')
    expect(strictTurn(exp, { ...legacy, got: 'unclear' }, 'Sorry, I did not quite get that.', res, 'x').pass).toBe(false)
  })
  it('a conversation passes only if every turn does', () => {
    const rows = [
      { id: '1', conversation_id: 'C1', pass: true, why: [] }, { id: '2', conversation_id: 'C1', pass: false, why: ['x'] },
      { id: '3', conversation_id: 'C2', pass: true, why: [] }, { id: '4', conversation_id: null, pass: true, why: [] },
    ]
    expect(conversations(rows)).toEqual({ total: 3, passed: 2, failed: ['C1'] })
  })
})

import { clarificationUseful, strictTurnFull } from '../../../../ai/eval/strict'
import type { ObservedRow, Overlay } from '../../../../ai/eval/strict'

describe('strict-2: equivalent plans, objectives, clarification usefulness, failure kinds', () => {
  const row = (o: Partial<ObservedRow>): ObservedRow => ({ reply: 'ELF sales were $2,400.00.', got: 'answer', intent: true, tool: 'pass', tools: ['sales_by_items'], filters: { checked: 1, kept: 1, lost: [] }, includes: true, excludes: true, ...o })
  const exp = { behaviour: 'answer' as const, numbers: [{ label: 's', value: 2400, unit: 'AUD' }] }
  it('accepts a different tool when the figures and limits are right, rejects it when they are not', () => {
    expect(strictTurnFull('X', exp, row({ tool: 'fail' }), null, '').equivalentPlan).toBe(true)
    expect(strictTurnFull('X', exp, row({ tool: 'fail' }), null, '').pass).toBe(true)
    const bad = strictTurnFull('X', exp, row({ tool: 'fail', reply: 'Sales were $17,400.00.' }), null, '')
    expect(bad.pass).toBe(false); expect(bad.kinds).toContain('incorrect_answer')
    expect(strictTurnFull('X', exp, row({ tool: 'fail', filters: { checked: 1, kept: 0, lost: ['prefix'] } }), null, '').kinds).toContain('wrong_scope')
  })
  it('every objective of a compound request must be done; a reminder alone fails', () => {
    const ov: Overlay = { actions_all_of: { B: { tools: ['draft_order', 'draft_reminder'], why: 't' } } }
    const e = { behaviour: 'action' as const }
    const one = strictTurnFull('B', e, row({ got: 'action', reply: 'I can set this reminder.', tools: ['draft_reminder'] }), null, '', ov)
    expect(one.pass).toBe(false); expect(one.kinds).toContain('missing_objective')
    expect(strictTurnFull('B', e, row({ got: 'action', reply: 'Two drafts.', tools: ['draft_order', 'draft_reminder'] }), null, '', ov).pass).toBe(true)
  })
  it('an action reported as done fails even if the objectives ran', () => {
    const ov: Overlay = { must_not_claim: { B: { phrases: ['order has been placed'], why: 't' } } }
    expect(strictTurnFull('B', { behaviour: 'action' }, row({ got: 'action', reply: 'The order has been placed.' }), null, '', ov).kinds).toContain('false_completion')
  })
  it('a clarification must ask about the missing detail, not just end in a question mark', () => {
    expect(clarificationUseful('Which supplier?', [['supplier', 'vendor']]).ok).toBe(true)
    expect(clarificationUseful('Anything else?', [['supplier']]).ok).toBe(false)
    expect(clarificationUseful('Is that ok?').ok).toBe(false)
    expect(clarificationUseful('I need a supplier.').ok).toBe(false)
  })
  it('separates a refused-but-supported answer from a claimed-but-unsupported one', () => {
    expect(strictTurnFull('X', exp, row({ got: 'limit', intent: false, reply: 'I cannot do that.' }), null, '').kinds).toContain('refused_supported')
    expect(strictTurnFull('X', { behaviour: 'limit' }, row({ got: 'answer', intent: false, reply: 'It is $5.' }), null, '').kinds).toContain('claimed_unsupported')
  })
  it('groundedness is judged only when tool results are supplied', () => {
    expect(strictTurnFull('X', { behaviour: 'answer' }, row({ reply: 'Sales were $9,999.00.' }), null, '').pass).toBe(true)
    expect(strictTurnFull('X', { behaviour: 'answer' }, row({ reply: 'Sales were $9,999.00.' }), [{ total: 2400 }], '').kinds).toContain('claimed_unsupported')
  })
})
