import { describe, expect, it } from 'vitest'
import { checkAgents, checkModels, checkTools } from './config'

const model = (o: object = {}) => ({ alias: 'chat-primary', fallback_rank: 1, provider: 'openrouter', model_id: 'x/y', data_class: 'synthetic', supports_tools: true, cost_in_per_m: 0.1, cost_out_per_m: 0.5, status: 'active', approved: true, ...o })
const agent = (o: object = {}) => ({ agent: 'sales', version: 2, status: 'active', allowed_roles: ['manager'], allowed_tools: ['sales_trend'], model_alias: 'chat-primary', prompt_version: '1.2.0', limits: { max_tool_calls: 6, deadline_s: 30, tool_timeout_s: 10 }, ...o })
const fields = (p: { field: string }[]) => p.map((x) => x.field)

describe('configuration is checked before it is used', () => {
  it('good rows pass unchanged, and a database number written as text becomes a number', () => {
    const r = checkModels([model(), model({ fallback_rank: 2, cost_in_per_m: '0.05' })])
    expect(r.problems).toEqual([]); expect(r.rows.map((m) => m.cost_in_per_m)).toEqual([0.1, 0.05])
    expect(checkAgents([agent()]).rows).toHaveLength(1)
  })
  it('a bad model row is left out with the field and the reason; the others still run', () => {
    const r = checkModels([model(), model({ alias: 'chat', fallback_rank: 0 }), model({ model_id: 'a/b:free', data_class: 'real' }), model({ cost_out_per_m: -1 }), null])
    expect(r.rows).toHaveLength(1)
    expect(fields(r.problems)).toEqual(expect.arrayContaining(['alias', 'fallback_rank', 'data_class', 'cost_out_per_m']))
    expect(r.problems.every((p) => p.kind === 'model' && p.reason.length > 0)).toBe(true)
  })
  it('agent limits must be in range, roles and model alias known; an unknown tool is removed, not the agent', () => {
    const bad = checkAgents([agent({ limits: { max_tool_calls: 0, deadline_s: 999, tool_timeout_s: '10' } }), agent({ allowed_roles: ['owner'] }), agent({ model_alias: 'gpt' }), agent({ limits: null })])
    expect(bad.rows).toEqual([])
    expect(fields(bad.problems)).toEqual(expect.arrayContaining(['limits.max_tool_calls', 'limits.deadline_s', 'limits.tool_timeout_s', 'allowed_roles', 'model_alias', 'limits']))
    const some = checkAgents([agent({ allowed_tools: ['sales_trend', 'delete_all'] })], ['sales_trend'])
    expect(some.rows[0].allowed_tools).toEqual(['sales_trend']); expect(some.problems[0].reason).toContain('delete_all')
  })
  it('a tool whose model-facing schema disagrees with the code is reported', () => {
    const def = { name: 't', params: { n: { type: 'number' as const, required: true } }, rowCap: 1 }
    const spec = (parameters: Record<string, unknown>) => ({ name: 't', description: 'd', parameters })
    expect(checkTools({ t: { def, spec: spec({ type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }) } })).toEqual([])
    expect(fields(checkTools({ t: { def, spec: spec({ type: 'object', properties: { n: { type: 'string' }, x: { type: 'string' } } }) } })))
      .toEqual(expect.arrayContaining(['spec.parameters.n', 'spec.parameters.required', 'spec.parameters.x']))
  })
})
