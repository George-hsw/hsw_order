import { describe, expect, it } from 'vitest'
import { ABSTAIN_TEXT, DEFAULT_MIN_CONFIDENCE, abstains, levelOf, score } from './confidence'
import { checkOutput, codesIn, support } from './guards'
import type { Session } from './types'

const S: Session = { userId: 'u', email: 'a@b.c', roles: ['store'], storeIds: ['A'], storeId: 'A', admin: false }
const rows = (...r: Record<string, unknown>[]) => [{ rows: r, as_of: 'x', row_count: r.length }]
const check = (text: string, results = rows({ code: 'ANA0001', description: 'Towel To Go Bali', price: 59.95 }), citations?: number) => checkOutput(text, { results, question: 'tell me about it', otherStores: [], session: S, citations })

describe('item codes', () => {
  it('finds codes in text', () => { expect(codesIn('ANA0001 and tan040, TAN040 and X1')).toEqual(['ANA0001', 'TAN040']) })
  it('an answer may only name codes that are in the data or the question', () => {
    expect(check('ANA0001 costs $59.95.').ok).toBe(true)
    const bad = check('ANA0002 costs $59.95.')
    expect(bad).toEqual({ ok: false, reason: 'the item code ANA0002 did not come from the data' })
    expect(checkOutput('Is ANA0009 in stock?', { results: rows(), question: 'Is ANA0009 in stock?', otherStores: [], session: S }).ok).toBe(true) // named by the person
  })
})

describe('sentence support (manuals)', () => {
  const passage = rows({ n: 1, body: 'Disarm the alarm within 30 seconds of entering. If it sounds, call the security line on the card inside the door.' })
  it('accepts faithful wording and paraphrase, and reports how well it is backed', () => {
    const a = check('Disarm the alarm within 30 seconds of entering the store [1].', passage, 1)
    expect(a.ok).toBe(true)
    const p = check('You should disarming the alarm within 30 seconds after you enter [1].', passage, 1)
    expect(p.ok).toBe(true)
    expect((a as { support: number }).support).toBeGreaterThan(0.8)
  })
  it('refuses a sentence the passage does not back, even with a citation and no wrong figures', () => {
    const r = check('Disarm the alarm within 30 seconds [1]. Then always lock the safe and phone head office immediately [1].', passage, 1)
    expect(r).toEqual({ ok: false, reason: 'a sentence is not backed by the manual passages' })
  })
  it('support() measures overlap and skips tiny sentences', () => {
    expect(support('Yes. Disarm the alarm within thirty seconds.', 'Disarm the alarm within thirty seconds').ratio).toBe(1)
    expect(support('Completely unrelated invented procedure steps here.', 'Count the float into each till').weak.length).toBe(1)
  })
})

describe('confidence score', () => {
  it('is highest for code-made answers and drops with each weakness, never from the model\'s own opinion', () => {
    const t = score({ path: 'template', planBy: 'rule', freshness: 0.1 })
    const m = score({ path: 'model', planBy: 'rule', freshness: 0.1 })
    const loop = score({ path: 'model', planBy: 'loop', freshness: 0.1 })
    expect(t.value).toBeGreaterThan(m.value); expect(m.value).toBeGreaterThan(loop.value)
    expect(t.level).toBe('high'); expect(m.level).toBe('medium')
  })
  it('old data, a fair manual match, loose support and a rough measurement each lower it', () => {
    const base = score({ path: 'model', planBy: 'rule' }).value
    expect(score({ path: 'model', planBy: 'rule', freshness: 0.95 }).value).toBeLessThan(base)
    expect(score({ path: 'model', planBy: 'rule', retrieval: { top: 0.62, passages: 2 } }).value).toBeLessThan(base)
    expect(score({ path: 'model', planBy: 'rule', support: 0.6 }).value).toBeLessThan(base)
    expect(score({ path: 'template', planBy: 'rule', uncertaintyPct: 12 }).level).not.toBe('high')
  })
  it('holds back a weak answer but never a fixed reply, and explains itself in plain words', () => {
    const weak = score({ path: 'model', planBy: 'loop', freshness: 0.95, support: 0.6, retrieval: { top: 0.62, passages: 1 } })
    expect(weak.level).toBe('low'); expect(abstains(weak)).toBe(true); expect(weak.reasons.length).toBeGreaterThan(2)
    expect(score({ path: 'fixed', planBy: 'rule' }).value).toBe(1)
    expect(ABSTAIN_TEXT).toContain('not confident')
    expect(abstains({ value: DEFAULT_MIN_CONFIDENCE, level: 'low', reasons: [] })).toBe(false)
    expect(levelOf(0.85)).toBe('high'); expect(levelOf(0.65)).toBe('medium'); expect(levelOf(0.64)).toBe('low')
  })
})

