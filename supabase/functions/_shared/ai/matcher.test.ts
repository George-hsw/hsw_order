import { describe, expect, it } from 'vitest'
import { USE_CASES } from './catalogue'
import { matchCapability, wordsOf } from './matcher'
import type { AgentRow } from './types'

const agent = (name: AgentRow['agent']): AgentRow => ({ agent: name, version: 1, status: 'active', allowed_roles: ['manager'], allowed_tools: Object.entries(USE_CASES).filter(([, u]) => u.agent === name).map(([t]) => t) } as unknown as AgentRow)
const pick = (q: string, a: AgentRow['agent']) => matchCapability(q, agent(a), () => true)?.tool ?? null

describe('the capability matcher chooses from the catalogue\'s own words, and only when there is a clear winner', () => {
  it('finds the lookup a question is about', () => {
    expect(pick('what labels are waiting to print', 'labels')).toBe('labels_waiting')
    expect(pick('which label types can I print', 'labels')).toBe('list_label_types')
  })
  it('says nothing when no tool is clearly the one: the caller asks instead', () => {
    expect(pick('hmm', 'sales')).toBeNull()
    expect(pick('tell me a joke about quotes', 'quotes')).toBeNull()
  })
  it('ignores filler words, and a word every tool of the agent shares', () => {
    expect(wordsOf('Could you please tell me what the labels are')).toEqual(['label'])
  })
  it('only considers tools it is allowed to use', () => {
    expect(matchCapability('what labels are waiting to print', agent('labels'), (t) => t !== 'labels_waiting')?.tool).not.toBe('labels_waiting')
  })
})
