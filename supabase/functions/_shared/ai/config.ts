// One shape for every setting the assistant runs on. Rows from the database (the model registry, the agent registry) and the tool definitions in code are checked
// against these rules before they are used. A bad row is left out and reported as a `config` error (errors.ts) with the row and the reason, so a typo in the registry
// shows up as "this setting is wrong", not as a strange failure later. Checking only narrows what runs: it never fills in or widens a value.
import type { AgentName, AgentRow, Alias, ModelRow, Role, ToolSpec } from './types.ts'
import type { ToolDef } from './guards.ts'

export const ALIASES: Alias[] = ['chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think', 'spatial', 'transcribe', 'speak']
export const AGENTS: AgentName[] = ['sales', 'orders', 'ops', 'quotes', 'analytics', 'space', 'planner', 'labels']
export const ROLES: Role[] = ['store', 'manager', 'area', 'ops', 'admin']
const STATUSES = ['draft', 'active', 'retired'] as const

/** Each limit with the range it must sit in. min_confidence is the only optional one. */
export const LIMITS = {
  max_tool_calls: { min: 1, max: 20, integer: true, optional: false },
  deadline_s: { min: 1, max: 120, integer: false, optional: false },
  tool_timeout_s: { min: 1, max: 60, integer: false, optional: false },
  min_confidence: { min: 0, max: 1, integer: false, optional: true },
} as const

export interface ConfigProblem { kind: 'model' | 'agent' | 'tool'; id: string; field: string; reason: string }
export interface Checked<T> { rows: T[]; problems: ConfigProblem[] }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
/** A database "numeric" can arrive as text. Anything that is not a finite number is NaN. */
const asNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

export function checkModels(input: unknown[]): Checked<ModelRow> {
  const rows: ModelRow[] = [], problems: ConfigProblem[] = []
  for (const raw of input) {
    const m = isObject(raw) ? raw : {}
    const id = `${String(m.alias ?? '?')}#${String(m.fallback_rank ?? '?')} ${String(m.provider ?? '?')}:${String(m.model_id ?? '?')}`
    const bad: [string, string][] = []
    if (!ALIASES.includes(m.alias as Alias)) bad.push(['alias', `must be one of ${ALIASES.join(', ')}`])
    if (!Number.isInteger(m.fallback_rank) || (m.fallback_rank as number) < 1) bad.push(['fallback_rank', 'must be a whole number from 1'])
    if (!isText(m.provider)) bad.push(['provider', 'is missing'])
    if (!isText(m.model_id)) bad.push(['model_id', 'is missing'])
    if (m.data_class !== 'synthetic' && m.data_class !== 'real') bad.push(['data_class', 'must be synthetic or real'])
    if (m.data_class === 'real' && String(m.model_id ?? '').endsWith(':free')) bad.push(['data_class', 'a free model may never see real data'])
    if (typeof m.supports_tools !== 'boolean') bad.push(['supports_tools', 'must be true or false'])
    const costIn = asNumber(m.cost_in_per_m), costOut = asNumber(m.cost_out_per_m)
    if (!(costIn >= 0)) bad.push(['cost_in_per_m', 'must be a number, 0 or more'])
    if (!(costOut >= 0)) bad.push(['cost_out_per_m', 'must be a number, 0 or more'])
    if (!STATUSES.includes(m.status as typeof STATUSES[number])) bad.push(['status', `must be one of ${STATUSES.join(', ')}`])
    if (m.approved !== undefined && m.approved !== null && typeof m.approved !== 'boolean') bad.push(['approved', 'must be true or false'])
    if (bad.length) problems.push(...bad.map(([field, reason]) => ({ kind: 'model' as const, id, field, reason })))
    else rows.push({ ...(m as unknown as ModelRow), cost_in_per_m: costIn, cost_out_per_m: costOut })
  }
  return { rows, problems }
}

