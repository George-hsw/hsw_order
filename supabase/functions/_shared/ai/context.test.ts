import { describe, expect, it, vi } from 'vitest'
import { TurnRecorder, lastAgentFrom, memoryFrom } from './chats'
import { joinPeriod, looksLikeFollowUp } from './followup'
import { WELCOME, checkInput } from './guards'
import { route } from './router'

const gw = (reply: string) => { const model = vi.fn(async () => ({ content: reply, toolCalls: [], tokensIn: 1, tokensOut: 1 })); return { model, opts: { models: [{ alias: 'router-small' as const, fallback_rank: 1, provider: 'p', model_id: 'm', data_class: 'synthetic' as const, supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active' as const, approved: true }], providers: { p: model }, dataClass: 'synthetic' as const, timeoutMs: 100 } } }
const answered = (q: string, agent: string, s?: string) => ({ q, a: 'x', agent, held: false, ...(s ? { s } : {}) })

describe('a conversation stays on its topic until the person changes it', () => {
  it('a follow-up the words cannot place stays with the last agent, with no model call and ahead of the screen', async () => {
    const g = gw('{"agent":"planner"}')
    for (const q of ['why?', 'and the week before?', 'show me a graph', 'compare them', 'more details']) {
      expect(looksLikeFollowUp(q), q).toBe(true)
      expect(await route(q, g.opts, 'quotes', 'sales'), q).toEqual({ agent: 'sales', by: 'chat' })
    }
    expect(g.model).not.toHaveBeenCalled()
  })
  it('naming another topic changes the subject', async () => {
    expect(await route('what is low on stock?', gw('').opts, null, 'sales')).toEqual({ agent: 'orders', by: 'keyword' })
    expect(await route('my reminders', gw('').opts, null, 'sales')).toEqual({ agent: 'planner', by: 'keyword' })
  })
  it('an unrelated question that is not a follow-up is not forced onto the old topic', async () => {
    expect(looksLikeFollowUp('what is the weather in Sydney tomorrow morning')).toBe(false) // so no last agent is passed
    expect((await route('what is the weather in Sydney tomorrow morning', gw('{"agent":"none"}').opts, null, null)).agent).toBeNull()
  })
  it('the chat remembers who answered last and the understood form of a follow-up, so a long chain keeps its subject', () => {
    const turns = [answered('What are my reminders?', 'planner'), answered('how was my sales ?', 'sales'), answered('this week?', 'sales', 'how was my sales this week?'), answered('last week?', 'sales', 'how was my sales last week?'), answered('this month?', 'sales', 'how was my sales this month?')]
    expect(lastAgentFrom(turns)).toBe('sales')
    expect(joinPeriod('last month?', memoryFrom(turns))).toBe('how was my sales last month?')
    expect(lastAgentFrom([])).toBe(''); expect(lastAgentFrom([{ ...answered('x', 'sales'), held: true }])).toBe('')
  })
  it('records the understood question beside the words typed', () => {
    const r = new TurnRecorder(() => 'T'); r.understood = 'how was my sales this week?'
    r.feed({ type: 'token', text: 'Fine.' })
    expect(r.turn('this week?', false)).toMatchObject({ q: 'this week?', s: 'how was my sales this week?' })
  })
  it('a thank-you gets a short reply, not the last lookup again', () => {
    for (const q of ['thanks', 'Thank you George!', 'great, thanks', 'perfect']) expect(checkInput(q)).toMatchObject({ ok: false, reason: WELCOME })
    expect(checkInput('thanks, now show me stock').ok).toBe(true)
  })
})
