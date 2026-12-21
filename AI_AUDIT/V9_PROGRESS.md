# v9 pass: progress checkpoint (2026-12-17)

Snapshot before any change: `~/HSW_SNAPSHOT_v9` (status, tracked.diff, changed.tar). Nothing committed, pushed, deployed or sent; no paid model called.

## Baseline reproduced (before v9 changes)
tsc clean; vitest 2,032 passed / 106 skipped / 0 failed (the audit said 2,031); migrations 001-130 present.

## Done in this pass
| Item | Status | Evidence |
|---|---|---|
| 2A strict scorer, versioned `strict-1`, legacy `score.ts` untouched | IMPLEMENTED, UNIT TESTED | `ai/eval/strict.ts`, `strictScore.test.ts` (11, with negative controls) |
| Re-score of stored v8 blind rows | DONE | `AI_AUDIT/EVIDENCE/eval-blind-mock-v8/strict-rescore.json` via `ai/eval/rescore-strict.ts` |
| 2C B120 compound order + reminder: two objectives, "it" resolved, each previewed separately; second runs even if the first is denied | IMPLEMENTED, UNIT + ORCHESTRATOR TESTED (mock) | `objectives.ts`, `objectives.test.ts`, `planner-tools.test.ts` |
| 2C B191 app usage vs sales by store: subject decides the metric | IMPLEMENTED, UNIT TESTED | `APP_USAGE` in router.ts/plan.ts, `usage-domain.test.ts` |

## v8 blind 198, legacy vs strict (mock model, same raw rows)
| | Legacy | Strict |
|---|---|---|
| Turns passing | intent 147/198 | **105/198** |
| Whole conversations passing | not measured | **62/135** |
Strict failure reasons (turn counts): wrong tool 60, missing figure 46, lost filter 29, missing wording 25, generic "did not quite get that" 23, **empty reply 8**.
Strict counts a wrong-tool turn as a fail even if the answer is right; equivalent-plan allowances (`multiple_valid_plans`) are NOT yet honoured, so strict is a lower bound. Note B120 still passed the old labels (reminder substituted for order): the dataset needs an "all actions required" label, to be added as a logged, stricter label.
These are mock-model numbers about rules, not live accuracy. No label was lowered.

## Gates after this pass
tsc clean; vitest 2,056 passed / 106 skipped / 0 failed (+24 new); `npm run build` ok; `scripts/ai-deno-check.sh` exit 0.
Not re-run this pass: disposable-DB rebuild e2e (`ai/tests/run-rebuild.sh`), voice/draft browser suites, load suite, cap:sync. The changes are server-side (`_shared/ai`) so the Android app does not need rebuilding for them.

## NOT done (honest list; this is a very large spec)
2A fresh sealed holdout of 100+ scenarios; 2B planner-vs-candidate comparison and hosted eval command with caps; 2C classes B060/61 (shorthand within active selection), B065/66 (store comparison keeping item selector), B079 family (empty narration), outlook/manuals outcome separation; capability registry and request-contract v2; metric catalogue and new RPC migrations; state/cache-key review; promo vendor-set query and projection review; action registry extensions; voice items beyond the existing 29 scenarios and device passes (UNVERIFIED); load re-run at 10/25/50/100; forecast horizon check; UI evidence index under AI_AUDIT/EVIDENCE/<run-id>; final release verdict.
## Release verdict (interim)
Not ready for general rollout: live-model accuracy, device voice and hosted CI are unverified; the strict score on the mock stand-in is 105/198 turns.

## Checkpoint 2 (after context compaction)
Gates now: tsc clean; full `npx vitest run` 2,097 passed / 114 skipped / 0 failed; rebuild e2e (disposable DB, real JWT/RLS) 72 passed / 0 failed; `scripts/ai-deno-check.sh` exit 0.
Strict scorer is now `strict-2` (equivalent plans, overlay, clarification usefulness, failure kinds); v8 rows re-scored: 110/198 turns, 65/135 conversations (groundedness not checked on stored rows).
General mechanisms added (not per-question rules): pending-clarification memory; generic verified summary + "note" reason-on-empty; store fan-out preserving constraints; residual-token ambiguity; objectives splitter with typed kinds, dependencies, per-objective outcomes and a closing status (a reminder is withheld, in words, when the draft it is about was not prepared); metric catalogue (`metrics.ts`, data) so a measure on its own ("o/h?", "any on po", "cover?") keeps the active selection; store-wide stock/exclusion limits plan to the typed tool; outlook outcomes distinct (no code / no weeks / not stocked / too few weeks).
Sealed set: generated, hashed, NOT yet run. Sealed run must be done once after the candidate is frozen.
Still open: manuals missing-evidence test; B066 "both stores" referent; request-contract v2 / capability registry drift check beyond current; promo vendor-set; forecast; 3-way planner comparison harness + hosted command; browser voice/draft suites; viewports; load; sealed run; final audit.

## Checkpoint 3 (final for this pass, 2026-12-17)
Complete audit, evidence table, requirement matrix and release verdict: `AI_AUDIT/V9_FINAL_AUDIT.md`. Model-dependency report: `V9_MODEL_DEPENDENCY.md`. Re-run everything: `bash ai/eval/final-run.sh <tag>` (fresh DB, SQL + e2e, sealed once, then blind both modes, regression 55, 30-question replay), voice/draft/shots via `bash ai/tests/ui/run-ui.sh <runner>`, load via `ai/tests/load/run.cjs`.
Open: data-checked resolution of a bare code word (would recover the one regression-55 turn and several blind turns); request contract v2; typed analytical queries; real-model evaluation; device and hosted-CI checks.
