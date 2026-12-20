# V10 planner modes: A, B and C

Selectable per request path by the `ai_settings` key `planner` (`A` | `B` | `C`); absent, the older `understand` switch decides (`on` = B, otherwise A). `HandlerDeps.planner` overrides it (tests, the eval harness: `PLANNER=A|B|C`). Safety, authorisation, evidence gating, freshness, cost stripping, confirmations and the audit are **one shared pipeline** (`orchestrator.ts` `execTool`, `checkPlan`, `gateEvidence`, the policy and the action proposals): the modes differ only in **how the request is read and which step is chosen**.

| | A: deterministic baseline | B: model-assisted understanding | C: structured semantic planning |
|---|---|---|---|
| Reads the request | rules (`extractConstraints`, `router`, `rulePlan`, `typedPlan`) | a model reads the conversation and picks tool names plus a rewritten question (`understand.ts`) | a model writes a **validated BusinessRequest** (`semantic.ts`); no tool names, no data |
| Who chooses the lookup | rules | the model (its tool is checked against the question's own constraints) | **code**: `compileRequest` resolves each objective to a typed operation the person's assistants have, builds arguments, compares plan to request |
| Compound objectives, dependencies | `splitObjectives` by words | words | the request's `objectives[]` and `dependsOn` |
| Unseen wording | only what the lexicon covers | as good as the model | as good as the model, but its output is a typed object that is rejected if it carries anything it was not given |
| Clarification | rules (one targeted question) | the model may ask | request `missing` / `ambiguity` → one question |
| Failure | says what is missing | falls back to rules | one bounded repair, then falls back to A, recorded as `fallback` in the trace |
| Model calls per request | 0 (planning) | 1 | 1 (+1 repair at most) |

No artificial difference was introduced: the three are not tuned against each other, and the mock model deliberately cannot make B or C differ (below).

## What is measured, and what is not

**Measured here (mock stand-in model, 198 blind turns, strict-2): all three modes pass 127 turns / 77 conversations, identically.** The mock repeats the question and chooses no tool, so mode B finds no steps and mode C finds no request; both fall back to A. That identical row is the honest result; it is **not** evidence that the modes are equal with a real model.

**Proven with a scripted model (e2e, real database, real RLS):**
* C reads a request the rules cannot ("ELF lines that are down to their last few, say under 5, whatever is on order"): the typed `stock_by_items` ran, with the `ELF` prefix and the limit in the evidence, and no other range appeared.
* C rejects a request that smuggles `storeId`/`roles`; after one repair it falls back to A, and the answer is for the person's own store only.
* C rejects a request that invents a code (`BRVQ`) or a period the person never gave; nothing it wrote runs.
* C turns a three-part request into a check, a draft and a reminder with dependencies; the reminder is never "prepared" when the draft it depends on was not; the closing status says so.
* A and B are unchanged when no planner is set (the semantic step is never called).

**Not measured (needs a real model; see `V10_LIVE_MODEL_RUNBOOK.md`):** understanding accuracy, tool choice, clarification quality, latency, tokens and cost for B and C, per model. `ai/eval/compare.sh` runs A, B and C over the same dataset and scorer; `ai/eval/bench.ts` builds the model x mode matrix and the comparison table.

## Recommendation
Keep A as the default and the fallback. Do not switch production to C on this evidence: the contract, validation and fallback are tested, but C has not met a real model. Run the runbook's local-model cell first (no spend), then one capped hosted cell, then decide.
