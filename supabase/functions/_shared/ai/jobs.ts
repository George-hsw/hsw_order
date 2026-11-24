// Background jobs: claim one, run it, record the outcome. Used for judging sampled answers, so the person never waits for the judge.
// A failing job is retried with a delay by ai_finish_job (3 attempts), then left as failed for the alerts to report.
import type { Db } from './tools.ts'

export interface Job { id: number; kind: string; payload: Record<string, unknown>; attempts: number }
export type Handlers = Record<string, (job: Job) => Promise<void>>

/** Runs at most one job. Returns what happened so a worker loop can stop when the queue is empty. */
export async function runNext(db: Db, handlers: Handlers): Promise<'empty' | 'done' | 'failed'> {
  const claimed = await db.rpc('ai_claim_job', { p_kinds: Object.keys(handlers) })
  if (claimed.error) throw new Error(claimed.error.message)
  const job = (claimed.data as Job[] | null)?.[0]
  if (!job) return 'empty'
  try {
    await handlers[job.kind](job)
    await db.rpc('ai_finish_job', { p_id: job.id, p_ok: true })
    return 'done'
  } catch (e) {
    await db.rpc('ai_finish_job', { p_id: job.id, p_ok: false, p_error: e instanceof Error ? e.message : 'failed' })
    return 'failed'
  }
}

/** Drains up to `max` jobs. Also puts back any job a crashed worker left running. */
export async function drain(db: Db, handlers: Handlers, max = 20): Promise<{ done: number; failed: number }> {
  await db.rpc('ai_requeue_stuck')
  let done = 0, failed = 0
  for (let n = 0; n < max; n++) {
    const r = await runNext(db, handlers)
    if (r === 'empty') break
    if (r === 'done') done++; else failed++
  }
  return { done, failed }
}
