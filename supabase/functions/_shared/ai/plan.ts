// The decision step. Which tool, with what parameters? Decided from the question alone (no data), by rules first and a small, fast model
// second. A plan lets the code fetch the data directly, then either narrate it from a template (no cloud call at all) or make one
// cloud call over the minimised data, instead of a slow back-and-forth.
import { callModel } from './gateway.ts'
import type { GatewayOpts } from './gateway.ts'
import type { AgentName, AgentRow } from './types.ts'

export interface Plan { tool: string; args: Record<string, unknown>; narrate: 'template' | 'model'; by: 'rule' | 'model' }

const RULES: { agent: AgentName; re: RegExp; tool: string; args: Record<string, unknown> | ((q: string) => Record<string, unknown>) }[] = [
  // A draft order for one vendor: the vendor number is read from the question, never guessed. Without one the tool asks for it.
  { agent: 'orders', re: /\b(draft|prepare|create|make|build|suggest|put together)\b.*\border\b|\border\b.*\b(for|from)\b.*\bvendor\b/i, tool: 'draft_order', args: (q) => { const m = q.match(/\bvendor\s*(?:no\.?|number|#|code)?\s*:?\s*([A-Za-z0-9-]{2,12})\b/i); return m ? { vendor_no: m[1] } : {} } },
  { agent: 'sales', re: /\b(last|previous) week\b.*\bsales?\b|\bsales?\b.*\b(last|previous) week\b/i, tool: 'get_sales_report', args: { week: 'latest' } },
  { agent: 'sales', re: /\bsales?\b.*\bthis week\b|\bthis week\b.*\bsales?\b/i, tool: 'get_sales_report', args: { week: 'latest' } },
  { agent: 'sales', re: /\baverage\b.*\bsales?\b|\bsales?\b.*\baverage\b/i, tool: 'avg_sales', args: {} },
  { agent: 'orders', re: /\bshipped\b/i, tool: 'get_orders', args: { status: 'ordered' } },
  { agent: 'orders', re: /\b(stock|on hand)\b/i, tool: 'get_stock', args: {} },
]

export function rulePlan(q: string, agent: AgentRow, hasTemplate: (tool: string) => boolean): Plan | null {
  const r = RULES.find((x) => x.agent === agent.agent && x.re.test(q) && agent.allowed_tools.includes(x.tool))
  return r ? { tool: r.tool, args: typeof r.args === 'function' ? r.args(q) : r.args, narrate: hasTemplate(r.tool) ? 'template' : 'model', by: 'rule' } : null
}

/** Small model plans from the question only. Its answer is validated: only this agent's own tools, only simple string/number parameters. */
export async function modelPlan(q: string, agent: AgentRow, gw: GatewayOpts, hasTemplate: (tool: string) => boolean): Promise<Plan | null> {
  const res = await callModel('router-small', {
    messages: [
      { role: 'system', content: `Choose one tool for the question. Tools: ${agent.allowed_tools.join(', ')}. Reply with JSON only: {"tool":"<name>","args":{}}. Use week "latest" or "previous", status "open", "copied", "ordered" or "received" when relevant (shipped means ordered). For check_space give width_mm, depth_mm and height_mm in millimetres (convert metres and centimetres) and items as "CODE:qty,CODE:qty". Add levels for the number of shelves in a shelf unit or cupboard, and uncertainty_pct only when the question says the size was measured from a photo. For find_items or the manuals give a short query. No other text.` },
      { role: 'user', content: q },
    ],
    maxTokens: 60,
  }, gw)
  if (!res.reply) return null
  const m = res.reply.content.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as { tool?: unknown; args?: unknown }
    if (typeof j.tool !== 'string' || !agent.allowed_tools.includes(j.tool)) return null
    const args: Record<string, unknown> = {}
    for (const [k, v] of Object.entries((j.args && typeof j.args === 'object' ? j.args : {}) as Record<string, unknown>)) if (typeof v === 'string' || typeof v === 'number') args[k] = v
    return { tool: j.tool, args, narrate: 'model', by: 'model' }
  } catch { return null }
}
