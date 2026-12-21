// A question George asked back stays open: a follow-up that does not answer it is told so (never answered store-wide), a yes settles it, a new topic drops it.
import { describe, expect, it } from 'vitest'
import { runChat } from './orchestrator'
import { RateLimiter } from './policy'
import type { Deps } from './orchestrator'
import type { AgentRow, ChatEvent, ModelRow, Session } from './types'
import type { WorkingState } from './workingState'
import { parseState } from './workingState'

const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['s'], storeId: 's', admin: false }
const model = (alias: ModelRow['alias']): ModelRow => ({ alias, fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
const sales: AgentRow = { agent: 'sales', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['sales_by_items', 'stock_by_items'], model_alias: 'chat-primary', prompt_version: '1.0.0', limits: { max_tool_calls: 4, deadline_s: 30, tool_timeout_s: 10 } }

async function turn(q: string, state?: WorkingState) {
  let saved: WorkingState | undefined
  const deps: Deps = {
    gateway: { models: [model('chat-primary'), model('router-small')], providers: { a: async () => ({ content: 'ok', toolCalls: [], tokensIn: 1, tokensOut: 1 }) }, dataClass: 'synthetic', timeoutMs: 500 },
    agents: [sales], tools: {}, prompt: () => 'sys', audit: () => {}, usage: () => ({ request: 0, userDay: 0, storeMonth: 0, globalMonth: 0 }),
    caps: { request: 4000, userDay: 1e6, storeMonth: 1e7, globalMonth: 1e8 }, rate: new RateLimiter(100), otherStores: [], state, onState: (w) => { saved = w },
  }
  const ev: ChatEvent[] = []
  for await (const e of runChat(q, sess, deps)) ev.push(e)
  return { text: ev.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join(' '), saved }
}

describe('an unanswered clarification stays open', () => {
  it('stores what was asked, re-asks for a follow-up that does not answer it, and drops it for a new topic', async () => {
    const first = await turn('elf sls 8 wk')
    expect(first.text).toMatch(/Do you mean items with a code starting with/)
    expect(first.saved?.pend).toMatchObject({ kind: 'range' })
    const stored = parseState(JSON.parse(JSON.stringify(first.saved)))! // survives the database round trip
    expect(stored.pend?.word.toLowerCase()).toBe('elf')

    for (const follow of ['o/h?', 'any on po', 'and how much stock?']) {
      const r = await turn(follow, stored)
      expect(r.text).toMatch(/still need to know which range/)
      expect(r.text).not.toMatch(/\$\d/) // no figure for a guessed or store-wide range
      expect(r.saved?.pend).toBeTruthy() // still open
    }
    const other = await turn('remind me tomorrow at 9 to call Pat', stored)
    expect(other.text).not.toMatch(/still need to know which range/)
  })
  it('a yes settles it: the original question runs with the choice written in', async () => {
    const first = await turn('elf sls 8 wk')
    const stored = parseState(JSON.parse(JSON.stringify(first.saved)))!
    const r = await turn('yes the code', stored)
    expect(r.text).not.toMatch(/still need to know which range|Do you mean items with a code/)
  })
  it('naming its own range moves on and does not re-ask', async () => {
    const first = await turn('elf sls 8 wk')
    const stored = parseState(JSON.parse(JSON.stringify(first.saved)))!
    const r = await turn('stock of items starting with XYZ', stored)
    expect(r.text).not.toMatch(/still need to know which range/)
  })
  it('the stored field is validated: a malformed pending clarification is dropped', () => {
    const w = parseState({ v: 1, c: { items: [] }, at: new Date().toISOString(), pend: { kind: 'range', word: 'x'.repeat(100), q: 'q' } })
    expect(w?.pend).toBeUndefined()
  })
  it('a range of its own settles it: the code replaces the unclear word and the rest of the question is kept', async () => {
    const first = await turn('which store sold more ELF in the last 8 weeks')
    expect(first.saved?.pend?.word).toBe('ELF')
    const stored = parseState(JSON.parse(JSON.stringify(first.saved)))!
    const r = await turn('just ELF001, both stores', stored)
    expect(r.text).not.toMatch(/Do you mean items with a code starting with|still need to know which range/) // it went on to be answered
    expect(r.saved?.pend).toBeFalsy()
  })
})
