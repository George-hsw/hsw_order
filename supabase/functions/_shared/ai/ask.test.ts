// Questions really asked on the pilot (27 Nov 2026), several of them as the speech service heard them, and what each should get back.
import { describe, expect, it } from 'vitest'
import { CLARIFY, UNCLEAR, keywordRoute, route } from './router'
import { modelPlan, rulePlan } from './plan'
import { checkInput, GOODBYE } from './guards'
import type { GatewayOpts } from './gateway'
import type { AgentRow } from './types'

/** A gateway whose only model always replies with these words. */
const saying = (content: string): GatewayOpts => ({
  models: [{ alias: 'router-small', provider: 'p', model_id: 'm', fallback_rank: 1, status: 'active', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0 }],
  providers: { p: async () => ({ content, toolCalls: [], tokensIn: 1, tokensOut: 1 }) },
  dataClass: 'synthetic', timeoutMs: 500,
})
const agent = (name: AgentRow['agent'], tools: string[]) => ({ agent: name, allowed_tools: tools }) as AgentRow
const sales = agent('sales', ['get_sales_report', 'avg_sales', 'get_item_sales', 'compare_weeks', 'sales_trend', 'item_movers'])

describe('the question is answered, not something near it', () => {
  it.each(['what is the bestselling item trhis week', 'What is the best-selling item?', 'What is the mosty bsold item this week?', 'What are our top selling items?'])('"%s" is a sales question about best sellers', (q) => {
    expect(keywordRoute(q)).toBe('sales')
    expect(rulePlan(q, sales, () => true)?.tool).toBe('get_item_sales')
  })
  it.each(['What are my sales', 'how was my sales ?', 'What were our sales last week?'])('"%s" gets the latest week, not a trend', (q) => {
    expect(rulePlan(q, sales, () => true)?.tool).toBe('get_sales_report')
  })
  it('"sales over the last 8 weeks" still gets the trend', () => { expect(rulePlan('What are my sales over the last 8 weeks?', sales, () => true)?.tool).toBe('sales_trend') })

  it('a question that names nothing is not handed to orders just because an order screen is open', async () => {
    expect(await route('why does this save us', saying('{"agent":"none"}'), 'orders')).toEqual({ agent: null, clarify: UNCLEAR })
    expect(await route('which one is it', saying('{"agent":"sales"}'), 'orders')).toEqual({ agent: 'sales', by: 'model' })
  })
  it('asks what was meant in a sentence, and keeps the list for someone who asks what George can do', async () => {
    expect(UNCLEAR.length).toBeLessThan(160)
    expect(await route('what can you do?', saying(''), 'orders')).toEqual({ agent: null, clarify: CLARIFY })
  })
  it('the planner can say that no lookup answers the question', async () => {
    const orders = agent('orders', ['get_orders', 'get_stock'])
    expect(await modelPlan('why does this save us this week', orders, saying('{"tool":"none"}'), () => true)).toEqual({ tool: 'none', args: {}, narrate: 'template', by: 'model' })
  })
  it.each(['Bye.', 'bye george', 'Thanks, bye!', 'See you later'])('"%s" is a goodbye', (q) => { expect(checkInput(q)).toEqual({ ok: false, reason: GOODBYE }) })
  it('a question that only mentions buying or "bye" is still a question', () => { expect(checkInput('Which items did we buy?').ok).toBe(true) })
})
