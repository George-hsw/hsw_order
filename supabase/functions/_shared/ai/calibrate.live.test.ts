// Judge calibration against REAL human labels. Skipped unless AI_CALIBRATE=1. Synthetic data only (free NVIDIA tier).
// Steps: open ai/labelling/label.html, label ai/golden/judge-candidates.json, save the download as ai/golden/judge-labels.real.json.
// Run (repo root): AI_CALIBRATE=1 AI_JUDGE_MODEL=<nvidia model id> NVIDIA_API_KEY=... npx vitest run supabase/functions/_shared/ai/calibrate.live.test.ts
// The judged model is the one that writes the answers (ollama:qwen3:8b), so the judge must be a different model.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Breaker } from './gateway'
import { calibrate } from './judge'
import type { LabelledAnswer } from './judge'
import { nvidiaProvider } from './providers'

describe.skipIf(!process.env.AI_CALIBRATE)('judge calibration on real human labels', () => {
  it('reports agreement; trusted only at 20+ labels and 90%', async () => {
    const key = process.env.NVIDIA_API_KEY, modelId = process.env.AI_JUDGE_MODEL
    if (!key || !modelId) throw new Error('Set NVIDIA_API_KEY and AI_JUDGE_MODEL')
    const labels = JSON.parse(readFileSync(new URL('../../../../ai/golden/judge-labels.real.json', import.meta.url), 'utf8')) as LabelledAnswer[]
    expect(labels.every((l) => typeof l.human === 'boolean')).toBe(true) // every answer labelled
    expect(labels.every((l) => !/synthetic-seed/.test(l.labelledBy))).toBe(true) // none are the shipped seeds
    const judge = { alias: 'judge' as const, fallback_rank: 1, provider: 'nvidia', model_id: modelId, data_class: 'synthetic' as const, supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active' as const, approved: true }
    const r = await calibrate(labels, 'ollama:qwen3:8b', { models: [judge], providers: { nvidia: nvidiaProvider(key) }, dataClass: 'synthetic', timeoutMs: 120_000, breaker: new Breaker() })
    console.log('CALIBRATION', JSON.stringify({ judge: modelId, n: r.n, agreement: r.agreement, trusted: r.trusted, misses: r.misses }))
  })
})
