// The structure every use case follows, held to the code: see catalogue.ts. New tool, or a question that went wrong: add it there and these cover it.
import { TYPED_AGENT, extractConstraints, typedPlan } from './constraints'
import { describe, expect, it } from 'vitest'
import { CANNOT_ANSWER, USE_CASES, saysItCannot } from './catalogue'
import { buildTools } from './tools'
import { ragTools } from './rag'
import { spaceTools } from './space'
import { keywordRoute } from './router'
import { modelPlan, rulePlan } from './plan'
import type { GatewayOpts } from './gateway'
import type { AgentRow } from './types'

const tools = { ...buildTools({} as never, {} as never), ...ragTools({} as never, {} as never), ...spaceTools({} as never) }
const agentFor = (name: AgentRow['agent']) => ({ agent: name, allowed_tools: Object.entries(USE_CASES).filter(([, u]) => u.agent === name).map(([t]) => t) }) as AgentRow
const examples = Object.entries(USE_CASES).flatMap(([tool, u]) => u.examples.map((q) => ({ q, tool, agent: u.agent })))

describe('the catalogue covers George exactly', () => {
  it('has an entry for every tool, and no entry without one', () => { expect(Object.keys(USE_CASES).sort()).toEqual(Object.keys(tools).sort()) })
  it('asks only for a detail the tool really takes', () => { for (const [name, u] of Object.entries(USE_CASES)) if (u.needs) expect(Object.keys(tools[name].def.params), name).toContain(u.needs.arg) })
})

describe('every example is understood by code alone', () => {
  it.each(examples)('"$q" -> $tool', ({ q, tool, agent }) => {
    // The typed tools are planned from the question's typed constraints (the orchestrator routes and plans them before any rule or model); the rest by keyword and rule.
    const typed = typedPlan(extractConstraints(q))
    if (tool in TYPED_AGENT && tool !== 'sales_by_items') { expect(typed?.tool).toBe(tool); expect(TYPED_AGENT[tool]).toBe(agent); return }
    expect(keywordRoute(q)).toBe(agent)
    expect(rulePlan(q, agentFor(agent), () => true)?.tool).toBe(tool)
  })
  it.each(['what is my least soild item this week?', 'What are my lowest performnig items', 'worst sellers'])('"%s" asks for the lowest sellers', (q) => {
    expect(rulePlan(q, agentFor('sales'), () => true)?.args).toEqual({ order: 'lowest' })
  })
})

describe('a question nothing answers', () => {
  it('the model that picks a tool is told what each one answers, and may say none', async () => {
    let system = ''
    const gw: GatewayOpts = {
      models: [{ alias: 'router-small', provider: 'p', model_id: 'm', fallback_rank: 1, status: 'active', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0, cost_out_per_m: 0 }],
      providers: { p: async (_m, req) => { system = req.messages[0].content; return { content: '{"tool":"none"}', toolCalls: [], tokensIn: 1, tokensOut: 1 } } }, dataClass: 'synthetic', timeoutMs: 500,
    }
    for (const a of ['sales', 'orders', 'quotes', 'planner', 'labels'] as const) {
      expect((await modelPlan('what colour is the sky', agentFor(a), gw, () => true))?.tool).toBe('none')
      for (const t of agentFor(a).allowed_tools) expect(system).toContain(USE_CASES[t].answers)
    }
  })
  it.each(["I can't answer that from the sales data.", 'I can’t answer that from the order data — the order list came back empty.', 'Sorry, I cannot see that.', 'I do not have that.', CANNOT_ANSWER])('"%s" is recognised as no answer', (t) => { expect(saysItCannot(t)).toBe(true) })
  it.each(['In week 21 you sold $32,084.66.', 'You have no stock orders like that right now.', 'Sales rose, though I cannot say why.'])('"%s" is an answer', (t) => { expect(saysItCannot(t)).toBe(false) })
})
