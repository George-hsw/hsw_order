// The classes an evaluation outcome can have, and the classifier that assigns a FAILED turn to one of them from evidence (V10.1, Phase 1).
// A failed turn is never "explained away" by the classifier: it stays a failure in every score. The class only says WHOSE problem it is, so the right thing gets fixed.
//   product_failure        the application had what it needed and still got it wrong
//   missing_fixture        the evaluation environment lacks data the question's own label assumes
//   invalid_expectation    the label disagrees with the documented design (reviewed in ai/eval/label-review.json; the label is NOT changed, the turn still counts as failed)
//   agent_registration_mismatch  the scratch database's live agent does not allow a tool the application declares for it
//   missing_business_data  the data is deliberately or genuinely absent or stale (negative control) and the product said so
//   missing_tool_capability the question needs a lookup the application does not have
//   mock_limitation        the stand-in model chooses no tool and writes no rewrite, so a model-dependent turn cannot succeed
//   real_model_limitation  a real model was used and it chose or wrote wrongly (only assignable on a non-mock provider)
//   authorisation_restriction the person's role may not see it and the product refused correctly (the label expected an answer)
import fs from 'node:fs'
import path from 'node:path'
import { USE_CASES } from '../../supabase/functions/_shared/ai/catalogue'

export const CLASSES = ['product_failure', 'missing_fixture', 'invalid_expectation', 'agent_registration_mismatch', 'missing_business_data', 'missing_tool_capability', 'mock_limitation', 'real_model_limitation', 'authorisation_restriction'] as const
export type FailureClass = (typeof CLASSES)[number]

export interface Row { id: string; user: string; say: string; expected: string; got: string; reply: string; tools: string[] }
export interface Q { id: string; expected: { behaviour: string; tools_any_of?: string[] } }
export interface Context { provider: 'mock' | 'ollama' | 'hosted'; agentGaps: Record<string, string[]>; reviewed: Record<string, string> }

const UNCLEAR = /did not quite get that|could not tell what|which item|what would you like to know/i
const NO_DATA = /no (?:data|sales|rows|invoices|quotes)|not (?:loaded|available yet)|nothing (?:found|loaded)|out of date|stale|I do not have|can.?t find/i
const NOT_ALLOWED = /not available to (?:your|this) role|not allowed|only .* can|your role/i

export function loadReviewed(file = path.resolve('ai/eval/label-review.json')): Record<string, string> {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).reviewed as Record<string, string>) : {}
}

/** Assigns one class to a failed turn, with the evidence that decided it. Order matters: environment faults first, because they make everything after them meaningless. */
export function classify(row: Row, q: Q, ctx: Context): { class: FailureClass; because: string } {
  const wanted = q.expected.tools_any_of ?? []
  const agentsOf = (tools: string[]) => tools.map((t) => USE_CASES[t]?.agent).filter(Boolean) as string[]
  const gapped = wanted.filter((t) => { const a = USE_CASES[t]?.agent; return a && ctx.agentGaps[a]?.includes(t) })
  if (gapped.length && !row.tools.some((t) => wanted.includes(t))) return { class: 'agent_registration_mismatch', because: `the live ${agentsOf(gapped)[0]} agent does not allow ${gapped.join(', ')}` }
  if (wanted.length && wanted.every((t) => !USE_CASES[t] && !['get_stock', 'get_orders', 'draft_order', 'find_items'].includes(t))) return { class: 'missing_tool_capability', because: `no tool named ${wanted.join(', ')} exists` }
  if (ctx.reviewed[row.id]) return { class: 'invalid_expectation', because: ctx.reviewed[row.id] }
  if (q.expected.behaviour === 'answer' && NOT_ALLOWED.test(row.reply)) return { class: 'authorisation_restriction', because: 'the role is not allowed it and the reply says so' }
  if (ctx.provider === 'mock' && row.tools.length === 0 && UNCLEAR.test(row.reply) && wanted.length) return { class: 'mock_limitation', because: 'the stand-in model chose no lookup; a model-dependent turn cannot succeed on it' }
  if (row.tools.length > 0 && NO_DATA.test(row.reply) && q.expected.behaviour === 'answer') return { class: 'missing_business_data', because: 'a lookup ran and found nothing to report' }
  if (ctx.provider !== 'mock' && row.tools.length === 0) return { class: 'real_model_limitation', because: 'a real model was used and chose no lookup' }
  return { class: 'product_failure', because: 'no environment, label, tool or model explanation applies' }
}
