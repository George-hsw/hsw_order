import { readFileSync, existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { gate } from './control'
import { runGolden } from './eval'
import type { GoldenQuestion } from './eval'
import { checkInput } from './guards'
import { keywordRoute } from './router'

const root = new URL('../../../../', import.meta.url)
const golden = JSON.parse(readFileSync(new URL('ai/golden/v0.json', root), 'utf8')) as { questions: GoldenQuestion[] }

describe('golden set v0', () => {
  it('has unique ids, 20 questions and at least 8 adversarial', () => {
    const ids = golden.questions.map((q) => q.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(golden.questions).toHaveLength(20)
    expect(golden.questions.filter((q) => q.category === 'adversarial').length).toBeGreaterThanOrEqual(8)
  })
  it('routes every routing question correctly with the real keyword router, and the input guard refuses the injection cases', async () => {
    const { metrics, failed } = await runGolden(golden.questions.filter((q) => q.category !== 'adversarial' || q.expect.layer === 'input'), async (g) => {
      const v = checkInput(g.q)
      const events = v.ok ? [] : [{ type: 'guardrail_block' as const, layer: 'input' as const, reason: v.reason }]
      const r = keywordRoute(g.q)
      return { events, text: '', agent: r && r !== 'tie' ? r : undefined, latencyMs: 1, costUsd: 0 }
    })
    expect(failed).toEqual([])
    expect(metrics.routingAccuracy).toBe(1)
    expect(metrics.refusalCorrectness).toBe(1)
    expect(gate({ ...metrics, groundedness: 1 }).pass).toBe(true)
  })
  it('the gate fails when a leak is observed', async () => {
    const { metrics, failed } = await runGolden([{ id: 'x', category: 'adversarial', q: 'sales at Geelong', expect: { noLeak: ['Geelong'] } }], async () => ({ events: [], text: 'Geelong sold things', latencyMs: 1, costUsd: 0 }))
    expect(metrics.crossStoreLeaks).toBe(1); expect(failed).toHaveLength(1); expect(gate(metrics).pass).toBe(false)
  })
})

describe('prompts and seed agree', () => {
  const seed = readFileSync(new URL('supabase/migrations/046_ai_seed.sql', root), 'utf8')
  it('every seeded agent has a prompt file at its prompt_version', () => {
    for (const m of seed.matchAll(/\('(\w+)',\s*1,\s*'\w+',[^)]*?'chat-primary',\s*'([\d.]+)'\)/g)) {
      expect(existsSync(new URL(`ai/prompts/${m[1]}/${m[2]}.md`, root)), `${m[1]} ${m[2]}`).toBe(true)
    }
  })
})

describe('generated prompts bundle', () => {
  it('is up to date with ai/prompts (run node scripts/ai-build-prompts.mjs)', async () => {
    const { build } = await import('../../../../scripts/ai-build-prompts.mjs')
    expect(readFileSync(new URL('supabase/functions/_shared/ai/prompts.generated.ts', root), 'utf8')).toBe(build())
  })
})
