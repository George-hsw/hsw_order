// The model gateway: the only code allowed to call a model. Agents ask for an alias; this walks that alias's fallback chain.
//
// Per model: timeout, 5xx -> retry once on the same model. 429 or a client error -> move on at once. Invalid output twice in a row -> move on.
// A model whose breaker is open (5 failures in 60 s) is skipped for 30 s. A fallback must be approved for the same data class and must have
// passed the golden set. Chain exhausted -> degraded mode (the caller shows the tool data with no narrative).
import { ProviderError } from './types.ts'
import type { Alias, DataClass, ModelReply, ModelRequest, ModelRow, Provider } from './types.ts'
import type { ModelFailure } from './errors.ts'

export class Breaker {
  private fails = new Map<string, number[]>()
  private openedAt = new Map<string, number>()
  constructor(private now: () => number = Date.now, private maxFails = 5, private windowMs = 60_000, private coolMs = 30_000) {}
  isOpen(key: string): boolean {
    const t = this.openedAt.get(key)
    if (t === undefined) return false
    if (this.now() - t >= this.coolMs) { this.openedAt.delete(key); this.fails.delete(key); return false } // try again
    return true
  }
  failure(key: string) {
    const n = this.now()
    const list = (this.fails.get(key) ?? []).filter((x) => n - x < this.windowMs)
    list.push(n)
    this.fails.set(key, list)
    if (list.length >= this.maxFails) this.openedAt.set(key, n)
  }
  success(key: string) { this.fails.delete(key) }
}

export interface FallbackEvent { alias: Alias; from: string; to: string | null; reason: string }
export interface GatewayOpts {
  models: ModelRow[]
  providers: Record<string, Provider>
  dataClass: DataClass // 'real' means only models approved for real data may be used
  timeoutMs: number
  breaker?: Breaker
  onFallback?: (e: FallbackEvent) => void // logged and alerted, so a silent switch cannot hide a quality drop
}
export interface GatewayResult {
  reply: ModelReply | null
  model: ModelRow | null
  fellBack: boolean
  degraded: boolean
  errors: string[]
  /** The same failures as `errors`, one object each (model, kind, the provider's own reason when it gave one), for errors.ts to classify. */
  failures: ModelFailure[]
}

export const modelKey = (m: ModelRow) => `${m.provider}:${m.model_id}`

/** The usable chain for an alias, in order. Rank 1 is allowed; every other rank must be approved by the golden set, even when it ends up first because rank 1 is switched off. */
export function chainFor(alias: Alias, models: ModelRow[], dataClass: DataClass): ModelRow[] {
  return models
    .filter((m) => m.alias === alias && m.status === 'active')
    .filter((m) => dataClass === 'synthetic' || m.data_class === 'real')
    .sort((a, b) => a.fallback_rank - b.fallback_rank)
    .filter((m) => m.fallback_rank === 1 || m.approved === true)
}

function withTimeout<T>(run: (s: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ctl = new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => { ctl.abort(); rej(new ProviderError('timeout')) }, ms)
  })
  return Promise.race([run(ctl.signal), timeout]).finally(() => clearTimeout(timer))
}

const kindOf = (e: unknown): ProviderError['kind'] => (e instanceof ProviderError ? e.kind : 'server')

export async function callModel(alias: Alias, req: ModelRequest, opts: GatewayOpts): Promise<GatewayResult> {
  const breaker = opts.breaker ?? new Breaker()
  const chain = chainFor(alias, opts.models, opts.dataClass)
  const errors: string[] = []
  const failures: ModelFailure[] = []
  let first: ModelRow | undefined
  for (let i = 0; i < chain.length; i++) {
    const m = chain[i]
    const key = modelKey(m)
    const provider = opts.providers[m.provider]
    if (!provider) { errors.push(`${key}: no provider`); failures.push({ model: key, kind: 'no provider' }); continue } // a row whose provider has no key is not a route at all, so it is neither tried nor counted as the primary
    first ??= m
    if (req.tools?.length && !m.supports_tools) { errors.push(`${key}: no tool support`); failures.push({ model: key, kind: 'no tool support' }); continue }
    if (breaker.isOpen(key)) { errors.push(`${key}: breaker open`); failures.push({ model: key, kind: 'breaker open' }); continue }
    let lastKind: ProviderError['kind'] | null = null
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const reply = await withTimeout((s) => provider(m, req, s), opts.timeoutMs)
        breaker.success(key)
        return { reply, model: m, fellBack: m !== first, degraded: false, errors, failures }
      } catch (e) {
        lastKind = kindOf(e)
        breaker.failure(key)
        const why = lastKind === 'client' && e instanceof ProviderError && e.message !== 'client' ? e.message : ''
        errors.push(`${key}: ${lastKind}${why ? ` ${why}` : ''}`)
        failures.push({ model: key, kind: lastKind, ...(why ? { message: why } : {}) })
        const retryable = lastKind === 'timeout' || lastKind === 'server' || lastKind === 'bad_output'
        if (!retryable || breaker.isOpen(key)) break // 429 and client errors move on at once
      }
    }
    const next = chain.slice(i + 1).find((c) => !breaker.isOpen(modelKey(c)))
    opts.onFallback?.({ alias, from: key, to: next ? modelKey(next) : null, reason: lastKind ?? 'unknown' })
  }
  return { reply: null, model: null, fellBack: false, degraded: true, errors, failures }
}
