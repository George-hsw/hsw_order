import { describe, expect, it } from 'vitest'
import { INTRODUCTION, NO_SHIPPING, checkInput } from './guards'
import { rulePlan } from './plan'
import { keywordRoute } from './router'
import { suggestionsFor } from './suggestions'
import type { AgentName, AgentRow, Session } from './types'

const TOOLS: Record<AgentName, string[]> = {
  sales: ['get_sales_report', 'avg_sales', 'get_item_sales', 'compare_weeks', 'sales_trend', 'item_movers', 'item_outlook', 'sales_outlook'],
  orders: ['get_orders', 'get_stock', 'find_items', 'draft_order'], quotes: ['quote_help', 'find_quotes', 'get_quote', 'quote_summary', 'check_quote_stock'],
  planner: ['daily_brief', 'my_reminders', 'draft_reminder'], labels: ['list_label_types', 'labels_waiting', 'label_help'],
  ops: ['latest_manual', 'latest_update'], analytics: ['analytics_by_store', 'flagged_logins'], space: ['check_space', 'find_items'],
}
const agents = Object.entries(TOOLS).map(([agent, allowed_tools]) => ({ agent, version: 1, status: 'active', allowed_roles: ['admin'], allowed_tools, model_alias: 'chat-primary', prompt_version: '1', limits: {} })) as unknown as AgentRow[]
const admin: Session = { userId: 'u', email: 'a@b.c', roles: ['admin'], storeIds: ['s'], storeId: 's', admin: true }
const all = (Object.keys(TOOLS) as AgentName[]).flatMap((page) => suggestionsFor(agents, admin, 20, page === 'planner' ? null : page))
const chips = [...new Map([...all, ...suggestionsFor(agents, admin, 60)].map((c) => [c.id, c])).values()]

describe('every suggestion George offers is something the app can really answer', () => {
  it('offers nothing the app does not have', () => {
    expect(chips.length).toBeGreaterThan(15)
    for (const c of chips) expect(`${c.label} ${c.question}`, c.id).not.toMatch(/ship|dispatch|deliver|courier|tracking/i)
  })
  it('each one passes the question check, goes to its own assistant, and where a rule answers it, to a tool that assistant has', () => {
    for (const c of chips.filter((x) => !x.prefill)) {
      expect(checkInput(c.question).ok, c.question).toBe(true)
      const routed = keywordRoute(c.question)
      if (routed && routed !== 'tie') expect(routed, c.question).toBe(c.agent)
      const plan = rulePlan(c.question, agents.find((a) => a.agent === c.agent)!, () => true)
      if (plan) expect(TOOLS[c.agent], c.question).toContain(plan.tool)
    }
  })
  it('the order and stock suggestions reach the order and stock lookups', () => {
    const orders = agents.find((a) => a.agent === 'orders')!
    expect(rulePlan('Which orders have been ordered in LS?', orders, () => true)).toMatchObject({ tool: 'get_orders', args: { status: 'ordered' } })
    expect(rulePlan('Which items have the least stock on hand?', orders, () => true)).toMatchObject({ tool: 'get_stock' })
  })
  it('asked about shipping anyway, George says the app does not track it; procedures about shipping still get through', () => {
    for (const q of ['Which orders have shipped?', 'Has my order been dispatched?', 'Can I get tracking for the order?']) expect(checkInput(q)).toMatchObject({ ok: false, reason: NO_SHIPPING })
    for (const q of ['What is the shipping procedure?', 'Which orders have been ordered in LS?', 'What is the delivery fee on quote 12?']) expect(checkInput(q).ok, q).toBe(true)
    expect(checkInput('who are you')).toMatchObject({ reason: INTRODUCTION })
  })
})
