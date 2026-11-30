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

/** The questions that did not get a full answer, with a note that names each kind counted, so the note adds up to the figure. */
export function notAnswered(outcomes: Record<string, number>): { count: number; note: string } {
  const kinds: [string, string, string][] = [['blocked', 'held back', 'held back'], ['denied', 'not allowed', 'not allowed'], ['error', 'error', 'errors'], ['degraded', 'figures only', 'figures only']]
  const found = kinds.map(([key, one, many]) => ({ n: outcomes[key] ?? 0, one, many })).filter((k) => k.n > 0)
  return { count: found.reduce((a, k) => a + k.n, 0), note: found.map((k) => `${k.n} ${k.n === 1 ? k.one : k.many}`).join(', ') || 'None' }
}

/** '2026-11-04' as 4/11. */
export const dayLabel = (day: string) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`

const sentence = (id: string) => { const s = id.replace(/[-_]+/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }
export const agentWord = (agent: string) => (agent ? sentence(agent) : 'No assistant')

/** What a release check was run on: 'agent:sales@3' is the Sales assistant, version 3. Anything unfamiliar is shown as it is. */
export function subjectWord(subject: string): string {
  const versioned = /^(agent|prompt):(.+)@(.+)$/.exec(subject)
  if (versioned) return `${sentence(versioned[2])} ${versioned[1] === 'agent' ? 'assistant' : 'instructions'}, version ${versioned[3]}`
  return subject.startsWith('model:') ? `Model ${subject.slice(6)}` : subject
}

const GUARD_WORD: Record<string, string> = { input: 'the question check', policy: 'the access rules', tool: 'the data check', output: 'the answer check', rate: 'the usage limit' }
export const guardWord = (layer: string) => GUARD_WORD[layer] ?? layer

type Page<T> = { data: T[] | null; error: { message: string } | null }
/** Rows a page at a time, in the order the query gives (newest first), up to `max`. The database returns only so many per request, so one large request would be cut short without saying. */
export async function readNewest<T>(page: (from: number, to: number) => PromiseLike<Page<T>>, size: number, max: number): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = []
  for (let from = 0; from < max; from += size) {
    const r = await page(from, from + size - 1)
    if (r.error) throw new Error(r.error.message)
    rows.push(...(r.data ?? []))
    if (!r.data || r.data.length < size) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

export interface VoiceRow { tool: string; outcome: string; detail: { ms?: unknown } | null }
/** How long each half of voice takes: hearing the question and making the spoken answer. Only attempts that worked count towards the times. */
export function voiceSpeed(rows: VoiceRow[]): { tool: 'voice' | 'speech'; label: string; tries: number; failed: number; p50: number | null; p95: number | null }[] {
  return ([['voice', 'Hearing the question'], ['speech', 'Making the spoken answer']] as const).map(([tool, label]) => {
    const mine = rows.filter((r) => r.tool === tool)
    const times = mine.filter((r) => r.outcome === 'ok' && typeof r.detail?.ms === 'number').map((r) => r.detail!.ms as number)
    const at = (p: number) => percentile(times, p)
    return { tool, label, tries: mine.length, failed: mine.filter((r) => r.outcome !== 'ok').length, p50: at(0.5), p95: at(0.95) }
  })
}
