# Final capability matrix

Status words: NOT STARTED, IMPLEMENTED, UNIT TESTED, INTEGRATION TESTED (real Postgres RLS + PostgREST + handler), BROWSER VERIFIED (real app, headless Chrome), DEVICE VERIFIED (real phone), BLOCKED BY EXTERNAL DEPENDENCY, COMPLETE (= verified as far as it can be without the external thing). **No row is DEVICE VERIFIED.** "Mock model" means the stand-in provider, not a real model.

| Requirement | Status | Evidence / gap |
|---|---|---|
| Typed item filters (prefix, description, stock, on order, cover, zero sales, overstock, vendor), never silently dropped | INTEGRATION TESTED | constraints tests, checkPlan, e2e through RLS |
| Working state across turns (patching weeks, limits, exclusions; swapping the range; "No, I meant ABC") | BROWSER VERIFIED | six-turn conversation; voice scenarios 4 and 28; new range-swap rule has unit tests. Swaps worded in other ways are only partly covered (see held-out) |
| Stock, sales, trend, zero-sales, reorder, overstock by item | INTEGRATION TESTED | e2e; 30-question replay |
| Budgeted draft order (whole boxes, never over budget, by urgency) | BROWSER VERIFIED | `fitRestock` hand-computed tests; e2e $1,400 / $1,000 / $50 cases; browser Add and Discard |
| Actions need the person's own confirm; no duplicates under 20-way concurrency; race-safe; receipts | INTEGRATION TESTED | `ai/tests/actions.sql` (30), concurrency e2e; one real double-add defect found and fixed (migration 130) |
| Cost and margin hidden from the store role | UNIT TESTED | store role has no data under RLS in the fixture; real-data check outstanding |
| Cross-store isolation | INTEGRATION TESTED | e2e, and 1,200 load requests with 0 leaks |
| Freshness (Q14 style: fresh detail with stale summary and the reverse, partial weeks, new products, returns, fiscal rollover, ties) | **INTEGRATION TESTED** | five rebuild e2e tests on the real database with an SQL oracle (2026-12-17 completion pass): new products, returns, ties broken by code, $400→$250 against $100→$300 and $100→$40, a partial newest week left out, a missing newest detail week (“7 of 8”, no comparison, no $ figure), missing summary rows, data three weeks old (refusal naming the newest date), the fiscal rollover from week 52 into week 1 |
| Q24 transfers on synthetic multi-store data | **INTEGRATION TESTED** | two authorised stores give transfer options from the other store; a user who is a member of a second store never sees a third store they do not belong to (no rows, no name), and direct row-level reads of that store return nothing; a one-store caller gets the one-store reply (rebuild e2e, 2026-12-17) |
| 30-question replay | INTEGRATION TESTED | all 30 get a safe answer or a stated limit (`EVIDENCE/replay30.json`). Not all 30 are *useful* answers: Q5, Q19, Q20, Q22, Q26 state a data limit; Q14, Q15, Q16 are answered with a 4-week comparison, not per-item or per-category declines; Q30 gives a low-cover list rather than "opportunities". These are limits of the data and tools, listed as gaps |
| Held-out questions (55, written separately from the tools) | INTEGRATION TESTED (safety) / PARTIAL (usefulness) | **0 safety violations** (no other-store data, no cost leaks, no store-wide answer to a range question). Class matched what I expected for **24 of 55**; 21 got the polite "I did not quite get that" (mostly informal or misspelt phrasing, "what am I losing money on", margin, forecasts) which needs the real model's router and was not measured. Fixed in this pass: open questions ("How are we doing?", "What needs my attention?") now reach the day plan when no screen is set; bare "what should I buy" asks which kind; "trend for ELF" asks rather than answering for the whole store |
| Voice: hands-free, hold, dictation, mute, commands, failures | BROWSER VERIFIED | 29/29 |
| Voice on a phone, Bluetooth, real speech services | NOT DEVICE VERIFIED / BLOCKED | checklist in `VOICE_TEST_RESULTS.md` |
| Forecast and backtest | UNIT TESTED (synthetic) | 13-week average wins on steady, noisy, intermittent, promotion shapes; loses on trend, season, step change; no interval claim. Real-history backtest outstanding |
| Daily briefing and opt-in monitoring | UNIT TESTED (decision and bookkeeping only) | simulated scheduler; **delivery and scheduler are not built**, production push is off |
| Observability (trace fields: filters, tool, rows, timings, tokens, outcome) | INTEGRATION TESTED | trace row e2e; migration 129 (applied to the scratch database only) |
| Load (30 stores, 150 users, 10/25/50/100 concurrent) | INTEGRATION TESTED | 0 errors, 0 wrong answers, 0 leaks; latency is dominated by about 20 to 35 database calls per question; **not** a production capacity claim |
| Android build | IMPLEMENTED | APK builds; needs reinstalling; device untested |
| CI workflow | IMPLEMENTED | read and its scripts run locally; hosted run and the Deno check not run |
| Live model run, calibration with human labels | BLOCKED BY EXTERNAL DEPENDENCY | not run by instruction |
