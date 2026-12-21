# V9 – which George capabilities need a real model, and which do not

Status of evidence: everything below was run with the mock stand-in model or with no model at all, on the disposable database. **Nothing here has been run against a live hosted or local LLM in this pass. Marked UNVERIFIED where it matters.** No paid provider was called.

## Works with no model (code only; verified by unit tests and the disposable-database end-to-end suite)
| Capability | Where | Evidence |
|---|---|---|
| Typed planning for item-range sales, stock, reorder, trend, compare, with period, stock limits, on-order exclusion, grouping | `constraints.ts` (`extractConstraints`, `typedPlan`, `checkPlan`) | `constraints*.test.ts`, rebuild e2e (73) |
| Active-selection follow-ups (a period, a limit, an exclusion, or a measure on its own: "o/h?", "any on po", "cover?") | `foldConstraints`, `metrics.ts` (data catalogue) | `metrics.test.ts`, e2e "a measure on its own keeps the selection in force" |
| Ambiguity: an unconsumed capitalised word is asked about, never dropped; the open question is remembered | `constraints.ts`, `orchestrator.ts` pending block | `pending-clarification.test.ts`, e2e |
| Multi-store comparison keeping every constraint, per authorised store, ranked in code | store fan-out in `orchestrator.ts` | e2e (Alpha $2,400 vs Bravo $50,000; a one-store manager is never answered business-wide) |
| Compound requests: objectives, kinds, dependencies, per-objective outcome, closing status; a dependent step is withheld, in words, when its prerequisite was not prepared | `objectives.ts`, `runObjectives` | `objectives.test.ts` (9), planner-tools test, e2e three-step request |
| Empty or failed narration never ends blank: verified code-written summary of the approved figures, or an honest "nothing recorded" | `generic.ts`, orchestrator | `generic.test.ts`, handler tests, e2e |
| Distinct outcomes: no history / not stocked / too few weeks (outlook); no manual passage; access denied; tool failure | `tools.ts` `note`, `rag.ts` `whenEmpty`, `errors.ts` | `outlook-tools.test.ts`, `rag.test.ts` |
| Permissions, RLS, cost stripping, evidence gate, output guard, confirmation before any save | handler, policy, guards, database | rebuild e2e + SQL suites |

## Needs a real model (UNVERIFIED in this pass)
| Capability | Why | What the code does without one |
|---|---|---|
| Understanding a request that matches none of the typed shapes (new phrasing, new metric words, several unrelated asks) | rules and the metric catalogue cover only named shapes | falls to "I did not quite get that" or a clarification; never a guessed answer |
| The model-first "understand" step (`UNDERSTAND=on`) | rewrites the message into a structured request | with the mock stand-in it repeats the question, so on/off score identically (117/198 turns strict-2 in both, 2026-12-17 run) – it measures plumbing, not understanding |
| Narration of insights, caveats and reasoning in natural prose | model writes it; code only checks figures against the tool results | code-written template or generic summary of the same figures |
| Re-ranking manual passages and answering from them in natural language | embeddings and rerank model | keyword + vector hybrid; weak passages are rejected |
| Photo / space vision | vision model | not available |

## How to measure the model-dependent part (no paid call is made by this repository's scripts unless explicitly authorised)
```
bash ai/eval/compare.sh --provider ollama --model qwen3:8b --tag local1      # local model, free
bash ai/eval/compare.sh --provider mock --tag mockcheck                       # plumbing only
# hosted: refused unless every guard is given
bash ai/eval/run-eval.sh --provider hosted --model <id> --url <chat completions url> --key-env <ENV_NAME> --allow-paid --max-usd 5 --max-model-calls 2000 --max-tokens 800000 --max-questions 198
```
`compare.sh` runs the same dataset, fixture, tools, permissions and strict-2 scoring with `UNDERSTAND=off` and `UNDERSTAND=on`. There is no separate third "semantic planner" mode: the structured layer is code that runs in both modes, so a model adds understanding and narration to it rather than replacing it.
