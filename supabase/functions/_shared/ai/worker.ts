// The background worker: drains queued jobs (judging sampled answers). Runs from the ai-worker edge function on a schedule.
import { drain } from './jobs.ts'
import type { Handlers } from './jobs.ts'
import { judgeAnswer } from './judge.ts'
import type { GatewayOpts } from './gateway.ts'
import { DEFAULT_ALERTS, evaluateAlerts } from './alerts.ts'
import type { Alert, AlertConfig, Health } from './alerts.ts'
import type { Db } from './tools.ts'
import type { ToolResult } from './types.ts'

export function judgeHandler(db: Db, gw: GatewayOpts): Handlers {
  return {
    judge: async (job) => {
      const p = job.payload as { trace_id: string; agent: string; question: string; answer: string; evidence: ToolResult[]; judged: string }
      const r = await judgeAnswer({ question: p.question, answer: p.answer, evidence: p.evidence }, p.judged, gw)
      // No independent judge right now: fail the job so it is retried later instead of recording a verdict nobody gave.
      if (r.skipped) throw new Error(r.why)
      const ins = await db.from('ai_judgments').insert({ trace_id: p.trace_id, agent: p.agent, grounded: r.grounded, reason: r.reason, judge_model: r.model, judged_model: p.judged })
      if (ins.error) throw new Error(ins.error.message)
    },
  }
}

export const runWorker = (db: Db, gw: GatewayOpts, max = 20) => drain(db, judgeHandler(db, gw), max)

/** Reads the health counts and applies the alert rules. The worker reports these in its response and in the function logs. */
export async function healthAlerts(db: Db, cfg: AlertConfig = DEFAULT_ALERTS, now = Date.now()): Promise<Alert[]> {
  const r = await db.rpc('ai_health', { p_hours: 24 })
  if (r.error || !r.data) throw new Error(r.error?.message ?? 'no health data')
  return evaluateAlerts(r.data as Health, now, cfg)
}
