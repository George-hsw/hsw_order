import { describe, expect, it } from 'vitest'
import { agentForPage } from './page'

describe('agentForPage', () => {
  it('maps each screen to the agent that belongs to it', () => {
    expect(agentForPage('sales')).toBe('sales'); expect(agentForPage('docs')).toBe('quotes'); expect(agentForPage('order')).toBe('orders')
    expect(agentForPage('labels')).toBe('labels'); expect(agentForPage('multi')).toBe('labels'); expect(agentForPage('analytics')).toBe('analytics'); expect(agentForPage('home')).toBe('planner')
  })
  it('has no opinion about the admin lists or anything unknown', () => {
    for (const s of ['stores', 'users', '', 'nonsense', undefined]) expect(agentForPage(s as string | undefined)).toBeUndefined()
  })
  it('stock movement screens belong to Orders', () => {
    for (const s of ['transfers', 'closures', 'holds', 'count', 'counts', 'price']) expect(agentForPage(s)).toBe('orders')
    expect(agentForPage('home')).toBe('planner')
  })
})
