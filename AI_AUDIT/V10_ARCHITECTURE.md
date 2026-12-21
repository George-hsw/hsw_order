# V10 architecture: from "a pipeline of rules" to "a request that is understood, resolved, checked and executed"

## The path of one message
```
voice or text ──► words (voice: transcribed first; the same words go on as typed)
   │
   ├─ session commands (stop, repeat, cancel, never mind) ──► handled by the Talk session, never sent to George
   ▼
 entity resolution (entities.ts, ai_resolve_term)   a bare / lower-case / short / misspelt word is looked up in the person's OWN stock:
   │                                                one clear reading → used and said; two → one question; none → says so
   ▼
 planner A / B / C ──► a BusinessRequest (request.ts, version 1)
   │      A rules   B model-assisted   C model writes a validated request (semantic.ts)
   ▼
 capability resolution (matcher.ts, capabilities.ts, catalogue.ts)   typed operation chosen by CODE from the lookups this person's assistants have
   ▼
 shared pipeline (unchanged, every mode): policy → plan held to the request's constraints (checkPlan) → governed read-only database function (RLS applies as the caller)
   → freshness → cost stripping by role → evidence gate (the result must report the filters it applied) → template / narration → output checks → trace
   ▼
 actions: only ever PROPOSED (a draft, an order line, a reminder); the person's own tap confirms; one proposal per supplier; idempotent
```

## Principles that did not move
* **Authorisation is server-side and not representable in the request:** the contract has no field for the person, roles or stores; an unknown field rejects the request (tested). Row-level security applies to every read as the caller.
* **No SQL reaches or leaves a model.** Operations are typed tools over parameterised, read-only, governed functions. No function per question.
* **Figures are computed by code.** Dollars the person typed are converted to cents by code; the allocation of a budget, every total and every status line are code. The model writes no number that is checked into an action.
* **A wrong-scope answer is a failure.** A plan that dropped a constraint is refused (`checkPlan`), a result that did not apply a filter is not shown (`gateEvidence`), and nothing silently widens a query.

## What V10 added
| Phase | Delivered | Where |
|---|---|---|
| 1 Wrong-scope | Failure classification; general fixes: resolver, routing by constraints, intent lexicon, capability matcher | `V10_FAILURE_ANALYSIS.md` |
| 2 Contract | Versioned, runtime-validated `BusinessRequest`; builders from the rules' constraints; plan/evidence comparison | `request.ts`, `V10_REQUEST_CONTRACT.md` |
| 3 Planner modes | A / B / C, selectable (`ai_settings.planner`, `HandlerDeps.planner`, `PLANNER=` for evals), one shared safety path, fallback recorded | `semantic.ts`, `V10_PLANNER_COMPARISON.md` |
| 4 Registry / catalogue | Data catalogue (datasets, grain, freshness, limits, role-restricted fields); matcher; typed ops; migration 131 | `datacatalogue.ts`, `V10_CAPABILITY_REGISTRY.md` |
| 5 Entities | Data-checked resolution (code, prefix, description, supplier, store-scoped) | `entities.ts`, migration 131 |
| 6 Workflows | One budget across suppliers; one draft and proposal each; combined summary; dependent reminder | `purchasing.ts`, `V10_BUSINESS_WORKFLOWS.md` |
| 7 Voice | Second microphone while George thinks: corrections supersede, "never mind" cancels, other questions queue, repeats ignored, echo discarded, late events rejected | `talkSession.ts`, `V10_VOICE_RESULTS.md` |
| 8 Conversation | Specific explanations (resolver reads, "not available" with the reason, partial-result statements, per-objective status); generic "did not quite get that" is still reachable (see gaps) | `V10_REMAINING_GAPS.md` |
| 9 Benchmark harness | Hard caps on spend, requests, input/output tokens, minutes, timeout, retries; concurrency fixed at 1; plan and report tool | `ai/eval/run-eval.ts`, `bench.ts`, `V10_LIVE_MODEL_RUNBOOK.md` |
| 10 Verification | See `V10_FINAL_ACCEPTANCE.md` | |

## Database change
One additive, read-only migration: `131_ai_resolve_term.sql` (`SECURITY INVOKER`, uses `ai_ok()`, revoked from public and anon). No existing migration was changed. It is **not applied to any live database**: it runs on the disposable scratch database only; deploying it is a separate, human step (the Deploy Supabase Action).

## Deployment effect
Server-side (edge function shared code): needs the Supabase functions deployed to take effect. Web: `src/lib/ai/talkSession.ts` and `src/George.tsx` changed (multiple draft cards, second microphone) → a web deploy, **and the Android app carries its own copy of the site: `npm run cap:sync` and an Android rebuild are needed** for these to reach the app. Nothing was committed, pushed or deployed.
