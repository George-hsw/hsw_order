import { describe, expect, it } from 'vitest'
import { benchmark, kindOf, markdown, percentile } from './bench'
import type { Sample } from './bench'

const s = (o: Partial<Sample>): Sample => ({ path: 'model', tier: 'standard', outcome: 'ok', latency_ms: 1000, tokens_in: 300, tokens_out: 80, cost_usd: 0, ...o })

describe('percentile', () => {
  it('uses nearest rank: p95 of 20 values is the 19th, p50 of 4 is the 2nd', () => {
    const v = Array.from({ length: 20 }, (_, i) => (i + 1) * 100)
    expect(percentile(v, 95)).toBe(1900); expect(percentile(v, 50)).toBe(1000); expect(percentile(v, 100)).toBe(2000)
    expect(percentile([5, 1, 3, 2], 50)).toBe(2)
  })
  it('is null for no samples and the value itself for one', () => {
    expect(percentile([], 95)).toBeNull(); expect(percentile([7], 95)).toBe(7)
  })
})

describe('benchmark', () => {
  it('groups by how the answer was made', () => {
    expect([kindOf(s({ path: 'template' })), kindOf(s({ path: 'fixed' })), kindOf(s({})), kindOf(s({ tier: 'think' }))]).toEqual(['template', 'fixed', 'model', 'think'])
  })
  it('passes when every kind is inside its target', () => {
    const r = benchmark([...Array(10)].flatMap(() => [s({ path: 'template', latency_ms: 400, tokens_in: 0, tokens_out: 0 }), s({ latency_ms: 2500 })]))
    expect(r.passed).toBe(true); expect(r.byKind.model.p95).toBe(2500)
  })
  it('fails on a slow p95, even when the typical answer is fast', () => {
    const fast = [...Array(18)].map(() => s({ latency_ms: 900 }))
    const r = benchmark([...fast, s({ latency_ms: 30_000 }), s({ latency_ms: 31_000 })])
    expect(r.byKind.model.p50).toBe(900); expect(r.passed).toBe(false); expect(r.failures[0]).toContain('model: p95')
  })
  it('fails when an answer that needs no model used tokens, or a model answer uses too many', () => {
    expect(benchmark([...Array(6)].map(() => s({ path: 'template', tokens_in: 50 }))).failures[0]).toContain('need no model')
    expect(benchmark([...Array(6)].map(() => s({ tokens_in: 1500, tokens_out: 200 }))).failures[0]).toContain('tokens per answer')
  })
  it('reports a kind with fewer than 5 samples but does not judge it', () => {
    const r = benchmark([s({ tier: 'think', latency_ms: 99_000 })])
    expect(r.byKind.think.n).toBe(1); expect(r.passed).toBe(true)
  })
  it('writes a readable table', () => {
    const md = markdown(benchmark([s({})]), { when: '2026-11-24', models: 'm', runs: 1 })
    expect(md).toContain('| model | 1 |'); expect(md).toContain('All targets met.')
  })
})
