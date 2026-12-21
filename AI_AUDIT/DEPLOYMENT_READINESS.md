# Deployment readiness (nothing has been deployed, committed or pushed)

Updated at the end of 2026-12-17, after the intelligence phase and the completion pass. The verdict, the steps and the rollback are unchanged. The checks and the list of changes are brought up to date.

**Verdict: ready for a staged release to a pilot, not ready to be switched on for every store.** Everything that can be proved on one machine has been proved; what remains needs real data, a real device or a live model (see `REMAINING_EXTERNAL_CHECKS.md`).

## What changed (working tree on branch `mobile-capacitor`, nothing committed)
- Edge function code: `supabase/functions/_shared/ai/*`:
  - from pass 129: typed planner, working state, action layer, trace fields, budgeted draft, templates;
  - added later on 2026-12-17: `lingo.ts`, `limits.ts`, `clarify.ts`, `reference.ts`, `carry.ts`, `forecastMethods.ts`, and changes to `constraints.ts`, `router.ts`, `plan.ts`, `orchestrator.ts` and `insightTools.ts`.
  - No new migration.
- Migrations **125 to 130** (none applied to any real database): 125/126/127 typed tools and agent drafts behind the release gate, 128 `ai_actions`, 129 trace columns, 130 request keys guard live requests only.
- Web: George screens and libraries (`src/George*.tsx`, `src/lib/ai/*`), `src/styles.css` (popover Talk sizing only).
- Tests and tooling: `ai/tests/*` (run scripts, load, UI harness), `ai/eval/*` (mock-model evaluation harness), `.github/workflows/george-rebuild.yml`.
- Unrelated uncommitted files (`ClosureUpload.tsx`, `LabelPush.tsx`, `ProductSizes.tsx`, `template*.ts`) were left alone and must not be swept into a George commit.
- Snapshots to roll the working tree back to: `~/HSW_SNAPSHOT_128`, `~/HSW_SNAPSHOT_129` (changed files tarball + tracked diff).

## Checks that pass (local, end of 2026-12-17)
| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm test` (vitest, whole repo) | 152 files, 2,031 passed, 0 failed, 106 skipped (the reconciled skips in `SKIPPED_TEST_RECONCILIATION.md`, plus 6 new rebuild tests that run only under `run-rebuild.sh`) |
| `bash ai/tests/run-rebuild.sh` (migrations to 130, SQL suites, e2e through PostgREST) | passed 64, failed 0, skipped 0, on a database built from scratch; includes the new Q14 and Q24 tests. The script's floor is 58 |
| `bash ai/tests/run-local.sh` (full DB acceptance on all migrations) | ALL pass (RLS, push, staff, roles, sms, customer orders); pass 129, not re-run later |
| `bash ai/tests/run-e2e.sh` (older e2e + local Ollama embeddings) | 33/33 (the two Ollama blocks pass when the machine is quiet; they time out under CPU contention); pass 129, not re-run later |
| `bash ai/tests/run-redis.sh` | passes (pass 129) |
| Browser voice suite (29 scenarios), draft flow (8 checks), screenshots (42, no sideways scroll) | pass 129, **not re-run after the later server changes**; see `VOICE_TEST_RESULTS.md`, `BROWSER_TEST_RESULTS.md` |
| Mock-model evaluation (`ai/eval/run-eval.sh --provider mock`) | regression 55: intent 90.9%; blind 198: intent 74.2%. Measures the rules with a stand-in model, not a real model |
| `npm run build`, `npm run cap:sync`, Android `assembleDebug` | succeed. The debug APK (`android/app/build/outputs/apk/debug/app-debug.apk`) was rebuilt in the intelligence phase and contains the current web bundle `index-Bq4_BcKH.js`; the APK hash recorded in pass 129 no longer applies. `build` and `cap:sync` re-run at the end of 2026-12-17, exit 0 (needs `ANDROID_HOME`; there is no `local.properties`) |
| `bash scripts/ai-deno-check.sh` (Deno type-check of the edge functions) | passed, exit 0 (run locally in Docker on 2026-12-17; chat and ingest preflight 200, no sign-in 401, worker no-secret and wrong-secret 401). Still to run in hosted CI |
| Lint | the repo has no lint script |

## Deployment steps (in this order; each one needs the owner's go-ahead)
1. Review the diff and commit George's files only, on a branch. Open a PR: the workflow `george-rebuild.yml` runs tsc, `npm test`, the rebuild suite and the Deno check on GitHub (first hosted run is still outstanding).
2. Merge. The Deploy Supabase Action applies migrations 125 to 130 in order and deploys the edge functions. The handler tolerates a missing migration 129 (it retries the trace insert without the new columns), so function and migration may land in either order. 128 must exist before the new web build is used (the Add button calls `ai_action_confirm`; without a recorded proposal the card works as it always did).
3. Release the agents through the gate: migrations 126 and 127 create **draft** versions of the sales and orders agents that permit the typed tools. Run the evaluation (`ai_record_eval`, it must pass) and then `ai_publish_agent` for each. Until then, restricted-item questions get the specific "not released" answer, never a broader one. The budgeted draft is part of `reorder_for_items`, so it needs no further agent version.
4. Web: Vercel deploys on merge. The Android app carries its own copy of the site: run `npm run cap:sync` and rebuild the APK (**the Android app needs rebuilding**, the web changes include Talk mute, the draft card and the draft confirmation).
5. Smoke test on the pilot store as a manager: the six-question conversation, Talk, Add to my order once.
6. Leave switched off: briefings and monitoring (no scheduler or delivery exists), push, any hosted live-model evaluation until the owner authorises it.

## Rollback
- **Kill switch, instant, no deploy:** `ai_settings` key `typed_plan` = `off` stops typed planning (restricted questions then say so; nothing broader runs). George as a whole can be switched off per person with `app_users.ai_enabled`.
- **Agents:** `select ai_rollback_agent('sales'); select ai_rollback_agent('orders');` returns to the previous published version (live versions are immutable by design).
- **Migration 130:** restore the index and lookup of 128 (states proposed, saved, confirmed, applied); the file header says how. **129:** additive columns, leave in place. **128:** table is additive; the web build tolerates its absence. 125 to 127: add tools and drafts only.
- **Web/Android:** redeploy the previous Vercel build; the previous APK stays installed on devices until updated.
- **Working tree:** `~/HSW_SNAPSHOT_129/changed.tar` restores this exact state; `tracked.diff` has the tracked-file diff.

## Known risks at go-live
- First run against real data: week coverage, vendor and cost columns, and the 29 to 35 database calls per question have only been exercised on synthetic data (about 13 questions a second on one laptop).
- The forecast is a flat 13-week average that lags any trend (see `FORECAST_BACKTEST_RESULTS.md`); every reorder answer says so.
- Voice has never run on a physical phone, a Bluetooth headset or a real speaker/microphone loop.
- Conversation quality has been measured only with a stand-in model (blind 74.2% intent); real-model accuracy is unmeasured, and the blind set guided the last pass. Run the live evaluation (`LIVE_MODEL_EVALUATION_GUIDE.md`) on a fresh held-out set before a wide release.
- The voice, browser and load suites were last run before the later server changes (follow-ups, routing, clarifications); re-run them before the pilot.
