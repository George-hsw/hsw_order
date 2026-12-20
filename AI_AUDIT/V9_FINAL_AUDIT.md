# George V9 – audit, evidence and release verdict (2026-12-17)

Nothing was committed, pushed, deployed or sent. No paid model was called. Everything ran on the disposable local database (containers `hsw_rebuild_pg` / `hsw_rebuild_rest`, migrations 001–130, no new migration needed) with the **mock stand-in model** or no model. Changes are server-side (`supabase/functions/_shared/ai`) plus test and eval tooling; no web or Android source changed in this pass, so **the Android app does not need rebuilding** (`npm run cap:sync` not run: no web change). Other uncommitted work in the tree (ClosureUpload, LabelPush, ProductSizes, template*.ts, earlier AI changes) was left alone.

## 1. Direction followed
George was not given a list of question rules. Each failure class was fixed with a mechanism that applies to any range, store, period or wording; the failing questions are kept only as regression tests.

| Mechanism | File | What it does in general |
|---|---|---|
| Strict evaluator `strict-2` | `ai/eval/strict.ts`, `strict-labels.json`, `rescore-strict.ts` | Equivalent valid plans accepted only when figures and filters are proven; every required objective; whole-conversation pass; clarification must name the missing thing; failure kinds (incorrect, missing, refused-supported, claimed-unsupported, wrong scope, false completion, unhelpful clarification). Legacy `score.ts` untouched. |
| Sealed set | `ai/eval/sealed/generate.cjs`, `AI_AUDIT/SEALED_*` | 101 scenarios / 151 turns on four new families plus decoys, independent JS oracle, SHA-256 manifest, harness refuses a tampered set. |
| Pending clarification | `orchestrator.ts`, `workingState.ts` | A question George asked stays open: a yes, or a range of its own, settles it and the original question runs with every earlier constraint kept; a follow-up that gives no range is told what is still needed and is never answered store-wide. |
| Metric catalogue | `metrics.ts` (data) | "o/h?", "any on po", "cover?", "and the sales?" keep the selection already in force and change only the measure. |
| Objectives | `objectives.ts`, `runObjectives` | Any request with several asks is split into typed objectives (read, recommend, draft, order, reminder) with dependencies; each runs as its own question with every check; a dependent step is withheld, in words, if what it needs was not prepared; a closing status says what happened to each. A reminder never implies an order or draft exists. |
| Store fan-out | `orchestrator.ts` | Cross-store questions run the same typed tool per authorised store with every constraint kept, ranked in code; a one-store manager is never answered business-wide. |
| Residual-token ambiguity | `constraints.ts` | A capitalised word the planner could not use is asked about, never silently dropped (this was the cause of business-wide answers to "which store sold more ELF"). |
| No blank answers | `generic.ts`, orchestrator | Empty/bare model output, model outage after a good lookup, or no rows: a code-written summary of the approved figures, or an honest "nothing recorded"; the figures are marked as unwritten when the model failed. |
| Distinct outcomes | `tools.ts` (`note`), `rag.ts`, `clarify.ts` | Outlook: no code / no weeks / not stocked / too few weeks. Manuals: "not in the manuals" (never a guess). A reference to "those" with no list in the chat names exactly that (`NO_LIST`). App usage is its own domain (analytics, admin only) rather than a sales report. |

