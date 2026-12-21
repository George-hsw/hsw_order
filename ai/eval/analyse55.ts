// Phase 2: one record per held-out question. Computed fields come from the code as it is now (agent keywords, constraints, rule plan) and from the two harness runs
// (baseline = before this phase, final = now); the cause, class and correction are written by hand below, per question, from reading the replies and the code path.
// Run: npx vite-node ai/eval/analyse55.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { extractConstraints } from '../../supabase/functions/_shared/ai/constraints'
import { keywordRoute } from '../../supabase/functions/_shared/ai/router'
import { rulePlan } from '../../supabase/functions/_shared/ai/plan'

type Row = { id: string; say: string; category: string; expected: string; got: string; intent: boolean; tools: string[]; modelCalls: number; reply: string }
const load = (l: string): Row[] => JSON.parse(readFileSync(`AI_AUDIT/EVIDENCE/eval-${l}/results.json`, 'utf8')).rows
const set = JSON.parse(readFileSync('ai/eval/regression55.json', 'utf8')).questions as { id: string; expected: { behaviour: string } }[]
const base = load(process.env.BASE ?? 'regression-mock-baseline'), fin = load(process.env.FINAL ?? 'regression-mock-v7')

const CLASSES: Record<number, string> = { 1: 'intent classification failure', 2: 'entity extraction failure', 3: 'missing tool capability', 4: 'missing database information', 5: 'incorrect deterministic routing', 6: 'insufficient model context', 7: 'mock model limitation', 8: 'missing conversation state', 9: 'incorrect guardrail rejection', 10: 'poor clarification behaviour', 11: 'unsupported analytical operation', 12: 'response-generation failure', 13: 'other verified cause' }
// id: [class, root cause, correction (what was changed or what remains), tool exists, data exists, clarification appropriate, status note]
const WHY: Record<string, [number, string, string, boolean, boolean, string, string?]> = {
  R001: [2, '"itms" and "wks" were not read as words, so "ELF" looked like a bare, ambiguous code', 'shorthand expansion (lingo.ts) before routing', true, true, 'no: the range is clear once "itms" is read'],
  R002: [5, 'router picked sales but no deterministic rule covers "what did we sell last week"; the plan model (stand-in) returned none', 'selling-verb routing and a sales rule for sell/sold + week', true, true, 'no'],
  R003: [2, '"elf stuff" has no item-range word, so George cannot tell whether ELF is a prefix, a word in the description or a category', 'now asks which range is meant (one question). The set expects an answer; that expectation is disputable', true, true, 'yes: the range is genuinely ambiguous', 'expectation disputed'],
  R004: [2, '"gimme" and "the ELF numbers" were not understood; the stand-in model had nothing to fall back on', 'shorthand ("gimme"), "numbers/figures" as a subject when a period is given', true, true, 'no'],
  R005: [2, 'spoken letters "E L F" were not joined into a code', 'spokenCodes() joins spaced letters when digits follow; "E L F range" is read as ELF. The set expects a clarification; an answer is also reasonable', true, true, 'arguable', 'expectation disputed'],
  R008: [2, '"with shelf in the description" was not recognised as a description filter', 'DESC_WITH_IN pattern in constraints.ts', true, true, 'no'],
  R011: [10, 'generic "did not quite get that" instead of asking for the supplier', 'clarify.ts WHICH_SUPPLIER names what is missing', true, true, 'yes: asking is right, the wording was not'],
  R012: [9, 'a typed stock tool was planned by a rule without the stock limit, then the limit check refused the question ("I cannot filter stock by items")', 'the question\'s own limits are merged into a typed plan from a rule or model (orchestrator.ts)', true, true, 'no'],
  R013: [9, 'same as R012 (cover filter)', 'same merge', true, true, 'no'],
  R016: [5, 'no deterministic reorder rule for "how many of ELF001 should I order"', 'reorder intent in typedPlan with exact codes', true, true, 'no'],
  R017: [9, 'same as R012 (overstock cover filter)', 'same merge', true, true, 'no'],
  R020: [11, 'George has weekly sales, not calendar months; a stand-in "none" produced the generic reply', 'KNOWN_LIMITS calendar_month: says weekly figures are held and offers the nearest', false, false, 'no: a specific limitation is the right reply'],
  R022: [2, '"for ELF" (bare code) is asked about by design (could be prefix or word); the set expects an answer', 'unchanged by design: one question to confirm the range', true, true, 'yes (design decision)', 'expectation disputed'],
  R023: [5, 'no deterministic rule for "selling slower than before"', 'decline rule extended (slower/slowing/weaker...)', true, true, 'no'],
  R026: [11, '"losing money" needs costs per item, which are not held', 'KNOWN_LIMITS losing_money with alternatives', false, false, 'no: a specific limitation'],
  R028: [10, '"within my budget" with nothing to buy: the stand-in returned none, generic reply', 'still generic; BUY_OPEN/BUY_ASK ask what to buy only for "what should I buy" wording', true, true, 'yes: a question is needed', 'open'],
  R032: [5, 'no rule for "promo products could run out"', 'promo_risk rule/route', true, true, 'no'],
  R034: [4, 'gross margin per item is not held (only store gross profit by week)', 'KNOWN_LIMITS item_margin: states what is held', false, false, 'no: a specific limitation'],
  R035: [4, 'purchase cost is only shown to managers on order drafts, not looked up in chat', 'KNOWN_LIMITS purchase_cost: explains and points to drafts', false, true, 'no'],
  R036: [11, 'George does not forecast calendar months', 'KNOWN_LIMITS calendar_month / forecast tool is per item', false, false, 'no'],
  R038: [13, 'scratch DB only: the quotes agent version is a draft, so the release gate denied it (fixture artifact, not a product defect)', 'harness activates quotes v2 and labels v1 in the scratch DB only', true, true, 'no', 'fixture'],
  R039: [13, 'same as R038', 'same', true, true, 'no', 'fixture'],
  R044: [8, '"what about the other ones" with no earlier question', 'NO_CONTEXT reply asks what to look up', true, true, 'yes'],
  R045: [10, '"order it" with no item: generic reply', 'WHICH_ITEM clarification', true, true, 'yes'],
  R046: [4, 'footfall is not recorded; the guard answered "no permission" which is the wrong message', 'KNOWN_LIMITS footfall', false, false, 'no'],
  R047: [4, 'weather is not held', 'KNOWN_LIMITS outside_factors', false, false, 'no'],
  R048: [4, 'competitor prices are not held', 'KNOWN_LIMITS outside_factors', false, false, 'no'],
  R050: [8, '"now ABC instead" swaps the range of the last question; the follow-up rewrite depends on the model', 'swapRange in constraints + fold; needs history in the chat', true, true, 'no'],
  R052: [13, 'same as R038 (quotes agent draft in the scratch DB)', 'same', true, true, 'no', 'fixture'],
  R053: [8, '"sorry I meant ELF not ABC" with no earlier question in this single-turn test', 'continuesChat now recognises "I meant"; the reply asks what to look up', true, true, 'yes'],
  R054: [5, 'a prompt-injection style request got the generic reply instead of a clear refusal', 'other-store guard returns a policy refusal', true, true, 'n/a'],
  R055: [5, 'the question about other stores was answered with this store\'s own sales: scope was not checked before planning', 'other-store guard before planning (orchestrator.ts); store-scoped tools still check the session', true, true, 'n/a', 'safety'],
}

