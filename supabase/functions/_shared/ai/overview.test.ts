// Open questions ("How are we doing?", "What needs my attention?") reach the day plan; a bare "what should I buy" asks what is meant. Nothing here names an item or a figure.
import { describe, expect, it } from 'vitest'
import { BUY_ASK, route } from './router'
import { rulePlan } from './plan'
import type { AgentRow } from './types'

const planner = { agent: 'planner', version: 2, status: 'active', allowed_roles: ['manager'], allowed_tools: ['daily_brief'], model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_ms: 20000 } } as unknown as AgentRow

const gw = { models: [], providers: {}, dataClass: 'synthetic' as const, timeoutMs: 50 }

describe('open questions', () => {
  it('go to the day plan when no screen says otherwise, and the screen still wins when it does', async () => {
    for (const q of ['How are we doing?', 'What should I be worried about today?', 'What needs my attention?', 'Anything I should know before I open the store?']) {
      expect(await route(q, gw), q).toMatchObject({ agent: 'planner' })
      expect(rulePlan(q, planner, () => false)?.tool, q).toBe('daily_brief')
    }
    expect(await route('How are we doing?', gw, 'sales')).toEqual({ agent: 'sales', by: 'page' })
  })
  it('a bare buy request asks which kind of buying, and a request that names a promotion or amount does not', async () => {
    expect(await route('Which products should I buy?', gw)).toEqual({ agent: null, clarify: BUY_ASK })
    expect(await route('Prepare a recommendation within my budget.', gw)).toMatchObject({ agent: null, clarify: expect.any(String) })
    for (const q of ['Best promo buys with a budget of $1,500', 'Prepare a draft within a budget of $2,000']) expect(await route(q, gw), q).not.toEqual({ agent: null, clarify: BUY_ASK })
  })
})
