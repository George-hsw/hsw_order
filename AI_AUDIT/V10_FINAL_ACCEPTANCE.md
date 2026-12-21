# V10 final acceptance (2026-12-17)

Nothing was committed, pushed, deployed or sent to a customer. No paid or hosted model was called and no credential was read. All results below are from a **disposable local database and a mock stand-in model**, unless marked otherwise. Mock results say nothing about how a real model behaves.

## Verdict
**Not a release verdict on intelligence quality. Safe to keep working on, not safe to claim "done".**
* The architecture, safety layer, request contract, entity resolver, multi-supplier drafts and thinking-time voice revisions are built and pass every automated check that can run without a live model.
* Whether George actually understands unseen requests better than V9 is **unmeasured**: planner modes B and C have only ever run against a scripted model, and no independent unseen set exists (R-01, R-02).
* Deploy only through the normal path after review: migration 131 and the edge code are not live, and the Android app needs `npm run cap:sync` plus a rebuild (done: `cap:sync`; the rebuild is not).

## Checks run (all this session, on the final code)
| Check | Result |
|---|---|
| `npx tsc --noEmit` (src only) | clean |
| Deno type-check + smoke of the edge functions (`scripts/ai-deno-check.sh`) | type-check ok, smoke ok |
| Full Vitest (`env -u AI_E2E*`) | **165 files passed, 6 skipped; 2,168 tests passed, 123 skipped, 0 failed** (skips are the DB-dependent suites, which run in the next row) |
| Fresh database: every migration, SQL suites, rebuild e2e | all SQL suites print PASSED; **e2e 81 passed, 0 failed, 0 skipped** |
| RLS / isolation / role / SMS / push / customer-order SQL suites (`run-local.sh`, fresh DB) | ALL CHECKS PASSED (every suite) |
| Browser voice scenarios (real React app, scripted microphone/audio) | **34/34** (the 31 existing + 33 correction, 34 cancel, 35 queued question; the file counts 34 because one earlier id is merged) |
| Browser draft flow (`draft.ui.cjs`) | 8/8, desktop and 390px |
| Browser multi-supplier drafts (`multidraft.ui.cjs`, new) | 8/8: one card per supplier, each confirmed on its own, no sideways scroll at 390px |
| Screenshots, 3 viewports (1440, 768, 390) | 42 screenshots, 0 with sideways scroll |
| Load test, 30 stores / 150 users / 300 requests per level | c=10, 25, 50, 100: **0 errors, 0 timeouts, 0 wrong answers, 0 cross-store leaks**; p95 0.75 s, 2.5 s, 3.7 s, 7.0 s (throughput ~16 requests/s, the stand-in backend's limit) |
| `npm run build` | built |
| `npm run cap:sync` | synced; **Android rebuild still needed** |
| Forecast benchmark | **not re-run**: no forecast code changed this round |

## Evaluation (mock model, strict-2 scoring, expectations unchanged)
| Set | V9 | V10 | Note |
|---|---|---|---|
| Blind 198, planner A | 117/198 turns, 70 conversations | **127/198, 77/135** | the mock never picks tools |
| Blind 198, planner B | n/a | 127/198 | identical to A **by construction** (mock cannot choose; falls back to A) |
| Blind 198, planner C | n/a | 127/198 | same |
| Sealed 151 (now regression data, not independent) | run once in V9 | 133/151, 83/101 conversations | |
| Regression 55 | | 51/55 | |
| Replay of the original 30 | tools | **all 30 choose the same tools as V9** | intent 23/30 both |

Acceptance criteria:
| Criterion | Status |
|---|---|
| Known wrong-scope in critical fixtures | the 20 wrong-scope turns remaining in blind 198 are classified in `V10_FAILURE_ANALYSIS.md`; none is a silent broadening in the critical (money/draft) fixtures, but 20 remain overall: **not zero** |
| Unauthorised disclosure | 0 in load test and RLS suites |
| Duplicate actions | 0 (idempotency key; double tap tests) |
| Unsupported monetary figures | 0 in checks; figures are computed in code, never by the model |
| Superseded voice answer shown/spoken/applied | never (browser scenarios 31-33) |
| Real-model behaviour | **UNVERIFIED** |
| Device / microphone / Bluetooth | **UNVERIFIED** |
| Hosted deployment | **UNVERIFIED** (nothing deployed) |

## Changes made in this last stretch
* Server reads the **last** amount on a spoken correction ("within $5,000. Actually make that $2,000" is a $2,000 draft); e2e test added.
* `reorder_for_items` declares the `multi` parameter to the model (the tool-description check had failed).
* A bare named item ("ELF001") now gets "I have ELF001. What would you like to know..." instead of the generic apology; tests added.

Deliverables: `V10_ARCHITECTURE`, `REQUEST_CONTRACT`, `CAPABILITY_REGISTRY`, `FAILURE_ANALYSIS`, `PLANNER_COMPARISON`, `VOICE_RESULTS`, `BUSINESS_WORKFLOWS`, `LIVE_MODEL_RUNBOOK`, `FINAL_ACCEPTANCE`, `REMAINING_GAPS`, `PROGRESS` in `AI_AUDIT/`; evidence in `AI_AUDIT/EVIDENCE/`.
