import { describe, expect, it } from 'vitest'
import { STYLE_RULE } from './chats'
import { CONVERSATION, conversationFrom } from './chats'
import { acceptRewrite } from './followup'
import { Breaker } from './gateway'
import { runChat } from './orchestrator'
import type { RunDeps, Tool } from './orchestrator'
import { RateLimiter } from './policy'
import type { AgentRow, ChatEvent, ChatMessage, ModelRow, Session } from './types'

const turn = (q: string, a: string, o: object = {}) => ({ q, a, agent: 'sales', held: false, ...o })

describe('what goes back to the model from a chat', () => {
  it('questions and answers in order, in their understood form; held-back and unanswered turns are left out', () => {
    const m = conversationFrom([turn('one?', 'A1'), turn('held?', 'bad', { held: true }), turn('this week?', 'A2', { s: 'how was my sales this week?' }), turn('none?', ''), 'junk', null])
    expect(m).toEqual([{ role: 'user', content: 'one?' }, { role: 'assistant', content: 'A1' }, { role: 'user', content: 'how was my sales this week?' }, { role: 'assistant', content: 'A2' }])
    expect(conversationFrom(undefined)).toEqual([])
  })
  it('personal details are removed again', () => {
    const text = JSON.stringify(conversationFrom([turn('call?', 'Ring 0412 345 678 or write to jo@example.com about card 4111 1111 1111 1111.')]))
    expect(text).not.toMatch(/0412|jo@example|4111/); expect(text).toContain('[removed]')
  })
  it('is bounded: the last few turns, short answers, the oldest dropped first', () => {
    const many = conversationFrom(Array.from({ length: 20 }, (_, i) => turn(`q${i}`, 'x'.repeat(5000))))
    expect(many.length).toBeLessThanOrEqual(CONVERSATION.turns * 2)
    expect(many.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(CONVERSATION.totalChars)
    expect(many[many.length - 2].content).toBe('q19')
    expect(many[many.length - 1].content).toHaveLength(CONVERSATION.answerChars)
  })
  it('a rewrite may carry an item code from an earlier answer, but no figure from it', () => {
    const answers = 'The items that moved were ZED100 and ABC204; sales were $9,876.'
    expect(acceptRewrite('Why is ABC204 down?', 'why is the second one down?', ['which items moved?'], [], answers)).toBe('Why is ABC204 down?')
    expect(acceptRewrite('Why were sales $9,876?', 'why?', ['which items moved?'], [], answers)).toBeNull()
    expect(acceptRewrite('Why is QQQ999 down?', 'why?', ['which items moved?'], [], answers)).toBeNull() // a code nobody mentioned
  })
})

describe('the model that writes the answer sees the conversation, and still cannot borrow its figures', () => {
  const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['s1'], storeId: 's1', admin: false }
  const tool: Tool = {
    def: { name: 'get_sales_report', params: {}, rowCap: 5, modelFields: ['units'] },
    spec: { name: 'get_sales_report', description: 's', parameters: {} }, freshness: 'sales',
    run: async () => ({ rows: [{ units: 10 }], as_of: new Date().toISOString(), row_count: 1 }),
  }
  const agent: AgentRow = { agent: 'sales', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['get_sales_report'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 5 } }
  const row = (alias: 'router-small' | 'chat-primary'): ModelRow => ({ alias, fallback_rank: 1, provider: 'p', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
  const past: ChatMessage[] = [{ role: 'user', content: 'how were sales?' }, { role: 'assistant', content: 'Sales were 777 units.' }]
  const run = async (answer: string, history: ChatMessage[]) => {
    const asked: ChatMessage[][] = []
    const provider = async (m: ModelRow, req: { messages: ChatMessage[] }) => {
      if (m.alias === 'router-small') return { content: '{"tool":"get_sales_report","args":{}}', toolCalls: [], tokensIn: 1, tokensOut: 1 }
      asked.push(req.messages); return { content: answer, toolCalls: [], tokensIn: 1, tokensOut: 1 }
    }
    const deps = {
      gateway: { models: [row('router-small'), row('chat-primary')], providers: { p: provider }, dataClass: 'synthetic', timeoutMs: 500, breaker: new Breaker() },
      agents: [agent], tools: { get_sales_report: tool }, prompt: () => 'sys', audit: () => {}, past: history,
      usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }), caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: [],
    } as unknown as RunDeps
    const events: ChatEvent[] = []; for await (const e of runChat('sales please', sess, deps)) events.push(e)
    return { events, asked, text: events.flatMap((e) => (e.type === 'token' ? [e.text] : [])).join(' ') }
  }
  it('instructions, then the earlier turns, then this question and its data', async () => {
    const r = await run('Sales were 10 units.', past)
    const m = r.asked[0]
    expect(m[0].role).toBe('system'); expect(m[0].content).toContain('<conversation>')
    expect(m.slice(1, 3)).toEqual(past)
    expect(m[3]).toEqual({ role: 'user', content: 'sales please' })
    expect(r.text).toContain('Sales were 10 units.')
  })
  it('an answer that repeats a figure from earlier in the chat, not in this data, is held back', async () => {
    const r = await run('Sales were 777 units.', past)
    expect(r.events.some((e) => e.type === 'guardrail_block' && e.layer === 'output')).toBe(true)
    expect(r.text).not.toContain('777')
  })
  it('a new chat sends no history and no conversation rule', async () => {
    const m = (await run('Sales were 10 units.', [])).asked[0]
    expect(m[0].content).toBe(`sys${STYLE_RULE}`); expect(m[1]).toEqual({ role: 'user', content: 'sales please' })
  })
})
