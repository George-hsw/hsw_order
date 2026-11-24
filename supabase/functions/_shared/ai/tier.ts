// Which model does the work: the orchestrator's cost and speed decision, made in code from the question, before any model is called.
//  none      a lookup that code can word itself (a template): no model, no tokens, no cost. Decided by the plan, not here.
//  standard  writing up a lookup in words: chat-primary
//  think     questions that need reasoning over the data (why, compare, what should I do): the thinking model, with room to think
// A tier whose model is not set up falls back to standard, so a missing row never breaks an answer.
import type { Alias } from './types.ts'

export type Tier = 'standard' | 'think'
export interface TierChoice { tier: Tier; alias: Alias; maxTokens: number; why: string }

const THINK = /\b(why|how come|compare|comparison|versus|vs|trend|forecast|predict|recommend|suggest|should (i|we)|what (should|can) (i|we)|best|worst|improve|analy[sz]e|explain|reason|plan|prioriti[sz]e|which .* (first|most|least))\b/i
export const STANDARD_TOKENS = 800
export const THINK_TOKENS = 1800 // thinking is spent from the same budget as the answer

export function pickTier(question: string, has: (alias: Alias) => boolean): TierChoice {
  const wants = THINK.test(question) || question.length > 280
  if (wants && has('think')) return { tier: 'think', alias: 'think', maxTokens: THINK_TOKENS, why: 'the question asks for reasoning' }
  return { tier: 'standard', alias: 'chat-primary', maxTokens: STANDARD_TOKENS, why: wants ? 'no thinking model is set up' : 'a plain write-up of the data' }
}
