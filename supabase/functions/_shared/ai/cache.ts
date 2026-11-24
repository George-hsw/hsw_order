// Cache for repeated lookups (Redis in production through Upstash's REST API, memory in tests). Rules that keep it safe:
//  - the key holds the store, the sorted roles, the tool and the checked arguments, so two stores or two roles never share an entry
//  - a per-store version is part of the key; a data sync calls bumpStore() and every old entry is simply never read again
//  - a cached result still goes through the freshness check, so a cache can never make old data look new
//  - the cache is optional: any failure is a miss, and after repeated failures it is skipped for a while (never blocks an answer)
//  - nothing about a person is cached, only tool results for their store and plan decisions
import type { Session, ToolResult } from './types.ts'

export interface Cache {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds: number): Promise<void>
}

export class MemoryCache implements Cache {
  private m = new Map<string, { v: string; exp: number }>()
  constructor(private now: () => number = Date.now) {}
  async get(k: string) { const e = this.m.get(k); if (!e) return null; if (e.exp <= this.now()) { this.m.delete(k); return null } return e.v }
  async set(k: string, v: string, ttl: number) { this.m.set(k, { v, exp: this.now() + ttl * 1000 }) }
  get size() { return this.m.size }
}

/** Upstash Redis over HTTPS: a POST of the command as a JSON array returns {"result": ...}. Works from an edge function (no TCP). */
export function upstashCache(url: string, token: string, f: typeof fetch = fetch, timeoutMs = 800): Cache {
  async function cmd(args: (string | number)[]): Promise<unknown> {
    const r = await f(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(timeoutMs) })
    if (!r.ok) throw new Error(`cache ${r.status}`)
    return ((await r.json()) as { result?: unknown }).result ?? null
  }
  return {
    async get(k) { const v = await cmd(['GET', k]); return typeof v === 'string' ? v : null },
    async set(k, v, ttl) { await cmd(['SET', k, v, 'EX', ttl]) },
  }
}

/** Wraps a cache so it can only ever help: errors become misses, and 3 failures in a row switch it off for `pauseMs`. */
export function guarded(inner: Cache, now: () => number = Date.now, pauseMs = 30_000): Cache & { failures: number; offUntil: number } {
  const g = {
    failures: 0, offUntil: 0,
    async get(k: string) {
      if (now() < g.offUntil) return null
      try { const v = await inner.get(k); g.failures = 0; return v } catch { if (++g.failures >= 3) { g.offUntil = now() + pauseMs; g.failures = 0 } return null }
    },
    async set(k: string, v: string, ttl: number) {
      if (now() < g.offUntil) return
      try { await inner.set(k, v, ttl); g.failures = 0 } catch { if (++g.failures >= 3) { g.offUntil = now() + pauseMs; g.failures = 0 } }
    },
  }
  return g
}

/** How long each kind of result may be reused. Always shorter than the data's own freshness limit. */
export const TOOL_TTL_S: Record<string, number> = { sales: 1800, stock: 900, orders: 120, default: 300 }

const canon = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v))

export async function storeVersion(c: Cache, storeId: string): Promise<string> { return (await c.get(`ver:${storeId}`)) ?? '0' }
/** Call after a NAV sync or a sales upload for this store. Old entries stop being read at once. */
export async function bumpStore(c: Cache, storeId: string, now: () => number = Date.now): Promise<void> { await c.set(`ver:${storeId}`, String(now()), 7 * 24 * 3600) }

export function toolKey(s: Session, tool: string, args: Record<string, unknown>, version: string): string {
  return `tool:${s.storeId}:${[...s.roles].sort().join('+')}${s.admin ? '+A' : ''}:${version}:${tool}:${canon(args)}`
}

async function sha(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}
/** Plan decisions hold no data, so they are shared by everyone asking the same thing of the same agent version. */
export async function planKey(agent: string, version: number, question: string): Promise<string> {
  return `plan:${agent}@${version}:${await sha(question.trim().toLowerCase().replace(/\s+/g, ' '))}`
}

export function parseResult(raw: string | null): ToolResult | null {
  if (!raw) return null
  try { const r = JSON.parse(raw) as ToolResult; return Array.isArray(r.rows) && typeof r.row_count === 'number' ? r : null } catch { return null }
}
