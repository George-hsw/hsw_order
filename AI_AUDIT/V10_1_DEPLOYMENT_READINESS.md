# V10.1 — Deployment readiness

**Verdict: not ready to release on evidence of quality; safe to keep building on.** The code passes its local checks (see the final report), but nothing has been measured with a real model, nothing has been tried on a phone, and nothing has been committed, pushed or deployed.

## What a release would contain

| Part | Items |
|---|---|
| Database (additive) | `132_ai_requests.sql` (request/cancel state, request-bound action and draft writes), `133_ai_sales_breakdown.sql`; earlier uncommitted George migrations in the working tree go with them in order |
| Edge functions | `supabase/functions/_shared/ai/*` (the assistant's handler and pipeline) |
| Web | `src/lib/ai/*`, `src/George*.tsx`, `src/styles.css` and the other modified files in the working tree |
| Android | the app carries its own copy of the site: `npm run cap:sync` was run locally and a debug build succeeded; a **new app release is needed** for phones to get the client changes |

## Order of release (when a person decides to)

1. Review the diff; the working tree holds about 140 changed or new files, including work from before this rebuild (for example `ClosureUpload.tsx`, `LabelPush.tsx`, `ProductSizes.tsx`). Decide what goes together.
2. Migrations first. The new edge code calls `ai_request_begin` and the request-bound write functions.
3. Edge functions.
4. Web.
5. Android: bump `versionCode`, build, publish.

An **old client against the new server** sends no `request_id`, so it keeps working without server cancellation. A **new client against an old server** was not tested.

## Blockers and unverified items before release

1. Real-model behaviour: unmeasured. Run `V10_1_LIVE_EVALUATION_COMMANDS.md` §2 (free, local) first.
2. Live model registry, agent registrations and planner setting: unverified. The agent release gate must be run for the live project, or the new tool (`sales_breakdown`) and earlier typed tools are not available to the agents.
3. Migrations 132/133 have run only on a disposable local database, not on a copy of live data (`ai/tests/upgrade.sh` was not run for them).
4. Browser voice: one of the scenarios (35, a second question asked while George is thinking) failed once in the full run and passed twice alone. Treat as intermittent and unresolved.
5. Device testing (Android, iOS), real microphone and speaker: not done.
6. Open product defects in `V10_1_FAILURE_RECONCILIATION.md`, chiefly the two order paths that disagree (B083/B084) and "stock with no sales" being refused (B113/B177).
7. Performance: at 100 simultaneous questions on this machine the median is about 8 s (no errors, no cross-store leaks). That is a laptop figure, not the hosted one.

## Rollback

Edge and web: redeploy the previous version. Migrations 132 and 133 only add a table, columns and functions; the old code ignores them.
