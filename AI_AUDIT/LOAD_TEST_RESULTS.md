# Load test results

> **Status on 2026-12-17 (end of day):** these results are from pass 129 (early 2026-12-17) and were **not re-run** after the later intelligence phase and completion pass. Those passes changed server code only (`supabase/functions/_shared/ai`: follow-ups in `carry.ts`, constraints, routing, clarifications, the stale-data wording); the web bundle is unchanged. The request path now includes the follow-up step (`carry.ts`, no database calls) and the store-overview step; the load test should be re-run before quoting these figures for the current code. Current overall status: `FINAL_REMAINING_GAPS.md`.

Status: **INTEGRATION TESTED on one machine. This is not a production capacity claim.**

## What was run
- Harness: `ai/tests/load/load.cjs` (data: `ai/tests/load/seed.sql`). Output: `AI_AUDIT/EVIDENCE/load-results.json`.
- Target: the real `handleChat` (router, planner, tools, guards, templates, trace writer) behind a local HTTP stand-in (`ai/tests/ui/ui-server.ts`), calling the real Row Level Security through PostgREST into a disposable Postgres 17 in Docker. The model provider is a stub that answers instantly.
- Data: 30 synthetic stores, 150 synthetic users (5 per store: 2 managers, 3 store-role staff). Store *n* sells ELF001 for n x $100 a week, so its 8-week ELF total is n x $800 and no other store's. A cross-store leak is therefore visible as another store's total in an answer.
- Mix (300 requests per level, users chosen round-robin across all 150): 2 simple questions (my reminders; items with under two weeks of stock) and 3 complex ones (ELF 8-week sales; ABC with fewer than 25 on hand; weekly sales chart by category).
- Concurrency 10, 25, 50, 100. Warm-up request not counted. Single run of each level.
- Where the load generator, the stand-in backend, PostgREST and Postgres all share one Windows laptop (Docker Desktop). The numbers below include that contention.

## Results
| Concurrency | Throughput | p50 | p95 | p99 | max | Errors | Timeouts (30 s) | Wrong answers | Cross-store leaks |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 18.6 req/s | 514 ms | 781 ms | 873 ms | 955 ms | 0 | 0 | 0 | 0 |
| 25 | 13.5 req/s | 1,780 ms | 2,459 ms | 2,726 ms | 2,866 ms | 0 | 0 | 0 | 0 |
| 50 | 12.6 req/s | 3,779 ms | 4,724 ms | 5,090 ms | 5,306 ms | 0 | 0 | 0 | 0 |
| 100 | 11.7 req/s | 7,803 ms | 10,332 ms | 11,626 ms | 12,494 ms | 0 | 0 | 0 | 0 |

- Simple and complex questions cost about the same here (p95 at c=10: 740 ms simple, 805 ms complex), because a question is mostly database round trips, not computation.
- Correctness under load: every manager's answer contained that store's own total; every store-role user got the plain "no item sales loaded" answer with no dollar figure (store-role staff have no sales view under RLS, a design decision, see the permissions report). **0 wrong answers and 0 cross-store leaks in 1,200 requests.**

## What the numbers say
- Throughput peaks near 13 to 19 questions per second on this machine and then stays flat; latency rises in proportion to concurrency. That is a saturated pipeline (queueing), not failures: no errors and no timeouts at any level.
- Cost of one question (measured with `/__calls`, a manager of store 4): 20 database calls ("My reminders") to 35 ("items with less than two weeks of stock"); the ELF sales question is 29 (8 of them are per-week coverage checks on `sales_item_week`, 3 are separate `ai_settings` reads). At about 13 questions a second that is roughly 370 REST calls a second.
- Database: 8,300 to 8,500 transactions per level, buffer hit 100 percent, peak 17 connections. Postgres peaked near 380 to 450 percent CPU and PostgREST near 600 to 740 percent (percent of one core, so both were using several cores): the work is spread over the database tier and the REST layer, not one hot query.
- Backend process (the stand-in running the real handler): 290 to 370 MB resident, 15 CPU-seconds per 300 requests.

## Separating mocked model latency from backend latency
The provider stub answers in about 1 ms, and these questions are written by code templates with no model call, so **there is no model latency in these numbers at all**. Server-side traces (`ai_traces`, migration 129 columns) for the 1,206 requests: average total 1,261 ms, average tool (database) time 845 ms, mocked model time about 1 ms, p95 total 3,893 ms, p95 tool 3,007 ms. A real model adds its own time on top for model-written answers; that is NOT measured here.

## Not measured or not claimed
- Real model latency and cost under load (live model track not run).
- Production database size, network latency, Supabase edge-function cold starts and concurrency limits, PostgREST pool settings. The production tier is different hardware.
- Sustained load over hours, memory leaks, noisy-neighbour effects.
- The first six-question voice path under load (audio and speech endpoints were not part of this mix).
- Provider rate limits and the per-user and per-store usage caps (the harness lifts the per-minute limit).

## Candidate optimisations (not done, not asked for)
1. Read the three `ai_settings` switches in one call (tried, then reverted: it broke the handler tests' hand-made database fake, and saves 2 of about 30 calls).
2. Replace the per-week `sales_item_week` existence checks (8 calls for 8 weeks) with one grouped query.
3. Cache `ai_models`, `ai_agents`, `ai_settings` for a few seconds per function instance.