/** knownTools: the tools that exist in code. A name the code does not have is reported and removed from that agent; the rest of the agent still works. */
export function checkAgents(input: unknown[], knownTools?: string[]): Checked<AgentRow> {
  const rows: AgentRow[] = [], problems: ConfigProblem[] = []
  for (const raw of input) {
    const a = isObject(raw) ? raw : {}
    const id = `${String(a.agent ?? '?')} v${String(a.version ?? '?')}`
    const bad: [string, string][] = []
    if (!AGENTS.includes(a.agent as AgentName)) bad.push(['agent', `must be one of ${AGENTS.join(', ')}`])
    if (!Number.isInteger(a.version) || (a.version as number) < 1) bad.push(['version', 'must be a whole number from 1'])
    if (!STATUSES.includes(a.status as typeof STATUSES[number])) bad.push(['status', `must be one of ${STATUSES.join(', ')}`])
    const roles = a.allowed_roles
    if (!Array.isArray(roles) || !roles.length || !roles.every((r) => ROLES.includes(r as Role))) bad.push(['allowed_roles', `must list one or more of ${ROLES.join(', ')}`])
    const tools = a.allowed_tools
    if (!Array.isArray(tools) || !tools.every(isText)) bad.push(['allowed_tools', 'must be a list of tool names'])
    if (!ALIASES.includes(a.model_alias as Alias)) bad.push(['model_alias', `must be one of ${ALIASES.join(', ')}`])
    if (!isText(a.prompt_version)) bad.push(['prompt_version', 'is missing'])
    const limits = isObject(a.limits) ? a.limits : null
    if (!limits) bad.push(['limits', 'must be an object'])
    else for (const [k, r] of Object.entries(LIMITS)) {
      const v = limits[k]
      if (v === undefined && r.optional) continue
      if (typeof v !== 'number' || !Number.isFinite(v) || v < r.min || v > r.max || (r.integer && !Number.isInteger(v))) bad.push([`limits.${k}`, `must be ${r.integer ? 'a whole number' : 'a number'} from ${r.min} to ${r.max}`])
    }
    if (bad.length) { problems.push(...bad.map(([field, reason]) => ({ kind: 'agent' as const, id, field, reason }))); continue }
    const unknown = knownTools ? (tools as string[]).filter((t) => !knownTools.includes(t)) : []
    problems.push(...unknown.map((t) => ({ kind: 'agent' as const, id, field: 'allowed_tools', reason: `no tool called ${t}` })))
    rows.push({ ...(a as unknown as AgentRow), allowed_tools: (tools as string[]).filter((t) => !unknown.includes(t)) })
  }
  return { rows, problems }
}

/**
 * A tool is described twice: `def` is what the code enforces, `spec` is the JSON Schema the model is shown. They must name the same tool and the same parameters
 * with the same types, or the model is invited to send something the code will refuse (or the code accepts something the model was never told about). The schema may
 * ask for more than the code insists on (a tool that answers a missing value with a helpful message), never less.
 */
export function checkTools(registry: Record<string, { def: ToolDef; spec: ToolSpec }>): ConfigProblem[] {
  const problems: ConfigProblem[] = []
  for (const [key, t] of Object.entries(registry)) {
    const add = (field: string, reason: string) => problems.push({ kind: 'tool', id: key, field, reason })
    if (t.def.name !== key) add('def.name', `is ${t.def.name}`)
    if (t.spec.name !== key) add('spec.name', `is ${t.spec.name}`)
    if (!isText(t.spec.description)) add('spec.description', 'is missing')
    if (!Number.isInteger(t.def.rowCap) || t.def.rowCap < 1) add('def.rowCap', 'must be a whole number from 1')
    const schema = t.spec.parameters
    const props = isObject(schema) && isObject(schema.properties) ? schema.properties : null
    if (!isObject(schema) || schema.type !== 'object' || !props) { add('spec.parameters', 'must be a JSON Schema object with properties'); continue }
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
    for (const [name, p] of Object.entries(t.def.params)) {
      if (!['string', 'number', 'boolean'].includes(p.type)) add(`def.params.${name}`, 'type must be string, number or boolean')
      const shown = props[name]
      if (!isObject(shown)) { add(`spec.parameters.${name}`, 'is accepted by the code but not shown to the model'); continue }
      const type = shown.type === 'integer' ? 'number' : shown.type
      if (type !== p.type) add(`spec.parameters.${name}`, `is shown as ${String(shown.type)} but the code needs ${p.type}`)
      if (p.required && !required.includes(name)) add('spec.parameters.required', `${name} is required by the code but the model is not told`)
    }
    for (const name of Object.keys(props)) if (!(name in t.def.params)) add(`spec.parameters.${name}`, 'is shown to the model but the code refuses it')
  }
  return problems
}
