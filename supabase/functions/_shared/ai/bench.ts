// Benchmark maths: latency percentiles, tokens and cost per request, grouped by how the answer was made, checked against targets.
// Pure functions, so they are tested without a model. The live run that feeds them is bench.e2e.test.ts.
export interface Sample { path: string; tier: string; outcome: string; latency_ms: number; tokens_in: number; tokens_out: number; cost_usd: number }

/** Nearest-rank percentile: the smallest value at or above p percent of the samples. An empty list has no percentile. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const v = [...values].sort((a, b) => a - b)
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))]
}

export interface Group { n: number; p50: number | null; p95: number | null; p99: number | null; tokensIn: number; tokensOut: number; costUsd: number }
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : 0)

export function group(samples: Sample[]): Group {
  const l = samples.map((s) => s.latency_ms)
  return { n: samples.length, p50: percentile(l, 50), p95: percentile(l, 95), p99: percentile(l, 99), tokensIn: avg(samples.map((s) => s.tokens_in)), tokensOut: avg(samples.map((s) => s.tokens_out)), costUsd: samples.reduce((s, x) => s + x.cost_usd, 0) / Math.max(1, samples.length) }
}

/** The way the request was answered: a template and the cache cost no tokens; a model or the thinking model do. */
export const kindOf = (s: Sample) => (s.path === 'template' ? 'template' : s.path === 'fixed' ? 'fixed' : s.tier === 'think' ? 'think' : s.path === 'model' ? 'model' : s.path || 'other')

/** Proposed targets, not measured guarantees: tighten them as real traffic is measured. p95 is the 19th slowest of every 20. */
export const TARGETS: Record<string, { p95Ms: number; maxTokens: number }> = {
  template: { p95Ms: 2_000, maxTokens: 0 },
  fixed: { p95Ms: 2_000, maxTokens: 0 },
  model: { p95Ms: 10_000, maxTokens: 1_200 },
  think: { p95Ms: 20_000, maxTokens: 3_000 },
}

export interface Report { overall: Group; byKind: Record<string, Group>; failures: string[]; passed: boolean }

export function benchmark(samples: Sample[]): Report {
  const byKind: Record<string, Group> = {}
  const kinds = [...new Set(samples.map(kindOf))]
  for (const k of kinds) byKind[k] = group(samples.filter((s) => kindOf(s) === k))
  const failures: string[] = []
  for (const [k, g] of Object.entries(byKind)) {
    const t = TARGETS[k]
    if (!t) continue
    if (g.n < 5) continue // too few to call a p95: reported, not judged
    if (g.p95 != null && g.p95 > t.p95Ms) failures.push(`${k}: p95 ${g.p95} ms is over the ${t.p95Ms} ms target`)
    if (g.tokensIn + g.tokensOut > t.maxTokens && t.maxTokens > 0) failures.push(`${k}: ${g.tokensIn + g.tokensOut} tokens per answer is over the ${t.maxTokens} target`)
    if (t.maxTokens === 0 && g.tokensIn + g.tokensOut > 0) failures.push(`${k}: answers that need no model used ${g.tokensIn + g.tokensOut} tokens`)
  }
  return { overall: group(samples), byKind, failures, passed: failures.length === 0 }
}

export function markdown(r: Report, meta: { when: string; models: string; runs: number }): string {
  const row = (k: string, g: Group) => `| ${k} | ${g.n} | ${g.p50 ?? '-'} | ${g.p95 ?? '-'} | ${g.p99 ?? '-'} | ${g.tokensIn} | ${g.tokensOut} | $${g.costUsd.toFixed(5)} |`
  return [
    `# AI benchmark ${meta.when}`, '', `Models: ${meta.models}. ${meta.runs} requests. Latency is the full time to the last event, in milliseconds. Cost is per request.`, '',
    '| Kind | n | p50 | p95 | p99 | tokens in | tokens out | cost |', '|---|---|---|---|---|---|---|---|',
    ...Object.entries(r.byKind).map(([k, g]) => row(k, g)), row('all', r.overall), '',
    r.passed ? 'All targets met.' : `Targets missed:\n${r.failures.map((f) => `- ${f}`).join('\n')}`, '',
  ].join('\n')
}
