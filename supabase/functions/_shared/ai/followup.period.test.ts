import { describe, expect, it, vi } from 'vitest'
import { joinPeriod, resolveFollowUp } from './followup'
import { keywordRoute } from './router'

const history = ['What should I do today?', 'What are my reminders?', 'how was my sales ?']

describe('a follow-up that is only a time continues the last question', () => {
  it('the live case: "this week?" after a sales question stays on sales', () => {
    expect(joinPeriod('this week?', history)).toBe('how was my sales this week?')
    expect(keywordRoute(joinPeriod('this week?', history)!)).toBe('sales')
  })
  it('replaces the old time instead of piling up, with the usual lead-ins', () => {
    expect(joinPeriod('and last month?', ['What were our sales last week?'])).toBe('What were our sales last month?')
    expect(joinPeriod('what about this month', ['Show sales for the last 8 weeks'])).toBe('Show sales this month?')
    expect(joinPeriod('and the week before?', ['What were our sales last week?'])).toBeNull() // relative to what was shown: the model's job
    expect(joinPeriod('yesterday?', ['What were our sales last week?', 'this month?'])).toBe('What were our sales yesterday?')
  })
  it('leaves anything more than a time to the usual rules', () => {
    expect(joinPeriod('and for stock this week?', history)).toBeNull()
    expect(joinPeriod('this week?', [])).toBeNull()
    expect(joinPeriod('why?', history)).toBeNull()
  })
  it('uses no model for it', async () => {
    const model = vi.fn()
    const r = await resolveFollowUp('this week?', history, [], { models: [], providers: { x: model }, dataClass: 'synthetic', timeoutMs: 100 })
    expect(r).toMatchObject({ text: 'how was my sales this week?', changed: true, tried: false, tokensIn: 0 })
    expect(model).not.toHaveBeenCalled()
  })
})
