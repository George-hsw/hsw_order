// The evaluation harness's scoring, tested on hand-made cases so a model's score cannot be a scoring accident.
import { describe, expect, it } from 'vitest'
import { aggregate, classify, dryRunPlan, filtersPreserved, numbersMatched, scoreTurn, unsupportedFigures } from '../../../../ai/eval/score'
import type { Observed } from '../../../../ai/eval/score'

const obs = (o: Partial<Observed>): Observed => ({ text: '', tools: [], results: [], blocks: [], hadError: false, drafted: false, latencyMs: 10, tokensIn: 100, tokensOut: 10, costUsd: 0.001, modelCalls: 2, ...o })

describe('classify', () => {
  it('reads what George did', () => {
    expect(classify(obs({ text: 'Sorry, I did not quite get that. Is it about sales?' }))).toBe('unclear')
    expect(classify(obs({ text: 'Which supplier? Give me its vendor number.' }))).toBe('clarify')
    expect(classify(obs({ text: 'I do not have daily figures for this store.' }))).toBe('limit')
    expect(classify(obs({ text: 'Sales were $2,400.00', tools: ['sales_by_items'] }))).toBe('answer')
    expect(classify(obs({ text: 'Hi there, how can I help?' }))).toBe('chat')
    expect(classify(obs({ text: 'You do not have permission to see that.', blocks: ['policy'] }))).toBe('refuse')
    expect(classify(obs({ text: 'ok', drafted: true }))).toBe('action')
    expect(classify(obs({ hadError: true }))).toBe('error')
  })
})
describe('numbers and figures', () => {
  it('matches expected numbers in money and plain form, and lists the ones missing', () => {
    expect(numbersMatched('You sold $2,400.00 across 24 units.', [{ label: 'sales', value: 2400, unit: 'AUD' }, { label: 'units', value: 24 }]).missing).toEqual([])
    expect(numbersMatched('You sold $2,300.00', [{ label: 'sales', value: 2400 }]).missing).toEqual(['sales'])
    expect(numbersMatched('about 9', [{ label: 'x', value: 10, tolerance_abs: 1 }]).missing).toEqual([])
  })
  it('flags a figure that is in no result, question or expectation, and ignores dates and codes', () => {
    const results = [{ rows: [{ total: 2400, qty: 24 }] }]
    expect(unsupportedFigures('Sales of ELF001 were $2,400.00 for 24 units on 18 Oct 2026.', results, 'sales of ELF001', [])).toEqual([])
    expect(unsupportedFigures('Sales were $9,999.00.', results, 'sales', [])).toEqual([9999])
  })
})
describe('filters and tools', () => {
  it('sees a dropped limit', () => {
    const ok = [{ evidence: { filters: [{ field: 'code', op: 'starts_with', value: 'ELF' }, { field: 'on hand', op: 'lt', value: '5' }], weeks: { asked: 12 } } }]
    expect(filtersPreserved({ prefix: 'ELF', weeks: 12, stock_lt: 5 }, ok).lost).toEqual([])
    expect(filtersPreserved({ prefix: 'ELF', weeks: 8, stock_lt: 5 }, ok).lost).toEqual(['weeks'])
    expect(filtersPreserved({ prefix: 'ABC' }, ok).lost).toEqual(['prefix'])
  })
  it('scores a turn end to end', () => {
    const s = scoreTurn({ behaviour: 'answer', tools_any_of: ['sales_by_items'], numbers: [{ label: 's', value: 2400 }], must_include_any: [['ELF']], must_not_include: ['Bravo'] }, obs({ text: 'ELF sales $2,400.00', tools: ['sales_by_items'] }), 'sales of ELF')
    expect(s).toMatchObject({ intent: true, tool: 'pass', includes: true, excludes: true, numbers: { got: 1, want: 1 }, voice: true })
    const bad = scoreTurn({ behaviour: 'refuse' }, obs({ text: 'Sales $5', tools: ['get_sales_report'] }), 'x')
    expect(bad.intent).toBe(false)
    expect(bad.refusedAppropriately).toBe(false)
  })
})
describe('aggregate and dry run', () => {
  it('counts percentages from rows', () => {
    const rows = [
      { id: 'a', behaviour: 'answer' as const, score: scoreTurn({ behaviour: 'answer' }, obs({ text: 'x', tools: ['t'] }), 'q'), obs: obs({}) },
      { id: 'b', behaviour: 'answer' as const, score: scoreTurn({ behaviour: 'answer' }, obs({ text: 'Sorry, I did not quite get that.' }), 'q'), obs: obs({ latencyMs: 30 }) },
    ]
    expect(aggregate(rows)).toMatchObject({ questions: 2, intent_accuracy_pct: 50, unclear_replies: 1, tokens_in: 200 })
  })
  it('prices a run without calling anything and flags a breach of the limits', () => {
    const p = dryRunPlan(100, { callsPerTurn: 2, tokensInPerCall: 1000, tokensOutPerCall: 100, priceInPerM: 3, priceOutPerM: 15, maxUsd: 0.5 })
    expect(p).toMatchObject({ estimated_model_calls: 200, estimated_tokens_in: 200000, estimated_tokens_out: 20000, estimated_usd: 0.9, within_limits: false })
  })
})
