import { describe, expect, it } from 'vitest'
import { UNCERTAINTY_PCT, measureFromPhoto, parseMeasure } from './measure'
import type { ModelRow, Provider } from './types'

const reply = (o: Record<string, unknown>) => JSON.stringify({ subject: 'shelf opening', width_mm: 912, height_mm: 1804, depth_mm: 400, reference: 'a door', confidence: 'medium', ...o })

describe('parseMeasure: what the model says is checked, rounded and given an error by code', () => {
  it('reads a good reply, rounds to the nearest 10 mm and quotes the error for its confidence', () => {
    const r = parseMeasure(reply({}), 'openrouter:google/gemini-2.5-flash')
    expect(r).toMatchObject({ ok: true, result: { width_mm: 910, height_mm: 1800, depth_mm: 400, confidence: 'medium', uncertainty_pct: UNCERTAINTY_PCT.medium, reference: 'a door', model: 'openrouter:google/gemini-2.5-flash' } })
  })
  it.each([['high', 10], ['medium', 15], ['low', 30]] as const)('%s confidence is quoted as %i%%, whatever number the model might add', (c, pct) => {
    const r = parseMeasure(reply({ confidence: c, uncertainty_pct: 1, error_pct: 1 }))
    expect(r.ok && r.result.uncertainty_pct).toBe(pct)
  })
  it('finds the JSON inside fences or chatter, and accepts numbers written as "900 mm"', () => {
    const r = parseMeasure('Sure!\n```json\n' + reply({ width_mm: '900 mm', height_mm: '600' }) + '\n```')
    expect(r.ok && [r.result.width_mm, r.result.height_mm]).toEqual([900, 600])
  })
  it('no reference means low confidence and a plain warning, even if the model claimed to be sure', () => {
    for (const reference of ['none', 'None visible', '']) {
      const r = parseMeasure(reply({ reference, confidence: 'high' }))
      expect(r.ok && r.result).toMatchObject({ confidence: 'low', reference: 'none', uncertainty_pct: 30 }); expect(r.ok && r.result.warnings[0]).toMatch(/little in the photo/)
    }
  })
  it('every result says it is an estimate and to check with a tape', () => { const r = parseMeasure(reply({})); expect(r.ok && r.result.warnings.join(' ')).toMatch(/tape measure/) })
  it.each([
    ['text with no JSON', 'I think it is about a metre wide'], ['JSON that does not parse', '{width_mm: 900,'], ['a missing width', reply({ width_mm: undefined })], ['a size that is not a number', reply({ height_mm: 'tall' })],
    ['an impossible size (50 m)', reply({ width_mm: 50000 })], ['a tiny size (3 mm)', reply({ height_mm: 3 })], ['a negative size', reply({ width_mm: -900 })], ['NaN written as text', reply({ width_mm: 'NaN' })],
  ])('refuses %s with a plain message', (_n, text) => { const r = parseMeasure(text); expect(r.ok).toBe(false); expect(!r.ok && r.why).toMatch(/could not work out a size/) })
  it('an unusable depth is dropped rather than failing the whole measurement', () => { expect(parseMeasure(reply({ depth_mm: 99999 })).ok && (parseMeasure(reply({ depth_mm: 99999 })) as { result: { depth_mm: number | null } }).result.depth_mm).toBeNull() })
  it('what the model writes about the picture cannot smuggle markup into the screen', () => {
    const r = parseMeasure(reply({ subject: '<script>alert(1)</script>shelf', reference: '<img src=x onerror=1> a door' }))
    expect(r.ok && JSON.stringify(r.result)).not.toMatch(/[<>]/)
  })
})

describe('measureFromPhoto', () => {
  const spatial = (o: Partial<ModelRow>): ModelRow => ({ alias: 'spatial', fallback_rank: 1, provider: 'openrouter', model_id: 'google/gemini-2.5-flash', data_class: 'real', supports_tools: false, status: 'active', approved: true, ...o } as unknown as ModelRow)
  const gw = (models: ModelRow[], providers: Record<string, Provider>, dataClass: 'real' | 'synthetic' = 'real') => ({ models, providers, dataClass, timeoutMs: 1000 })
  it('sends the photo to the spatial model once and returns the checked result with the model that answered', async () => {
    let sent: unknown
    const providers: Record<string, Provider> = { openrouter: async (_m, req) => { sent = req; return { content: reply({}), toolCalls: [], tokensIn: 900, tokensOut: 60 } } }
    const r = await measureFromPhoto('data:image/jpeg;base64,AAAA', gw([spatial({})], providers))
    expect(r).toMatchObject({ ok: true, tokensIn: 900, tokensOut: 60, result: { width_mm: 910, model: 'openrouter:google/gemini-2.5-flash' } })
    expect((sent as { images: string[] }).images).toEqual(['data:image/jpeg;base64,AAAA'])
  })
  it('says plainly when no model is available, rather than inventing a size', async () => {
    const r = await measureFromPhoto('data:image/jpeg;base64,AAAA', gw([spatial({})], {}))
    expect(r).toEqual({ ok: false, why: 'Measuring is not available right now. Use a tape measure.' })
  })
  it('a photo of a real store never goes to a model that is not approved for real data', async () => {
    let called = 0
    const providers: Record<string, Provider> = { openrouter: async () => { called++; return { content: reply({}), toolCalls: [], tokensIn: 1, tokensOut: 1 } } }
    const r = await measureFromPhoto('data:image/jpeg;base64,AAAA', gw([spatial({ data_class: 'synthetic' })], providers))
    expect(r.ok).toBe(false); expect(called).toBe(0)
  })
})
