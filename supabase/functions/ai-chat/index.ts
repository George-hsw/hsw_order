// The AI assistant endpoint (read-only). All the logic is in _shared/ai/handler.ts and is tested there; this file only wires in Deno.
// It never uses the service-role key: every query runs with the caller's own token, so Row Level Security limits what the assistant can see.
// Secrets (set with `supabase secrets set`, never in git): NVIDIA_API_KEY (optional), OLLAMA_URL (optional, local builds only),
// AI_DATA_CLASS ("synthetic" by default; set "real" only once a provider approved for real data is in the chain).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { cors } from '../_shared/cors.ts'
import { guarded, upstashCache } from '../_shared/ai/cache.ts'
import { Breaker } from '../_shared/ai/gateway.ts'
import { handleChat } from '../_shared/ai/handler.ts'
import * as usage from '../_shared/ai/analytics/model.ts'
import type { AnalyticsFns } from '../_shared/ai/tools.ts'
import { RateLimiter } from '../_shared/ai/policy.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anon = Deno.env.get('SUPABASE_ANON_KEY')!
const rate = new RateLimiter(20, 60_000)
const breaker = new Breaker()
// Optional Redis cache (Upstash). Holds store data for minutes, so with real data pick a region approved for it (APP 8) before setting these.
const redisUrl = Deno.env.get('UPSTASH_REDIS_REST_URL'), redisToken = Deno.env.get('UPSTASH_REDIS_REST_TOKEN')
const cache = redisUrl && redisToken ? guarded(upstashCache(redisUrl, redisToken)) : undefined
const asCaller = (token: string) => createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const res = await handleChat(req, {
    getUser: async (token) => {
      const { data } = await asCaller(token).auth.getUser(token)
      return data.user?.email ? { id: data.user.id, email: data.user.email.toLowerCase() } : null
    },
    dbFor: (token) => asCaller(token),
    env: {
      nvidiaKey: Deno.env.get('NVIDIA_API_KEY') || undefined,
      openrouterKey: Deno.env.get('OPENROUTER_API_KEY') || undefined,
      usageSecret: Deno.env.get('AI_WORKER_SECRET') || undefined, // already set for the worker; the database only ever sees a hash derived from it
      ollamaUrl: Deno.env.get('OLLAMA_URL') || undefined,
      dataClass: Deno.env.get('AI_DATA_CLASS') === 'real' ? 'real' : 'synthetic',
      // Hosted models answer in a few seconds; a small local model on a laptop GPU can need much longer. Set AI_MODEL_TIMEOUT_MS for local runs.
      timeoutMs: Number(Deno.env.get('AI_MODEL_TIMEOUT_MS')) || undefined,
      // Optional: also send each trace to an OpenTelemetry collector. OTEL_EXPORTER_OTLP_HEADERS is "key=value,key2=value2".
      otlpEndpoint: Deno.env.get('OTEL_EXPORTER_OTLP_ENDPOINT') || undefined,
      otlpHeaders: Object.fromEntries((Deno.env.get('OTEL_EXPORTER_OTLP_HEADERS') ?? '').split(',').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim()])),
    },
    rate,
    breaker,
    cache,
    onFallback: (m) => console.warn('[ai] fallback', m), // alert on this: a silent provider switch must not hide a quality drop
    // The same rules the Analytics screen uses, copied by scripts/ai-build-analytics.mjs (admin only: app_events is admin-only by RLS).
    analytics: { findings: usage.findings, byStore: usage.byStore } as unknown as AnalyticsFns,
  })
  return new Response(res.body, { status: res.status, headers: { ...cors, ...Object.fromEntries(res.headers) } })
})
