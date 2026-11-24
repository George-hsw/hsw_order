// The suggestion chips Alex shows. Built on the server from the person's role and the ACTIVE agents they may use, so the screen never decides
// what is offered. Each chip needs a tool the agent really has; a typed question or a tapped chip goes through the same policy check.
import { canUseAgent, canUseTool } from './policy.ts'
import type { AgentName, AgentRow, Session } from './types.ts'

/** prefill: the text goes into the box for the person to finish (it needs their numbers) instead of being sent at once. */
export interface Suggestion { id: string; label: string; question: string; agent: AgentName; prefill?: boolean }

interface Entry extends Suggestion { tool: string }

// Plain wording the rule planner already understands, so a tapped chip answers from a template with no model call where possible.
const CATALOGUE: Entry[] = [
  { id: 'sales-last-week', agent: 'sales', tool: 'get_sales_report', label: 'Sales last week', question: 'What were our sales last week?' },
  { id: 'sales-average', agent: 'sales', tool: 'avg_sales', label: 'Average weekly sales', question: 'What is our average weekly sales?' },
  { id: 'orders-shipped', agent: 'orders', tool: 'get_orders', label: 'Shipped orders', question: 'Which orders have shipped?' },
  { id: 'orders-stock', agent: 'orders', tool: 'get_stock', label: 'Stock on hand', question: 'How much stock do we have on hand?' },
  { id: 'space-fit', agent: 'space', tool: 'check_space', label: 'Will it fit?', question: 'Will these fit in a space 2400 wide, 600 deep and 1800 high: ITEMCODE:1?', prefill: true },
  { id: 'find-item', agent: 'orders', tool: 'find_items', label: 'Find an item', question: 'Find the item: ', prefill: true },
  { id: 'ops-procedure', agent: 'ops', tool: 'latest_manual', label: 'Find a procedure', question: 'What is the procedure for opening the store?' },
  { id: 'ops-updates', agent: 'ops', tool: 'latest_update', label: 'Latest updates', question: 'What are the latest updates?' },
  { id: 'analytics-flagged', agent: 'analytics', tool: 'flagged_logins', label: 'Flagged logins', question: 'Show flagged logins this week' },
]

/** Chips for this person: the agent is active and open to their role, and the tool is on that agent's list. At most `max`, spread across agents. */
export function suggestionsFor(agents: AgentRow[], s: Session, max = 8): Suggestion[] {
  const out: Suggestion[] = []
  for (const e of CATALOGUE) {
    const a = agents.find((x) => x.agent === e.agent)
    if (a && canUseAgent(a, s) && canUseTool(a, e.tool)) out.push({ id: e.id, label: e.label, question: e.question, agent: e.agent, ...(e.prefill ? { prefill: true } : {}) })
  }
  return out.slice(0, max)
}