## 2. Evidence (denominators shown; all mock stand-in model; groundedness not checked on stored rows)
| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx vitest run` (159 files) | **2,104 passed, 115 skipped, 0 failed** (skips are the database/live-model/hosted-gated tests; they run in the suites below or are UNVERIFIED) |
| `npm run build`, `scripts/ai-deno-check.sh` | ok, exit 0 |
| Fresh database 001–130 + SQL suites | item-sales, assortment, actions: all checks passed |
| Rebuild end-to-end through PostgREST with real JWTs/RLS (`rebuild.e2e.test.ts`) | **73 / 73** (was 64 at the start of this pass) |
| Separate isolation suites (`ai/tests/run-local.sh`: RLS, push, staff, roles, SMS, customer orders) | all passed |
| Blind 198 – strict-2, v8 rows re-scored (before) | 110 / 198 turns, 65 / 135 conversations |
| Blind 198 – strict-2, current code | **117 / 198 turns (59%), 70 / 135 conversations (52%)**; legacy intent 147/198 (unchanged) |
| Same under `UNDERSTAND=off` and `on` | identical (mock model repeats the question, so this measures plumbing only) |
| Regression 55 – strict-2 | v8 49/55 → now **48/55** turns, conversations 45/51 → 44/51. One turn regressed: "what should I reorder from ELF" now asks which range instead of returning a store-wide list (see §4). |
| **Sealed 151 (run once, never tuned on)** | **132 / 151 turns (87%), 82 / 101 conversations (81%)**; 19 failed turns: 13 with a wrong figure or scope, 7 generic "did not quite get that", 2 unhelpful clarifications, 1 missed objective. Author of the set also built George; only the oracle is independent. |
| Original 30-question replay | tools identical 30/30; no blank replies; leading figures identical (stored originals were truncated, so full-text comparison is not possible) |
| Browser voice suite (real React app) | **31 / 31** (29 originals incl. 17/18 + 2 new interruption scenarios: two interruptions in a row; "stop" then a fresh question) |
| Draft workflow suite | all checks passed at 1440×900 and 390×844 (budget, double tap once, discard) |
| Screenshots | 42 captured, 0 with sideways scroll (3 viewports) |
| Load (30 stores, 150 identities, 300 req/level) | c=10: p95 857 ms; c=25: 2.9 s; c=50: 4.6 s; c=100: 9.3 s; **0 errors, 0 timeouts, 0 wrong, 0 cross-store leaks**. Previous: 781 / 2,459 / 4,724 / 10,332 ms. Roughly equal; low-concurrency p95 about 10–18 % slower on this laptop (single run, noise not measured). No model latency in these numbers. |
| Forecast benchmark and backtest | re-run: identical numbers to the earlier report (deterministic, synthetic series, **not real sales**) |

## 3. Requirement status
| Priority | Status |
|---|---|
| P1 strict evaluator, sealed set, legacy preserved | DONE and tested (17 scorer tests with negative controls). |
| P2 general layer | PARTIAL. Done as mechanisms: pending-clarification memory, metric catalogue, objectives with dependencies, fan-out, ambiguity, generic summary, outcome notes. NOT done as a single typed "request contract v2" object, a fully dynamic registry that drives planning, or evidence-based re-planning after an empty result: the current planner is still typed rules plus constraints, and a model step (UNVERIFIED) for everything else. |
| P3 failure classes | Shorthand-in-selection DONE; multi-store comparison DONE; empty narration DONE; outlook outcomes DONE; missing manual evidence verified by test; multi-objective with dependencies DONE for the order/draft/reminder/read chain; ambiguous references: "those" with no list DONE (`NO_LIST`), "both stores" referent only works when a code is supplied (settles the pending range). Cross-domain analytical requests: only what the objectives splitter covers. |
| P4 analytical engine | NOT DONE as new typed queries or migrations (none needed for the above). Promo vendor-set query and role-specific projections not reworked. Forecast benchmark reproduced only. |
| P5 comparison harness | DONE for A vs B (`ai/eval/compare.sh`); there is no separate structured-planner "C" (the structured layer runs in both). Hosted run command documented with caps and refused without `--allow-paid`; never executed. Dependency report: `V9_MODEL_DEPENDENCY.md`. |
| P6 verification | All locally achievable suites run (table above). Extra interruption scenarios added. |

## 4. Known defects and limits (not hidden by the aggregate)
1. **Over-asking on a bare code word.** "which store sold more ELF", "what should I reorder from ELF" now ask "do you mean items starting with ELF?" because a bare capitalised word could be a prefix, brand or range, and earlier it was silently dropped (a wrong store-wide answer). This costs one turn and is the reason regression-55 lost a turn. The better fix is data-checked resolution: look the word up in the person's own authorised catalogue and only ask when it is ambiguous or unmatched. Not built.
2. Talking while George is still working out an answer is not heard (the microphone is closed until he speaks, by design); only interruption while he speaks is supported.
3. 13 of 151 sealed turns and (blind 198) 54 incorrect-answer and 27 wrong-scope failures are still wrong in figure or scope on the mock model. The mock repeats the question; a real model may do better or worse (UNVERIFIED).
4. Quote/invoice, labels, space and vision agents were not re-evaluated beyond the existing suites.
5. The full three-step request ("check low, exclude ordered, recommend within $2,000, remind me to review the draft") now behaves correctly, but when the list spans several suppliers no draft can be made (a draft is one supplier) and the reminder is withheld. That is correct but not what the person wanted; a better response would offer one draft per supplier.
6. Sealed-set independence is limited (same author as the system); strict scorer does not check groundedness on stored rows.

## 5. UNVERIFIED (could not be checked locally)
Live-model accuracy and latency (local Ollama or hosted); real-phone voice and the Android app; hosted CI and a production Supabase deploy; real sales history for forecasting; push delivery; paid-provider cost. Nothing here was run on live data.

## 6. Rollout and rollback
All changes are in the edge function code and eval tooling; no migration, no data change. Roll out by the usual Deploy Supabase action after review; roll back by redeploying the previous function build. The agent-version gate (`ai_agents` drafts promoted only with a passing run) is unchanged. The new behaviours that change what staff see: clarification on a bare code word; a closing status on multi-request messages; "nothing recorded" instead of a blank; per-store comparison answers.

## 7. Release verdict
- **Engineering:** good. 2,104 unit tests, 73 end-to-end tests through real RLS, SQL and isolation suites, 31 browser scenarios, and a load run with no leaks all pass. Safe to deploy as a code change.
- **Conversational quality:** improved but not proven. Strict scores moved 110→117 of 198 (blind) and 87 % on a never-tuned sealed set, on a stand-in model. A real-model evaluation (`bash ai/eval/compare.sh --provider ollama ...`) is needed before claiming general intelligence; it has not been run.
- **Phone readiness:** UNVERIFIED on devices. Web voice behaviour passes in headless Chrome only.
- **Operational readiness:** acceptable for a pilot with admins and managers watching traces; not ready to be described as a general-purpose assistant. Do it in this order: review §4 item 1, run the local-model comparison, then widen.
