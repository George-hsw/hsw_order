import { describe, expect, it } from 'vitest'
import { Breaker } from './gateway'
import { runChat } from './orchestrator'
import type { Deps } from './orchestrator'
import { RateLimiter } from './policy'
import { ragTools } from './rag'
import type { Db } from './tools'
import type { AgentRow, ChatEvent, ModelRow, Provider, Session } from './types'

const S: Session = { userId: 'u', email: 'a@b.c', roles: ['store'], storeIds: ['A'], storeId: 'A', admin: false }
const agent: AgentRow = { agent: 'ops', version: 1, status: 'active', allowed_roles: ['store'], allowed_tools: ['latest_manual', 'latest_update'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } }
const row = (alias: ModelRow['alias'], model_id: string): ModelRow => ({ alias, fallback_rank: 1, provider: 'fake', model_id, data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
const zero = () => Array.from({ length: 768 }, () => 0)

function setup(matches: unknown[], reply = 'The policy is 12 weeks of leave [1].') {
  const calls: string[] = []
  const provider: Provider = async (m, req) => {
    calls.push(m.model_id)
    if (m.model_id === 'router') return { content: '{"tool":"latest_manual","args":{"query":"parental leave"}}', toolCalls: [], tokensIn: 1, tokensOut: 1 }
    // The answering model: if it is ever reached with no evidence it would answer from memory. The test fails if that happens.
    return { content: reply, toolCalls: [], tokensIn: 1, tokensOut: 1 }
  }
  const db = { from: () => { throw new Error('no table access') }, rpc: () => Promise.resolve({ data: matches, error: null }) } as unknown as Db
  const d: Deps = {
    gateway: { models: [row('router-small', 'router'), row('chat-primary', 'answer')], providers: { fake: provider }, dataClass: 'synthetic', timeoutMs: 1000, breaker: new Breaker() },
    agents: [agent], tools: ragTools(db, async () => zero()), prompt: () => '', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }),
    caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: [],
  }
  return { d, calls }
}
const ask = async (d: Deps, q = 'What is the policy on parental leave?') => { const ev: ChatEvent[] = []; for await (const e of runChat(q, S, d)) ev.push(e); return ev }
const answer = (ev: ChatEvent[]) => ev.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join(' ')

describe('Ops agent when the manuals have nothing', () => {
  it('says so plainly, with no answering-model call, so it cannot answer from memory', async () => {
    const { d, calls } = setup([])
    const text = answer(await ask(d))
    expect(text).toContain('could not find that in the store manuals')
    expect(calls).toEqual(['router']) // only the small planning model ran
  })
  it('weak matches below the similarity floor count as nothing', async () => {
    const weak = [{ doc_title: 'Opening', version: '1', kind: 'manual', published_at: 'x', heading: 'Tills', body: 'Count the float.', similarity: 0.1, keyword_hit: false }]
    const { d, calls } = setup(weak)
    expect(answer(await ask(d))).toContain('could not find that in the store manuals')
    expect(calls).toEqual(['router'])
  })
  it('a keyword hit is kept even when the vector similarity is low (part numbers and codes)', async () => {
    const kw = [{ doc_title: 'Returns', version: '1', kind: 'manual', published_at: 'x', heading: 'Returns window', body: 'TAN040 can be returned within 30 days.', similarity: 0.1, keyword_hit: true }]
    const { d, calls } = setup(kw, 'TAN040 can be returned within 30 days [1].')
    const text = answer(await ask(d, 'What is the procedure for returning TAN040?'))
    expect(calls).toEqual(['router', 'answer'])
    expect(text).toBe('TAN040 can be returned within 30 days [1].')
  })
  it('with a good match the model answers, and an uncited answer is still refused', async () => {
    const good = [{ doc_title: 'Leave', version: '1', kind: 'manual', published_at: 'x', heading: 'Parental', body: 'Parental leave is 12 weeks.', similarity: 0.9, keyword_hit: true }]
    expect(answer(await ask(setup(good).d))).toBe('The policy is 12 weeks of leave [1].')
    expect(answer(await ask(setup(good, 'The policy is 12 weeks of leave.').d))).toContain('could not confirm') // no citation: replaced
  })
})
