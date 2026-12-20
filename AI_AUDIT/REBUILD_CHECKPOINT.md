# George rebuild: checkpoint and handover

Base: branch `mobile-capacitor`, HEAD `b1bd548b`. Nothing is committed, pushed or deployed. Everything below ran locally against synthetic data.

## Status of the work (honest split)

| Area | Implemented | Tested locally | Tested on device | Deployed |
|---|---|---|---|---|
| Slice 1: restricted item questions (ELF) | yes | yes (unit, SQL, e2e on real Postgres + RLS) | no | no |
| Slice 2: promo buys | partly (see gaps) | yes (unit with stub DB, independent maths) | no | no |
| Slice 3: voice | partly (speech queue logic, code pronunciation, stream tail fix) | unit only | **UNVERIFIED** | no |
| Typed evidence, trading calendar, cache/working state | partly (evidence on `sales_by_items` only) | yes | no | no |
| Action registry, UI scope chips, accessibility, screenshots | **not started** | no | no | no |
| Load tests, CI wiring, forecast backtests | **not started** | no | no | no |

## Slice 1: what changed and the evidence

- `constraints.ts`: the question's own constraints (prefix, description, weeks, stock threshold, on-order, zero sales, unsupported LY / GP) are extracted deterministically, folded across follow-ups, and every plan is checked against them. A plan that drops one is blocked and George says what he cannot do.
- `sales_by_items` tool + migration `125_ai_item_sales_filtered.sql` (SECURITY INVOKER RPC, literal prefix match, sales aggregated before one `store_stock` join, calendar by date, missing weeks named, stock freshness checked). Totals are computed in SQL and reconciled in code; the text never contains a figure the code did not compute.
- Orchestrator: item-restricted sales questions are routed to the typed tool even when the model plan is broad, missing or wrong. Switch: `ai_settings.typed_plan = 'off'` makes restricted questions refuse rather than fall back to store totals (the kill switch).
- Evidence (`types.ts` `Evidence`) is attached to the result and passes through `forModel`.
- Exact fixture (`ai/tests/fixture_elf.sql`, frozen date Wed 2026-10-21): ELF 8 weeks = $2,400.00 / 24 units; control (store total) $17,400; 12 weeks $3,000 / 30; stock below 5 = $2,200 / 22; excluding on order = $1,800 / 18; ELF005 has zero sales; other store's ELF $50,000 never leaks.
- Negative controls: prefix filter mutated to `true` fails the SQL test; a DB that ignores the prefix and totals that do not reconcile both fail the e2e.

### 30-question replay (real handler, router, tools, Postgres, RLS; model mocked)
Raw output: scratchpad `replay.json`. Outcomes:
- Answered correctly, restricted: Q3, Q4, Q6, Q7 (zero sales), Q11 (weekly trend is answered as the 8-week total; no per-week split yet).
- Refused honestly: Q5 (item last-year not available), Q9 and Q10 (stock-by-prefix and reorder-by-prefix not built; George refuses rather than giving store totals).
- Q12 promo: answered by `promo_buys` (no promo items in the scratch data).
- Q16, Q25: answered with the existing category report for the latest week, not a weekly series (unchanged behaviour, not improved).
- Q13, Q17, Q28: reached `get_stock` but the mocked model's plan is returned as raw JSON text (`{"tool":"none"...}`). This is a test-double artefact (the mock returns a fixed reply); **not verified against a live model**.
- Q1, Q2, Q8, Q14, Q15, Q18-24, Q26, Q27, Q29, Q30: "Sorry, I did not quite get that" because no deterministic rule matches and the mocked model returns no plan. **Safe but not answered.** With a live model many would plan; that is unverified.
- Invariant asserted over all 30: a question restricted to ELF / a prefix / a description is never answered by a store-wide tool.

## Slice 2: promo buys
- Defect D1 reproduced ("Best promo buys for undefined…", 5 failing tests) and fixed: the template now receives the full result and reads the vendor from the rows.
- `why`, promo cost, normal cost and saving are hidden from store-role users, including in text.
- The note says "Best among X of Y suppliers checked" when not all are ranked.
- Independent check: target 63, shortfall 48, 48 units, $96.
- **Gaps (not done):** vendor ranking is still capped at 6 vendors, 3 at a time (honestly labelled, not set-based); explicit idempotent draft persistence; saved `ai_drafts` payload still includes costs (readable under store RLS: known finding); forecast backtests; budget recommendations; area/ops role fixtures; 25-vendor and slow-vendor fixtures.

