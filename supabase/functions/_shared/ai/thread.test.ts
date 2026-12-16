// Keeping the thread of a chat without a model: a few words that name no subject continue what was just said, a thank-you is answered as one,
// and a how-to about a screen goes to that screen. Found by replaying everyday chats through the word rules (2026-12-16).
import { describe, expect, it } from 'vitest'
import { memoryFrom } from './chats'
import { looksLikeFollowUp, resolveFollowUp } from './followup'
import type { GatewayOpts } from './gateway'
import { SMALL_TALK, WELCOME, keywordRoute, route } from './router'
import type { ModelRow, Provider } from './types'

const model = (alias: string): ModelRow => ({ alias, fallback_rank: 1, provider: 'a', model_id: 'm', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true })
const gw = (say: string, sent: string[] = []): GatewayOpts => {
  const provider: Provider = async (_m, req) => { sent.push(JSON.stringify(req.messages)); return { content: say, toolCalls: [], tokensIn: 1, tokensOut: 1 } }
  return { models: [model('router-small')], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 }
}

describe('a few words with no subject of their own continue the chat', () => {
  it.each(['how many left', 'price?', 'the big one', 'top 5', 'is any coming', 'are you sure', 'which ones have arrived', 'what is the total', 'just kitchen', 'how many did we sell last week'])('%s', (q) => {
    expect(looksLikeFollowUp(q)).toBe(true)
  })
  it.each(['thanks', 'ok thanks George', 'hi', 'what can you do?', 'sales last week', 'price of LTW6151', 'remind me to call Pat', 'which invoices are overdue', 'do we have any of the large blue storage tubs'])('not %s', (q) => {
    expect(looksLikeFollowUp(q)).toBe(false)
  })
  it('is rewritten with the earlier questions, and stays with whoever answered last', async () => {
    const sent: string[] = []
    const fu = await resolveFollowUp('how many left', ['how much stock of LTW6151'], [], gw('How many of LTW6151 are left in stock?', sent))
    expect(fu).toMatchObject({ changed: true, text: 'How many of LTW6151 are left in stock?' })
    expect(sent[0]).toContain('how much stock of LTW6151')
    expect(await route('the big one', gw('{"agent":"none"}'), null, 'orders')).toEqual({ agent: 'orders', by: 'chat' })
  })
  it('a first message is never a follow-up: nothing is sent to be rewritten against', async () => {
    const sent: string[] = []
    expect((await resolveFollowUp('how many left', [], [], gw('x', sent))).changed).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('a thank-you gets a reply, not a lookup', () => {
  it.each(['thanks', 'Thank you!', 'ok', 'great, thanks', 'cheers', 'ok thanks george', 'bye', 'that is all'])('%s', async (q) => {
    const sent: string[] = []
    expect(await route(q, gw('{"agent":"sales"}', sent), 'sales', 'sales')).toEqual({ agent: null, clarify: WELCOME })
    expect(sent).toEqual([]) // no model is asked
  })
  it.each(['thanks, and what about last week', 'ok order 12', 'great sales this week?', 'good morning what sold best'])('but not %s', (q) => { expect(SMALL_TALK.test(q)).toBe(false) })
  it('and is not remembered as a question, so the subject is kept', () => {
    const turn = (q: string) => ({ q, a: 'x', agent: '', level: '', held: false, photo: false, sources: [], at: '' })
    expect(memoryFrom([turn('how was my sales?'), turn('thanks'), turn('ok')])).toEqual(['how was my sales?'])
  })
})

describe('a how-to about a screen goes to that screen', () => {
  it('not to the store manuals, and not to a tie', () => {
    expect(keywordRoute('how do I add my own item')).toBe('labels')
    expect(keywordRoute('what are price updates')).toBe('labels')
    expect(keywordRoute('how do I add a customer reference')).toBe('quotes')
    expect(keywordRoute('where does the customer send the remittance')).toBe('quotes')
    expect(keywordRoute('how do I open the store')).toBe('ops')
  })
})

describe('notes reach the step that reads the message', () => {
  it('a code from a note may be used in the question; one from nowhere may not', async () => {
    const { understand } = await import('./understand')
    const agent = { agent: 'orders', version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: ['get_orders'], model_alias: 'chat-primary', prompt_version: '1', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 } } as never
    const run = async (notes: string[]) => {
      const sent: string[] = []
      const provider: Provider = async (_m, req) => { sent.push(JSON.stringify(req.messages)); return { content: '', toolCalls: [{ id: '1', name: 'get_orders', args: { question: 'What do I need to order from supplier ANAS001?' } }], tokensIn: 1, tokensOut: 1 } }
      const read = await understand('what do I need to order from my main supplier', {
        history: [], past: [], notes, otherStores: [], agents: [agent], paramsOf: () => ({}), specOf: () => ({ name: 'get_orders', description: 'orders', parameters: { type: 'object', properties: {} } }),
        screen: '', findItems: async () => [], gateway: { models: [model('chat-primary')], providers: { a: provider }, dataClass: 'synthetic', timeoutMs: 500 },
      })
      return { read, sent: sent.join(' ') }
    }
    const withNote = await run(['My main supplier is ANAS001'])
    expect(withNote.sent).toContain('My main supplier is ANAS001')
    expect(withNote.read).toMatchObject({ steps: [{ tool: 'get_orders', question: 'What do I need to order from supplier ANAS001?' }] })
    const without = await run([])
    expect(without.sent).not.toContain('<notes>What')
    expect(without.read).toBeNull() // a supplier number nobody gave: the question goes the older way instead
  })
})
