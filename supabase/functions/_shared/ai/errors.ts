// One pattern for every failure the assistant can report. A failure is a JSON object with a category (what kind of thing went wrong, so it can be counted and acted on),
// a stable code (what exactly), the plain message the person sees, and whether trying again can help. The same object goes to the person's screen, the audit log and the traces,
// so "an error" means the same thing everywhere.
//
// A refusal is not a failure: the guardrails turn a request down on purpose (guardrail_block events, with a layer and a reason). A failure is something that should have worked and did not.
//
//   category    meaning                                                        who fixes it
//   input       the request itself was unusable (bad or missing parameter)     the person, by asking differently
//   permission  the person may not see or do that                              an admin, if it was wrong
//   tool        a data tool failed or timed out                               the data side (database, sync)
//   provider    the language model could not answer (down, slow, rate limit)   try again; the fallback chain already tried
//   config      the setup is wrong (no model route, policy no model can meet)  an admin, in the registry or the provider account
//   timeout     the whole question took too long                               ask a narrower question
//   internal    anything else; a bug                                           the developer, from the trace

export type ErrorCategory = 'input' | 'permission' | 'tool' | 'provider' | 'config' | 'timeout' | 'internal'

export interface AiError {
  category: ErrorCategory
  code: string
  /** What the person is told. Never contains data, a key, a stack or a provider's raw text. */
  message: string
  /** Whether asking the same thing again can reasonably work. */
  retryable: boolean
  /** For the audit log and traces only: where it happened and why. Never shown to the person. */
  detail?: Record<string, unknown>
}

const CATALOGUE = {
  tool_failed:          { category: 'tool',     retryable: true,  message: 'That data is unavailable right now. Try again in a moment.' },
  tool_timeout:         { category: 'timeout',  retryable: true,  message: 'That lookup took too long. Try a narrower question.' },
  question_timeout:     { category: 'timeout',  retryable: true,  message: 'That took too long. Try a narrower question.' },
  bad_parameter:        { category: 'input',    retryable: false, message: 'I could not use that request. Try asking in a different way.' },
  not_permitted:        { category: 'permission', retryable: false, message: 'You do not have permission to see that.' },
  model_unavailable:    { category: 'provider', retryable: true,  message: 'The assistant is unavailable right now. Try again in a moment.' },
  model_rate_limited:   { category: 'provider', retryable: true,  message: 'The assistant is busy right now. Try again in a moment.' },
  model_bad_output:     { category: 'provider', retryable: true,  message: 'The assistant gave an answer I could not use. Try again.' },
  no_model_route:       { category: 'config',   retryable: false, message: 'The assistant is not set up for this kind of question yet. An admin has been notified.' },
  provider_policy:      { category: 'config',   retryable: false, message: 'The assistant cannot answer this safely right now. An admin has been notified.' },
  provider_rejected:    { category: 'config',   retryable: false, message: 'The assistant is unavailable right now. An admin has been notified.' },
  bad_config:           { category: 'config',   retryable: false, message: 'Part of the assistant is not set up correctly. An admin has been notified.' },
  internal:             { category: 'internal', retryable: true,  message: 'Something went wrong. Please try again.' },
} as const satisfies Record<string, { category: ErrorCategory; retryable: boolean; message: string }>

export type ErrorCode = keyof typeof CATALOGUE

export function aiError(code: ErrorCode, detail?: Record<string, unknown>): AiError {
  const c = CATALOGUE[code]
  return { category: c.category, code, message: c.message, retryable: c.retryable, ...(detail ? { detail } : {}) }
}

/** One failed attempt at one model, as the gateway saw it. */
export interface ModelFailure { model: string; kind: string; message?: string }

/**
 * Why no model answered: the most telling failure wins. A refusal on data policy grounds, or any other 4xx the provider will repeat every time, is a configuration problem for an admin;
 * a rate limit and a server error are worth trying again; nothing tried at all means the registry has no route.
 */
export function providerError(failures: ModelFailure[]): AiError {
  const causes = failures.map((f) => ({ model: f.model, kind: f.kind, ...(f.message ? { message: f.message } : {}) }))
  if (!failures.length) return aiError('no_model_route', { causes })
  const policy = failures.find((f) => f.kind === 'client' && /data policy|zero data retention|data.collection/i.test(f.message ?? ''))
  if (policy) return aiError('provider_policy', { causes })
  if (failures.every((f) => f.kind === 'client')) return aiError('provider_rejected', { causes })
  if (failures.every((f) => f.kind === 'no provider' || f.kind === 'no tool support')) return aiError('no_model_route', { causes })
  if (failures.some((f) => f.kind === 'rate_limit')) return aiError('model_rate_limited', { causes })
  if (failures.every((f) => f.kind === 'bad_output')) return aiError('model_bad_output', { causes })
  return aiError('model_unavailable', { causes })
}

/** The error event the person's screen receives (message for display, the rest so the screen can act on it). */
export const errorEvent = (e: AiError) => ({ type: 'error' as const, message: e.message, category: e.category, code: e.code, retryable: e.retryable })

/** The structured part of an audit row's detail. The same shape every time. */
export const errorDetail = (e: AiError) => ({ error: { category: e.category, code: e.code, retryable: e.retryable, ...(e.detail ? { detail: e.detail } : {}) } })
