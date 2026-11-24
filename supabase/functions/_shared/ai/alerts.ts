// Alert rules over the counts from ai_health(). Pure: give it the counts, get back what needs a person's attention.
// Small samples never alert on a rate (a single refusal out of two questions is not a spike).
export interface Health {
  hours: number; requests: number; blocked: number; denied: number; errors: number
  models: Record<string, number>
  judged: number; ungrounded: number; thumbs_down: number
  jobs_failed: number; jobs_waiting: number
  oldest_ok_sync: string | null
  tokens_month: number
}
export interface Alert { id: string; severity: 'warn' | 'critical'; message: string }
export interface AlertConfig { primaryModel: string; monthlyTokenCap: number; staleSyncHours: number; minSample: number }

export const DEFAULT_ALERTS: AlertConfig = { primaryModel: '', monthlyTokenCap: 50_000_000, staleSyncHours: 14, minSample: 20 }

export function evaluateAlerts(h: Health, now = Date.now(), c: AlertConfig = DEFAULT_ALERTS): Alert[] {
  const out: Alert[] = []
  const share = (n: number, of: number) => (of > 0 ? n / of : 0)

  const sync = h.oldest_ok_sync ? Date.parse(h.oldest_ok_sync) : NaN
  if (!Number.isFinite(sync)) out.push({ id: 'sync-never', severity: 'critical', message: 'No successful stock sync is on record, so stock answers will be refused.' })
  else if ((now - sync) / 3600_000 > c.staleSyncHours) out.push({ id: 'sync-stale', severity: 'critical', message: `The last successful stock sync was more than ${c.staleSyncHours} hours ago, so stock answers are being refused.` })

  if (c.primaryModel && h.requests >= c.minSample) {
    const fell = h.requests - (h.models[c.primaryModel] ?? 0)
    if (fell > 0) out.push({ id: 'fallback', severity: 'warn', message: `${fell} of ${h.requests} answers came from a model other than ${c.primaryModel} in the last ${h.hours} hours.` })
  }
  if (h.requests >= c.minSample && share(h.blocked, h.requests) > 0.2) out.push({ id: 'guardrail-spike', severity: 'warn', message: `${h.blocked} of ${h.requests} questions were blocked by a guardrail: check for a prompt problem or an attack.` })
  if (h.requests >= c.minSample && share(h.errors, h.requests) > 0.1) out.push({ id: 'errors', severity: 'critical', message: `${h.errors} of ${h.requests} questions ended in an error.` })
  if (h.judged >= c.minSample && share(h.ungrounded, h.judged) > 0.1) out.push({ id: 'ungrounded', severity: 'critical', message: `${h.ungrounded} of ${h.judged} judged answers were not grounded in the data.` })
  if (h.thumbs_down >= 5 && share(h.thumbs_down, Math.max(h.requests, 1)) > 0.15) out.push({ id: 'thumbs-down', severity: 'warn', message: `${h.thumbs_down} thumbs-down in the last ${h.hours} hours: review them and add the questions to the golden set.` })
  if (h.jobs_failed > 0) out.push({ id: 'jobs-failed', severity: 'warn', message: `${h.jobs_failed} background job(s) failed after retries.` })
  if (h.jobs_waiting > 200) out.push({ id: 'jobs-backlog', severity: 'warn', message: `${h.jobs_waiting} background jobs are waiting: is the worker running?` })
  const pct = h.tokens_month / c.monthlyTokenCap
  if (pct >= 1) out.push({ id: 'cap-hit', severity: 'critical', message: 'The monthly token cap has been reached: the assistant is refusing new questions.' })
  else if (pct >= 0.8) out.push({ id: 'cap-80', severity: 'warn', message: `${Math.round(pct * 100)}% of the monthly token cap is used.` })
  return out
}
