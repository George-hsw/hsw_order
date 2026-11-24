import { describe, expect, it } from 'vitest'
import { advance, FRAMES, statusFor } from './stream'

describe('statusFor', () => {
  it('tells the person what is happening, in plain words', () => {
    expect(statusFor({ type: 'start', traceId: 't', agent: 'sales' })).toBe('Working out what you need')
    expect(statusFor({ type: 'tool_start', tool: 'get_sales_report' })).toBe('Looking at your sales')
    expect(statusFor({ type: 'tool_start', tool: 'something_new' })).toBe('Looking at your data')
    expect(statusFor({ type: 'tool_end', tool: 'get_stock', result: { row_count: 1, as_of: null } })).toBe('Checking and writing the answer')
  })
  it('says nothing for events that change nothing they should see', () => {
    expect(statusFor({ type: 'start', traceId: 't' })).toBeNull()
    expect(statusFor({ type: 'token', text: 'x' })).toBeNull()
    expect(statusFor({ type: 'end', degraded: false, model: 'm' })).toBeNull()
  })
})

describe('advance', () => {
  const text = 'Sales last week were $50000.5 against $40000 the year before, which is up on last year.'
  it('always reaches the full text, and never goes backwards', () => {
    let shown = 0, frames = 0
    while (shown < text.length) { const next = advance(shown, text); expect(next).toBeGreaterThan(shown); shown = next; frames++ }
    expect(shown).toBe(text.length)
    expect(frames).toBeLessThanOrEqual(FRAMES(text.length) + 1)
  })
  it('stops on a word end, so half a word or half a figure is never shown', () => {
    let shown = 0
    while (shown < text.length) { shown = advance(shown, text); if (shown < text.length) expect(/\s/.test(text[shown - 1]) || /\s/.test(text[shown])).toBe(true) }
  })
  it('takes about a second at 60 frames a second for any length', () => {
    expect(FRAMES(10)).toBe(20); expect(FRAMES(100)).toBe(50); expect(FRAMES(5000)).toBe(70)
  })
  it('handles empty and already-complete text', () => {
    expect(advance(0, '')).toBe(0)
    expect(advance(5, 'hello')).toBe(5)
  })
})