## Slice 3: voice (evidence first)
Traced: `voice.ts` (record, endpointing, barge-in watcher, clip playback), `GeorgeTalk.tsx` (turn controller inside a React component), `chat.ts` (SSE client), server `ai/voice.ts` and `handler.ts`.
Evidence:
1. The server sends `end`, then the `speech` clips, on the same stream, then closes (`handler.ts` after the `runChat` loop). The browser client reads to the end of the stream, so speech after `end` is not lost (test added). The web client's `GeorgeEvent` type has **no `speech` event**, so the web app ignores inline clips and uses the separate speech request; the inline path is for the native client (not inspected or run here).
2. The SSE reader dropped a final event with no trailing blank line (connection closed on it). Fixed in `chat.ts`, with tests (split at any byte, one byte at a time, multi-byte characters).
3. Item codes were sent to the voice as written ("ELF001"); now spelled out character by character on both the clip and the device voice paths (`pronounceCodes`).
4. `speechQueue.ts`: ordered, de-duplicated, turn-scoped playback with device-voice fallback per piece and a confirmed-interruption path that keeps "heard" apart from "generated". Tested with a fake player (7 tests). **Not wired into `GeorgeTalk.tsx`.**
- Root cause of any specific user-reported voice fault: **not established.** No device, microphone, autoplay-policy or Android test was run. All of §9's session controller, hold-to-talk, Read aloud / Dictate controls and §11D device tests are **UNVERIFIED / not built.**

## Checks run (this session, final state)
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 136 files passed, 6 skipped; 1,841 tests passed, 59 skipped, 0 failed (skips are the DB-gated e2e files).
- `npm run build`: succeeded.
- `ai/tests/run-rebuild.sh` run as a whole on a fresh container: SQL checks passed; e2e 17/17 passed.
- `npm run cap:sync`: ran. The Android app **does** need rebuilding to carry the web changes (`chat.ts`, `voice.ts`); the server changes need the Supabase deploy.
- Migration 125 applied twice on scratch Postgres (idempotent); it is **not applied to any live database**.

## Run the new tests from a clean checkout
- Unit: `npx vitest run supabase/functions/_shared/ai src/lib/ai`
- Database + e2e (needs Docker): `bash ai/tests/run-rebuild.sh` (starts containers `hsw_rebuild_pg` / `hsw_rebuild_rest`, stop with `docker rm -f hsw_rebuild_rest hsw_rebuild_pg`).

## Rollback
- Switch off: `update ai_settings set value = 'off' where key = 'typed_plan'` (restricted questions then refuse instead of answering).
- Code: nothing is committed; `git checkout` the modified files and delete the new files listed in `git status`.
- Migration 125 only adds a function, a draft agent version and widens the `ai_settings` key check; the draft cannot go live without a passing eval row. Order: 125 then deploy the edge function.

## Not done, to be explicit
Capability registry and schema drift check; typed RPCs beyond item sales (trends by category, comparisons, stock cover, overstock, 90-day zero sales, stocktake, transfers); evidence gate on chart/export/speech; cache keys and working state; action registry and confirmations; prompt versioning; UI scope chips and accessibility; screenshots at three widths; load tests; CI integration; forecast backtests; held-out question set; unit test for "live agent lacks `sales_by_items`". The task is **not complete** against the master prompt.

## Unrelated things noticed (left alone)
Pre-existing uncommitted files not mine: `src/ClosureUpload.tsx`, `src/LabelPush.tsx`, `src/ProductSizes.tsx`, `src/lib/template*.ts`. During debugging I briefly ran `git stash` / `git stash pop` on the whole tree; the status and diff were checked afterwards and all files were intact.


---
## Resume pass: state at the end of this session

### Commands and results (all run in this working tree)
| Command | Result |
|---|---|
| npx tsc --noEmit | clean |
| npx vitest run | 141 files passed / 6 skipped; 1,925 tests passed / 84 skipped; 0 failed (baseline before the rebuild: 1,841) |
| bash ai/tests/run-rebuild.sh | EXIT 0: item-sales SQL, assortment SQL (28), action SQL (30) all passed; e2e passed 42, failed 0, skipped 0 (floor 40 enforced) |
| npm run build | built; npm run cap:sync | synced |
| android/gradlew assembleDebug | BUILD OK (app-debug.apk). Voice on a physical device is UNVERIFIED |