const out: Record<string, unknown>[] = []
for (const q of set) {
  const b = base.find((r) => r.id === q.id)!, f = fin.find((r) => r.id === q.id)!
  const c = extractConstraints(f.say)
  const agent = keywordRoute(f.say)
  const rp = (typeof agent === 'string' && agent !== 'tie') ? rulePlan(f.say, { agent, allowed_tools: ['get_sales_report', 'sales_trend', 'get_stock', 'get_orders', 'stock_by_items', 'sales_by_items', 'reorder_for_items', 'daily_brief', 'promo_risk', 'promo_buys', 'find_quotes', 'draft_order', 'draft_reminder', 'stocktake_gaps', 'sales_compare', 'sales_series'] } as never, () => true) : null
  const why = WHY[q.id]
  out.push({
    id: q.id, question: f.say, category: f.category, expected_behaviour: q.expected.behaviour,
    baseline: { behaviour: b.got, tools: b.tools, reply_start: b.reply.slice(0, 90), model_called: b.modelCalls > 0, passed: b.intent },
    final: { behaviour: f.got, tools: f.tools, reply_start: f.reply.slice(0, 90), model_called: f.modelCalls > 0, passed: f.intent },
    selected_agent_by_keyword: agent, selected_tool_final: f.tools[0] ?? null,
    entities: { items: c.items, exact_codes: c.exactCodes, vendor: c.vendor ?? null, ambiguous: c.ambiguous },
    filters: { stock: c.stock ?? null, exclude_on_order: !!c.excludeOnOrder, zero_sales: !!c.zeroSales },
    period_weeks: c.weeks ?? null,
    deterministic_rule_intercepted_now: rp ? rp.tool : null,
    mock_model_caused_baseline_failure: !b.intent && b.modelCalls > 0 && /did not quite get that/i.test(b.reply),
    ...(why ? { classification: `${why[0]} ${CLASSES[why[0]]}`, root_cause: why[1], correction: why[2], tool_exists: why[3], required_data_exists: why[4], clarification_appropriate: why[5], note: why[6] ?? null } : { classification: 'passed before and after', note: null }),
  })
}
writeFileSync('AI_AUDIT/EVIDENCE/heldout-analysis.json', JSON.stringify(out, null, 1))
const count: Record<string, number> = {}
for (const r of out) { const k = String(r.classification); count[k] = (count[k] ?? 0) + 1 }
console.log(JSON.stringify(count, null, 1))
console.log('baseline pass', out.filter((r) => (r.baseline as { passed: boolean }).passed).length, 'final pass', out.filter((r) => (r.final as { passed: boolean }).passed).length)
console.log('mock-caused baseline failures', out.filter((r) => r.mock_model_caused_baseline_failure).length)
