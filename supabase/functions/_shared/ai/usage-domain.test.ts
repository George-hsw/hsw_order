// "By store" is a grouping word shared by sales and application analytics: the SUBJECT decides the metric.
import { describe, expect, it } from 'vitest'
import { keywordRoute } from './router'
import { rulePlan } from './plan'
import type { AgentRow } from './types'
const AG = { agent: 'analytics', allowed_tools: ['analytics_by_store'] } as AgentRow
const SA = { agent: 'sales', allowed_tools: ['get_sales_report'] } as AgentRow

describe('app usage is not sales', () => {
  it.each(['how is George being used by store?', 'show me how often the team used George', 'app usage by store this month', 'which stores use the assistant most'])('%s -> analytics', (q) => {
    expect(keywordRoute(q)).toBe('analytics')
    expect(rulePlan(q, AG, () => true)?.tool).toBe('analytics_by_store')
  })
  it.each(['sales by store last week', 'which store sold the most', 'compare stores by sales'])('%s stays sales', (q) => {
    expect(keywordRoute(q)).toBe('sales')
    expect(rulePlan(q, SA, () => true)?.tool).toBe('get_sales_report')
  })
  it('the period follows the words', () => {
    expect(rulePlan('app usage by store this month', AG, () => true)?.args).toEqual({ days: 30 })
  })
})
