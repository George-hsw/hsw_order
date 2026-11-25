import { describe, expect, it } from 'vitest'
import { aiError, errorDetail, errorEvent, providerError } from './errors'

describe('one error pattern', () => {
  it('every error has a category, a stable code, a plain message and a retry flag, and its detail never reaches the person', () => {
    const e = aiError('tool_failed', { tool: 'get_stock', secret: 'x' })
    expect(e).toMatchObject({ category: 'tool', code: 'tool_failed', retryable: true })
    expect(JSON.stringify(errorEvent(e))).not.toContain('get_stock')
    expect(errorEvent(e)).toEqual({ type: 'error', message: e.message, category: 'tool', code: 'tool_failed', retryable: true })
    expect(errorDetail(e)).toEqual({ error: { category: 'tool', code: 'tool_failed', retryable: true, detail: { tool: 'get_stock', secret: 'x' } } })
  })
  it('a model refused on data-policy grounds is a configuration problem for an admin, not something to retry', () => {
    const e = providerError([{ model: 'openrouter:google/gemini-2.5-flash-lite', kind: 'client', message: '404 No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy' }])
    expect(e).toMatchObject({ category: 'config', code: 'provider_policy', retryable: false })
    expect(e.message).not.toMatch(/openrouter|gemini|404/i) // the person never sees a provider's raw text
  })
  it('no model tried at all means the registry has no route; a rate limit or an outage is worth trying again', () => {
    expect(providerError([])).toMatchObject({ category: 'config', code: 'no_model_route' })
    expect(providerError([{ model: 'a', kind: 'no provider' }])).toMatchObject({ code: 'no_model_route' })
    expect(providerError([{ model: 'a', kind: 'rate_limit' }, { model: 'b', kind: 'server' }])).toMatchObject({ category: 'provider', code: 'model_rate_limited', retryable: true })
    expect(providerError([{ model: 'a', kind: 'server', message: '503' }, { model: 'b', kind: 'timeout' }])).toMatchObject({ category: 'provider', code: 'model_unavailable', retryable: true })
    expect(providerError([{ model: 'a', kind: 'bad_output' }])).toMatchObject({ code: 'model_bad_output' })
  })
  it('any other repeated 4xx from every model is a rejected setup', () => {
    expect(providerError([{ model: 'a', kind: 'client', message: '400 bad request' }, { model: 'b', kind: 'client' }])).toMatchObject({ category: 'config', code: 'provider_rejected', retryable: false })
  })
})
