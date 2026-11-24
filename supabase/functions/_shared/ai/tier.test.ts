import { describe, expect, it } from 'vitest'
import { THINK_TOKENS, STANDARD_TOKENS, pickTier } from './tier'
import type { Alias } from './types'

const all = () => true
const none = (a: Alias) => a !== 'think'

describe('which model tier does the work', () => {
  it.each([
    'Why were sales down last week?', 'Compare this week to last week', 'What should I order first?', 'What should we do today?',
    'Any trend in garage shelving?', 'Recommend what to reorder', 'Explain the drop in the Geelong numbers', 'Which items should I prioritise',
  ])('sends "%s" to the thinking model', (q) => {
    const t = pickTier(q, all)
    expect(t.tier).toBe('think'); expect(t.alias).toBe('think'); expect(t.maxTokens).toBe(THINK_TOKENS)
  })
  it.each(['What were sales last week?', 'How many open orders do we have?', 'Is ABC123 in stock?', 'List low stock items'])('keeps "%s" on the standard model', (q) => {
    const t = pickTier(q, all)
    expect(t.tier).toBe('standard'); expect(t.alias).toBe('chat-primary'); expect(t.maxTokens).toBe(STANDARD_TOKENS)
  })
  it('falls back to standard when no thinking model is set up, and says why', () => {
    const t = pickTier('Why were sales down?', none)
    expect(t.tier).toBe('standard'); expect(t.why).toContain('no thinking model')
  })
  it('treats a very long question as one that needs reasoning', () => {
    expect(pickTier('x '.repeat(150), all).tier).toBe('think')
  })
  it('gives thinking more room than a plain answer, because thinking is paid for from the same budget', () => {
    expect(THINK_TOKENS).toBeGreaterThan(STANDARD_TOKENS)
  })
})
