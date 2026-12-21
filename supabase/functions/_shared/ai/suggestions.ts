// The suggestion chips George shows. Built on the server from the person's role and the ACTIVE agents they may use, so the screen never decides
// what is offered. Each chip needs a tool the agent really has; a typed question or a tapped chip goes through the same policy check.
import { canUseAgent, canUseTool } from './policy.ts'
import type { AgentName, AgentRow, Session } from './types.ts'

/** prefill: the text goes into the box for the person to finish (it needs their numbers) instead of being sent at once. */
export interface Suggestion { id: string; label: string; question: string; agent: AgentName; prefill?: boolean }

interface Entry extends Suggestion { tool: string }

// Plain wording the rule planner already understands, so a tapped chip answers from a template with no model call where possible.
// A chip may only offer what the app really holds, in the app's own words (an order is open, copied, ordered or received: nothing is "shipped"). suggestions.test.ts holds each one to its tool.
const CATALOGUE: Entry[] = [
  { id: 'sales-last-week', agent: 'sales', tool: 'get_sales_report', label: 'Sales last week', question: 'What were our sales last week?' },
  { id: 'sales-average', agent: 'sales', tool: 'avg_sales', label: 'Average weekly sales', question: 'What is our average weekly sales?' },
  { id: 'sales-compare', agent: 'sales', tool: 'compare_weeks', label: 'Compare sales', question: 'Compare our sales last week with the week before and last year' },
  { id: 'sales-trend', agent: 'sales', tool: 'sales_trend', label: 'Sales trend', question: 'What is the trend in our sales over the last 8 weeks?' },
  { id: 'sales-outlook', agent: 'sales', tool: 'sales_outlook', label: 'Next 13 weeks', question: 'What is our sales outlook for the next 13 weeks?' },
  { id: 'item-outlook', agent: 'sales', tool: 'item_outlook', label: 'Will an item last?', question: 'What is the outlook for item ', prefill: true },
  { id: 'sales-movers', agent: 'sales', tool: 'item_movers', label: 'Items that moved', question: 'Which items moved the most compared with the week before?' },
  { id: 'quotes-open', agent: 'quotes', tool: 'quote_summary', label: 'Quotes and invoices', question: 'Give me a summary of our quotes and invoices' },
  { id: 'quotes-overdue', agent: 'quotes', tool: 'find_quotes', label: 'Overdue invoices', question: 'Which invoices are overdue?' },
  { id: 'quotes-lookup', agent: 'quotes', tool: 'get_quote', label: 'Look up a quote', question: 'What is the status of quote ', prefill: true },
  { id: 'planner-today', agent: 'planner', tool: 'daily_brief', label: 'What should I do today?', question: 'What should I do today?' },
  { id: 'planner-reminders', agent: 'planner', tool: 'my_reminders', label: 'My reminders', question: 'What are my reminders?' },
  { id: 'planner-remind', agent: 'planner', tool: 'draft_reminder', label: 'Remind me', question: 'Remind me to ', prefill: true },
  { id: 'labels-types', agent: 'labels', tool: 'list_label_types', label: 'Label types', question: 'What label types can I print?' },
  { id: 'labels-waiting', agent: 'labels', tool: 'labels_waiting', label: 'Labels to print', question: 'What labels are waiting to print?' },
  { id: 'orders-ordered', agent: 'orders', tool: 'get_orders', label: 'Orders placed', question: 'Which orders have been ordered in LS?' },
  { id: 'orders-promo', agent: 'orders', tool: 'promo_buys', label: 'Best promo buys', question: 'What are the best promo buys?' },
  { id: 'orders-stock', agent: 'orders', tool: 'get_stock', label: 'Lowest stock', question: 'Which items have the least stock on hand?' },
  { id: 'space-fit', agent: 'space', tool: 'check_space', label: 'Will it fit?', question: 'Will these fit in a space 2400 wide, 600 deep and 1800 high: ITEMCODE:1?', prefill: true },
  { id: 'find-item', agent: 'orders', tool: 'find_items', label: 'Find an item', question: 'Find the item: ', prefill: true },
  { id: 'ops-procedure', agent: 'ops', tool: 'latest_manual', label: 'Find a procedure', question: 'What is the procedure for opening the store?' },
  { id: 'ops-updates', agent: 'ops', tool: 'latest_update', label: 'Latest updates', question: 'What are the latest updates?' },
  { id: 'analytics-stores', agent: 'analytics', tool: 'analytics_by_store', label: 'Use by store', question: 'Which stores used the app most this week?' },
  { id: 'analytics-flagged', agent: 'analytics', tool: 'flagged_logins', label: 'Flagged logins', question: 'Show flagged logins this week' },
]

/** Chips for this person: the agent is active and open to their role, and the tool is on that agent's list. Taken in turns from each agent so one busy agent cannot crowd the others out, at most `max`. */
export function suggestionsFor(agents: AgentRow[], s: Session, max = 10, page?: AgentName | null): Suggestion[] {
  const byAgent = new Map<AgentName, Suggestion[]>()
  for (const e of CATALOGUE) {
    const a = agents.find((x) => x.agent === e.agent)
    if (a && canUseAgent(a, s) && canUseTool(a, e.tool)) byAgent.set(e.agent, [...(byAgent.get(e.agent) ?? []), { id: e.id, label: e.label, question: e.question, agent: e.agent, ...(e.prefill ? { prefill: true } : {}) }])
  }
  const out: Suggestion[] = []
  // On a screen that belongs to an agent, its own chips come first (up to four), so the suggestions fit what the person is doing.
  const own = page ? byAgent.get(page) ?? [] : []
  // On a screen that belongs to one agent (Quotes, Orders, Sales, Stocktake, Admin analytics) only that agent's questions are offered. The start screen
  // (the planner) is the one place that mixes every agent, with the day's plan first.
  if (page && page !== 'planner' && own.length > 0) return own.slice(0, max)
  out.push(...own.slice(0, 4))
  const lists = [...byAgent.entries()].map(([a, l]) => (a === page ? l.slice(4) : l))
  for (let round = 0; out.length < max && lists.some((l) => l.length > round); round++) for (const l of lists) if (l[round] && out.length < max) out.push(l[round])
  return out
}
