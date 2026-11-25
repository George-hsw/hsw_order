import { describe, expect, it } from 'vitest'
import { modelPlan } from './plan'
import type { AgentRow, ModelRow, ModelReply } from './types'

const agent = { agent: 'sales', version: 1, status: 'active', allowed_roles: [], allowed_tools: ['sales_trend', 'get_sales_report'], model_alias: 'chat-primary', prompt_version: '1', limits: {} } as unknown as AgentRow
const row = { alias: 'router-small', fallback_rank: 1, provider: 'fake', model_id: 'x', region: '', data_class: 'synthetic', supports_tools: false, cost_in_per_m: 0, cost_out_per_m: 0, status: 'active', approved: true } as unknown as ModelRow
const gw = (content: string) => { let seen = ''; return { seen: () => seen, opts: { models: [row], providers: { fake: async (_m: ModelRow, req: { messages: { content: string }[] }) => { seen = req.messages[0].content; return { content, toolCalls: [], tokensIn: 1, tokensOut: 1 } as ModelReply } }, dataClass: 'synthetic' as const, timeoutMs: 1000 } } }
const paramsOf = (t: string) => ({ sales_trend: { weeks: { type: 'number' } }, get_sales_report: { week: { type: 'string' } } } as Record<string, Record<string, { type?: string }>>)[t] ?? {}

describe('modelPlan', () => {
  it('drops arguments that belong to another tool, and tells the model which parameters each tool has', async () => {
    const g = gw('{"tool":"sales_trend","args":{"week":"latest","status":"open","weeks":8}}')
    const p = await modelPlan('summary of sales lately', agent, g.opts, () => false, paramsOf)
    expect(p).toMatchObject({ tool: 'sales_trend', args: { weeks: 8 } })
    expect(Object.keys(p!.args)).toEqual(['weeks'])
    expect(g.seen()).toContain('sales_trend(weeks)'); expect(g.seen()).toContain('get_sales_report(week)')
  })
  it('a number written as a word is dropped, and one written as text is converted', async () => {
    expect((await modelPlan('x', agent, gw('{"tool":"sales_trend","args":{"weeks":"recent"}}').opts, () => false, paramsOf))?.args).toEqual({})
    expect((await modelPlan('x', agent, gw('{"tool":"sales_trend","args":{"weeks":"8"}}').opts, () => false, paramsOf))?.args).toEqual({ weeks: 8 })
    expect((await modelPlan('x', agent, gw('{"tool":"get_sales_report","args":{"week":3}}').opts, () => false, paramsOf))?.args).toEqual({ week: '3' })
  })
  it('without the parameter lists it behaves as before', async () => {
    const p = await modelPlan('x', agent, gw('{"tool":"get_sales_report","args":{"week":"latest"}}').opts, () => false)
    expect(p?.args).toEqual({ week: 'latest' })
  })
  it('a tool the agent may not use is refused', async () => {
    expect(await modelPlan('x', agent, gw('{"tool":"delete_everything","args":{}}').opts, () => false, paramsOf)).toBeNull()
  })
})