### Capability matrix (before this rebuild -> now)
| Capability | Before | Now |
|---|---|---|
| Item-level filtered sales, windows, weekly series | none / generic refusal | sales_by_items, sales_series (migrations 125, 126) with exact figures from SQL |
| Stock coverage, overstock, incoming, reorder lists | partial | stock_by_items, reorder_for_items |
| Sales compare 4 v 4 weeks, why-down, by category | none | sales_compare |
| Daily sales, stocktake gaps, transfers, promo risk | none | sales_day, stocktake_gaps, transfer_options, promo_risk (migration 127) |
| Follow-ups ("of these", "exclude on order") | text replay | versioned working state with exact codes, 24h expiry |
| Wrong-scope answers | possible | output gate compares evidence to the question's constraints before anything is released |
| Tool/agent drift | undetected | capabilities.test.ts drift checks (RPC names/params, grants, filters, cost stripping) |
| Promo purchasing | 6 vendors | every eligible vendor within a time budget, unread vendors named, idempotent drafts, no costs in store-role drafts, draft failure keeps the recommendation |
| Actions | direct writes | ai_actions (migration 128): propose / exact-hash confirm / expiry / dedup / receipt, enforced in the database; reminder and order-draft flows wired in the UI |
| Voice | one-off `say` in a React component | TalkSession + SpeechQueue (one player), inline clips with fallback, commands, mutes, hold-to-talk, barge-in |

### 30-question replay (deterministic + mock model; per-question, denominator 30)
Answered from real tools with exact figures: 1(no daily data loaded: stated), 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 21, 25, 27, 28, 29(no stocktake in fixture: stated), 30 = 21.
Clarification: 23 (asks which supplier). Honest limitation text (data genuinely absent): 5 (no per-item last year), 19 (no day-level item sales), 20 and 26 (gross profit only per store), 22 (sales not flagged promotional), 24 (single-store user) = 6.
Not answered well: 2 (model narration is empty in the mock: figures only, the raw JSON leak is now suppressed), 14 (item_movers depends on the weekly store table, stale in this fixture, so the freshness gate refuses; item-level sales ARE loaded, so this is a gap: sales_compare cannot group by item) = 2.
Counts: 21 + 1 + 6 + 2 = 30. Live-model eval: NOT RUN (not authorised): UNVERIFIED.

### Remaining gates / not done
- GeorgeTalk has no component or browser test; no screenshots at three viewports; 390px not visually checked; accessibility of the new Talk switches unreviewed.
- Physical-device Android voice, microphone permission flow in the WebView (MainActivity has no custom permission handler; only manifest permissions): UNVERIFIED.
- Not built: rolling forecast backtests (MAE/bias/WAPE), budgeted recommendations in integer cents, daily_brief extension and opt-in monitoring, real-DB role fixtures for promo cost redaction (unit level only), quote follow-up lists, versioned prompt bundle check, synthetic 26-store load test, new observability fields.
- Q14 (declining items) needs an item group in ai_sales_series / sales_compare.
- The CI workflow is written, not run on GitHub.

### Unrelated-file preservation
src/ClosureUpload.tsx, src/LabelPush.tsx, src/ProductSizes.tsx still show only their pre-existing 6-line diff; src/lib/template*.ts untouched (untracked, as before).

### Rollback
Agents: ai_rollback_agent per agent (live versions are immutable). Database: drop table ai_actions and the ai_action_* functions (128), drop functions from 125/126/127. Code: files listed in git status (all uncommitted).

### Deployment readiness
NOT ready to deploy. Migrations 125-128 are unapplied to any real database; the live-model eval, device voice test, UI/screenshot checks and the items above are open. Android: the app needs rebuilding (web changes to George, Talk and styles; cap:sync done, debug APK built locally).

---
## Update after the completion pass
Results now: tsc clean; npx vitest run: 146 files passed / 6 skipped, 1,961 tests passed / 87 skipped, 0 failed; run-rebuild.sh EXIT 0 with e2e passed 45, failed 0, skipped 0 (floor 45); npm run build and cap:sync pass; Android debug APK rebuilt (assembleDebug OK).
Closed since the section above: Q14 (declining items now answered from item sales: sales_compare group_by item, migration 126 'item' group; e2e checks ELF001 -$1,200 and ELF002 -$800 and that risers are excluded; replay now 22 answered of 30), promo budgets in integer cents, forecast backtests (pure), daily-brief stock risks, opt-in briefing decision logic (pure), role fixtures against the real database, versioned-prompt coverage test, 30-store isolation test, scope chips and CSV export, Talk panel checked at 390px in a browser.
Still open (not done, not verified): live-model eval; real microphone/audio and physical Android voice; GeorgeTalk component test with a fake mic; screenshots of the full George UI at three viewports; backtest not exposed as a tool; briefing delivery/scheduling (push is off); observability additions; migrations 125-128 unapplied to any real database.
Rolling back migration 126 item group: re-run the older 126 text; no data is changed by any of these migrations.
