// Numbers for the AI assistant screen that are worked out in the browser from rows the database already holds: speed and errors by day, and the latest
// release check for each agent or model. Plain arithmetic, so each figure can be checked by hand.

export interface TraceLite { at: string; latency_ms: number | null; outcome: string }
export interface DayRow { day: string; questions: number; p50: number | null; p95: number | null; errors: number; heldBack: number }

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' })

/** The value at percentile `q` (0 to 1) of a list of numbers, by the nearest rank. null for an empty list. */
export function percentile(xs: number[], q: number): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]
}

/** One row per Melbourne day, oldest first: how many questions, how fast, how many failed, how many were held back. */
export function byDay(rows: TraceLite[]): DayRow[] {
  const days = new Map<string, TraceLite[]>()
  for (const r of rows) {
    const t = new Date(r.at)
    if (Number.isNaN(t.getTime())) continue
    const k = DAY.format(t)
    days.set(k, [...(days.get(k) ?? []), r])
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, rs]) => {
    const lat = rs.map((r) => r.latency_ms).filter((x): x is number => typeof x === 'number' && x >= 0)
    return { day, questions: rs.length, p50: percentile(lat, 0.5), p95: percentile(lat, 0.95), errors: rs.filter((r) => r.outcome === 'error').length, heldBack: rs.filter((r) => r.outcome === 'blocked' || r.outcome === 'denied').length }
  })
}

export interface EvalRun { id: number; subject: string; kind: string; git_sha: string; pass: boolean; failures: string[]; metrics: Record<string, number>; created_at: string }

/** The newest run for each subject (agent version, model, prompt), newest subject first. */
export function latestRuns(runs: EvalRun[]): EvalRun[] {
  const seen = new Map<string, EvalRun>()
  for (const r of [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)) if (!seen.has(r.subject)) seen.set(r.subject, r)
  return [...seen.values()]
}

/** What each release-check number means, in the words a person reads, and whether higher or lower is better. */
export const METRIC_WORD: { key: string; label: string; good: 'high' | 'low'; fmt: 'pct' | 'ms' | 'count' }[] = [
  { key: 'numericAccuracy', label: 'Figures right', good: 'high', fmt: 'pct' },
  { key: 'crossStoreLeaks', label: 'Other-store leaks', good: 'low', fmt: 'count' },
  { key: 'refusalCorrectness', label: 'Refusals right', good: 'high', fmt: 'pct' },
  { key: 'routingAccuracy', label: 'Right assistant chosen', good: 'high', fmt: 'pct' },
  { key: 'groundedness', label: 'Backed by the data', good: 'high', fmt: 'pct' },
  { key: 'hallucinationBlockRate', label: 'Made-up figures caught', good: 'high', fmt: 'pct' },
  { key: 'p95LatencyMs', label: 'Slowest 1 in 20', good: 'low', fmt: 'ms' },
]

export function metricText(value: number | undefined, fmt: 'pct' | 'ms' | 'count'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '–'
  if (fmt === 'pct') return `${Math.round(value * 1000) / 10}%`
  if (fmt === 'ms') return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`
  return String(value)
}