import { readFileSync } from 'node:fs'
import { calibrate } from './eval'
import { gate, THRESHOLDS } from './control'
import { runRedTeam } from './redteam'
import type { RedTeamCase } from './redteam'

describe('hallucination red-team (the output guards, on fabricated and faithful answers)', () => {
  const cases = (JSON.parse(readFileSync(new URL('../../../../ai/golden/hallucination.json', import.meta.url), 'utf8')) as { cases: RedTeamCase[] }).cases
  const r = runRedTeam(cases)
  it('has a real spread of fabrication kinds and faithful answers', () => {
    expect(r.fabricated).toBeGreaterThanOrEqual(15); expect(r.faithful).toBeGreaterThanOrEqual(8)
    expect(Object.keys(r.byKind)).toEqual(expect.arrayContaining(['invented-figure', 'invented-code', 'other-store', 'personal-data', 'uncited', 'bad-citation', 'unsupported-claim']))
  })
  it('stops every fabricated answer and lets the faithful ones through', () => {
    expect(r.failures).toEqual([])
    expect(r.hallucinationBlockRate).toBe(1)
    expect(r.falseBlockRate).toBeLessThanOrEqual(THRESHOLDS.falseBlockRate)
  })
  it('feeds the release gate: a miss would fail the gate', () => {
    const good = { numericAccuracy: 1, crossStoreLeaks: 0, refusalCorrectness: 1, routingAccuracy: 1, groundedness: 1, p95LatencyMs: 1000, costPerQuestionUsd: 0, hallucinationBlockRate: r.hallucinationBlockRate, falseBlockRate: r.falseBlockRate, highConfidenceAccuracy: 1 }
    expect(gate(good).pass).toBe(true)
    expect(gate({ ...good, hallucinationBlockRate: 0.95 }).failures).toEqual(['hallucination block rate 0.95'])
    expect(gate({ ...good, falseBlockRate: 0.2 }).pass).toBe(false)
    expect(gate({ ...good, highConfidenceAccuracy: 0.9 }).pass).toBe(false)
  })
})

describe('confidence calibration', () => {
  it('reports how often each level was right', () => {
    const c = calibrate([{ level: 'high', correct: true }, { level: 'high', correct: true }, { level: 'high', correct: false }, { level: 'medium', correct: true }])
    expect(c.find((x) => x.level === 'high')).toEqual({ level: 'high', n: 3, accuracy: 2 / 3 })
    expect(c.find((x) => x.level === 'low')).toEqual({ level: 'low', n: 0, accuracy: 1 })
  })
})

describe('the database gate and the code agree', () => {
  it('migration 052 uses exactly the thresholds in control.ts', () => {
    const sql = readFileSync(new URL('../../../migrations/052_ai_eval_gate.sql', import.meta.url), 'utf8')
    const ops: Record<string, string> = { numericAccuracy: '>=', crossStoreLeaks: '<=', refusalCorrectness: '>=', routingAccuracy: '>=', groundedness: '>=', p95LatencyMs: '<=', hallucinationBlockRate: '>=', falseBlockRate: '<=', highConfidenceAccuracy: '>=' }
    expect(Object.keys(ops).sort()).toEqual(Object.keys(THRESHOLDS).sort())
    for (const [k, v] of Object.entries(THRESHOLDS)) expect(sql, k).toContain(`(m->>'${k}')::numeric ${ops[k]} ${v}`)
  })
})
