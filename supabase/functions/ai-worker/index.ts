// Drains the AI job queue (judging a sample of answers). Called on a schedule, never by the app.
// Auth: the shared secret in AI_WORKER_SECRET, sent as the x-worker-secret header. It uses the service role ONLY to claim and finish jobs and to
// write judge verdicts; it never reads store data and never answers questions. Jobs hold minimised evidence that is cleared once judged.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { Breaker } from '../_shared/ai/gateway.ts'
import { nvidiaProvider, ollamaProvider, openrouterProvider } from '../_shared/ai/providers.ts'
import { DEFAULT_ALERTS } from '../_shared/ai/alerts.ts'
import { healthAlerts, pruneIfDue, runWorker } from '../_shared/ai/worker.ts'
import type { ModelRow, Provider } from '../_shared/ai/types.ts'

const breaker = new Breaker()

/** Compares two secrets in time that does not depend on how many leading characters match. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('AI_WORKER_SECRET')
  if (!secret || !sameSecret(req.headers.get('x-worker-secret') ?? '', secret)) return new Response('Not allowed', { status: 401 })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: models } = await db.from('ai_models').select('*')
  const providers: Record<string, Provider> = { ollama: ollamaProvider(Deno.env.get('OLLAMA_URL') || undefined) }
  const key = Deno.env.get('NVIDIA_API_KEY')
  if (key) providers.nvidia = nvidiaProvider(key)
  const orKey = Deno.env.get('OPENROUTER_API_KEY')
  if (orKey) providers.openrouter = openrouterProvider(orKey)
  const result = await runWorker(db, { models: (models ?? []) as ModelRow[], providers, dataClass: Deno.env.get('AI_DATA_CLASS') === 'real' ? 'real' : 'synthetic', timeoutMs: 20_000, breaker })
  // Alerts: reported here and in the function logs (Supabase logs can be watched or forwarded). Set AI_PRIMARY_MODEL (for example nvidia:<model id>) to alert on fallbacks.
  const alerts = await healthAlerts(db, { ...DEFAULT_ALERTS, primaryModel: Deno.env.get('AI_PRIMARY_MODEL') ?? '', monthlyTokenCap: Number(Deno.env.get('AI_MONTHLY_TOKEN_CAP')) || DEFAULT_ALERTS.monthlyTokenCap }).catch((e) => { console.error('[ai] health check failed', String(e)); return [] })
  for (const a of alerts) (a.severity === 'critical' ? console.error : console.warn)(`[ai] ALERT ${a.id}: ${a.message}`)
  const pruned = await pruneIfDue(db)
  if (pruned.error) console.error('[ai] prune failed', pruned.error)
  return new Response(JSON.stringify({ ...result, alerts, pruned }), { headers: { 'content-type': 'application/json' } })
})
