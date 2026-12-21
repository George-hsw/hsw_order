// LOCAL TESTING ONLY: the hard spending cap for trying George by hand against OpenRouter (ai/tests/ui/try-george.sh --cloud).
// Every request to a priced OpenRouter endpoint (chat, speech, transcription; retries and fallbacks are separate requests, so each is counted) is checked BEFORE it is sent:
// its worst-case cost, worked out from OpenRouter's live prices, is reserved in the one cumulative spending ledger (ai/eval/ledger.ts, shared with the evaluation runs), and the
// request is refused without being sent when that would go over what a person has authorised. After the reply the reservation is replaced by the real cost (OpenRouter's own
// figure where it reports one). A model with no live price is refused. A request that may have been charged but whose cost is unknown keeps its worst case. Free models cost $0.
import { LEDGER_PATH, load, remaining, save } from '../../eval/ledger'

export interface Price { prompt: number; completion: number } // US dollars per unit, as OpenRouter lists them (token for chat, character for speech, second for transcription)
export type Prices = Map<string, Price>
type Kind = 'chat' | 'speech' | 'transcription'
const ENDPOINTS: Record<string, Kind> = { '/api/v1/chat/completions': 'chat', '/api/v1/audio/speech': 'speech', '/api/v1/audio/transcriptions': 'transcription' }
/** Prices can differ between a model's providers; the worst case allows for that. */
export const MARGIN = 1.5
/** Output tokens assumed when a chat request sets no limit of its own. */
export const DEFAULT_MAX_OUT = 4000

export async function livePrices(fetchImpl: typeof fetch): Promise<Prices> {
  const r = await fetchImpl('https://openrouter.ai/api/v1/models?output_modalities=all')
  if (!r.ok) throw new Error(`OpenRouter price list unavailable (${r.status})`)
  const j = (await r.json()) as { data?: { id: string; pricing?: { prompt?: string; completion?: string } }[] }
  const out: Prices = new Map()
  for (const m of j.data ?? []) { const p = Number(m.pricing?.prompt), c = Number(m.pricing?.completion); if (Number.isFinite(p) && Number.isFinite(c) && p >= 0 && c >= 0) out.set(m.id, { prompt: p, completion: c }) }
  if (!out.size) throw new Error('OpenRouter price list was empty')
  return out
}

/** The most a request can cost, or null when the model has no live price (then it is not sent). */
export function worstCase(kind: Kind, body: Record<string, unknown>, prices: Prices): number | null {
  const p = prices.get(String(body.model ?? ''))
  if (!p) return null
  if (kind === 'chat') {
    const tokensIn = Math.ceil(JSON.stringify([body.messages ?? [], body.tools ?? []]).length / 2) // a token is about 4 characters; 2 errs high
    const out = Number(body.max_tokens ?? body.max_completion_tokens) || DEFAULT_MAX_OUT
    return (tokensIn * p.prompt + out * p.completion) * MARGIN
  }
  if (kind === 'speech') return String(body.input ?? '').length * p.prompt * MARGIN
  const b64 = String((body.input_audio as { data?: unknown } | undefined)?.data ?? '')
  const seconds = Math.max(1, (b64.length * 0.75) / 1000) // at least 8 kbit/s of audio, so the length is never underestimated
  return (seconds * p.prompt + 1000 * p.completion) * MARGIN
}

const refusal = (message: string) => new Response(JSON.stringify({ error: { message } }), { status: 402, headers: { 'content-type': 'application/json' } })

/** fetch, with the cap in front of every priced OpenRouter request. Anything else passes untouched. */
export function guardFetch(inner: typeof fetch, prices: Prices, opts: { file?: string; log?: (s: string) => void } = {}): typeof fetch {
  const file = opts.file ?? LEDGER_PATH, log = opts.log ?? ((s: string) => console.log(s))
  let n = 0
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const u = new URL(url)
    const kind = u.hostname === 'openrouter.ai' ? ENDPOINTS[u.pathname] : undefined
    if (!kind) return inner(input, init)
    let body: Record<string, unknown>
    try { body = JSON.parse(String(init?.body ?? '')) } catch { return refusal('local testing budget: request not understood, so not sent') }
    const model = String(body.model ?? '')
    const worst = worstCase(kind, body, prices)
    if (worst === null) { log(`spend: REFUSED ${kind} ${model}: no live OpenRouter price`); return refusal(`local testing budget: ${model} has no live OpenRouter price, so it is not used`) }
    const run = `try-george #${Date.now()}-${++n} ${kind} ${model}`
    if (worst > 0) {
      const l = load(file)
      if (worst > remaining(l)) { log(`spend: REFUSED ${kind} ${model}: needs up to $${worst.toFixed(5)}, $${remaining(l).toFixed(5)} left of $${l.authorisedUsd} authorised`); return refusal(`local testing budget reached: $${remaining(l).toFixed(4)} of $${l.authorisedUsd} left`) }
      l.entries.push({ at: new Date().toISOString(), run, reservedUsd: Math.ceil(worst * 1e6) / 1e6, spentUsd: null })
      save(l, file)
    }
    let res: Response
    try { res = await inner(input, init) } catch (e) { log(`spend: ${kind} ${model} failed before a reply; its worst case $${worst.toFixed(5)} stays counted`); throw e }
    let cost = 0
    if (!res.ok) log(`spend: ${kind} ${model} rejected: ${(await res.clone().text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`)
    if (res.ok) {
      if (kind === 'speech') cost = String(body.input ?? '').length * prices.get(model)!.prompt
      else { const j = (await res.clone().json().catch(() => null)) as { usage?: { cost?: unknown } } | null; cost = typeof j?.usage?.cost === 'number' && j.usage.cost >= 0 ? j.usage.cost : worst }
    }
    if (worst > 0) {
      const l = load(file); const e = l.entries.find((x) => x.run === run)
      if (e) { e.spentUsd = Math.ceil(cost * 1e6) / 1e6; save(l, file) } // the real figure, even above the reservation, so the ledger never under-counts
      log(`spend: ${kind} ${model} $${cost.toFixed(5)}${res.ok ? '' : ` (HTTP ${res.status}, not charged)`}; $${remaining(load(file)).toFixed(4)} left of $${l.authorisedUsd}`)
    }
    return res
  }) as typeof fetch
}
