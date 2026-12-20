# George V10.1 — Final report (2026-12-18)

## Status

**The locally achievable work is finished. Real-model quality is still unmeasured, so this is not a release recommendation.** Nothing was committed, pushed or deployed, no production database was touched, no external message was sent and no paid model was called.

## Phases

| Phase | Result |
|---|---|
| 1 Fixtures and environment (R-12) | Done: retail environment with negative controls; agents reach release configuration through the real gate |
| 2 Multi-objective (R-04) | Done for multi-part read requests. Drafting customer reminders from overdue invoices is **not** built |
| 3 Pending requests (R-05) | Done for draft orders; other unfinished requests use the older carry |
| 4 Cancellation (R-07) | Done; see `V10_1_CANCELLATION_RESULTS.md`. A call already running is not killed, its result is dropped |
| 5 Analytics and explanations (R-06, R-09) | Breakdown tool done (planner modes B and C only); two limits explained in full. Item-level prior-year sales remain unavailable |
| 6 Ordering strategies (R-10) | Done; greedy orders, never described as optimal |
| 7 Live-model preparation | Done: configuration, commands, spend ledger at $0. **Live configuration unverified** |
| 8 Independent evaluation pack | Done, including identifiers. The independent dataset itself must be written by someone else |
| 9 Regression | Below |

## Final regression (on the final code, local only, mock model)

| Check | Result |
|---|---|
| Type check, Deno check | pass |
| Unit suite | 2,194 passed, 137 skipped, 0 failed (6 files skipped) |
| Database, SQL checks, end to end | 95 of 95; assortment, action and cancellation checks passed |
| Access-control SQL (`run-local.sh`) | all passed. Run before the last message-wording change, which does not touch SQL |
| Web build, Capacitor sync | pass |
| Android debug build | pass. Built before the last change, which is server-only |
| Browser voice | 33 of 34 in the full run; scenario 35 failed once, passed twice alone: **intermittent, unresolved** |
| Draft, multi-supplier draft | 8/8, 8/8 |
| Screenshots | 42, none with sideways scroll |
| Load | 10 to 100 simultaneous questions: 0 errors, 0 wrong, 0 cross-store leaks; median about 8 s at 100 |
| Forecast comparison | identical to the earlier result |

Browser, load and forecast checks also ran before the last wording change. The real-model latency benchmark (`run-bench.sh`, `run-live.sh`) was **not run**.

## Evaluation datasets

| Set | V10 final | V10.1 |
|---|---|---|
| Blind 198 turns, planner A / B / C | 127 | 129 / 129 / 129 (79 of 135 conversations) |
| Sealed 151 | 133 | 133 (83 of 101) |
| Regression 55 | | 51 (47 conversations) |
| Replay 30: voice-suitable, ungrounded figures | 70%, 1 | 70%, 1 |

The +2 on the blind set is the environment correction (B184, B185), not better reasoning. Planner modes score the same because the model is a stand-in.

### Blind set, reported separately

Passing 129: correct answers 74, honest limitations 32, correct actions 7, appropriate clarifications 5, other 11. Failing 69 (a turn can have several kinds): incorrect figures or answers 43, wrong scope 20, missing answer 16, wrong clarification 11, refused a supported request 7, unsupported claim 6, unhelpful clarification 4, missing objective 3. By cause: product 48, mock limitation 15, disputed label 5, missing business data 1, fixture error 0. All 20 wrong-scope turns are explained one by one in `V10_1_FAILURE_RECONCILIATION.md`.

## Found and fixed during this regression

The longer limit explanation (R-09) made three spoken answers too long (voice-suitable 70% to 60%) and put a bare number in one. It was shortened and a length test added; the figures are back to the V10 values.

## Open, in priority order

1. B083/B084: the plain draft path says there is nothing to draft while the reorder recommendation has an item for that supplier.
2. B113/B177: "stock that never sells" is refused although the data can answer it.
3. Follow-ups such as "that one" or "the second one" are not resolved by the rules (11 wrong-scope turns).
4. Voice scenario 35 timing.
5. Real-model behaviour, live registry and agent registrations, migrations on a copy of live data, real devices.

## Exact next step for real-model evaluation

On this machine, free and local (needs a few GB of free memory; it was as low as 1.3 GB today):

```bash
ollama pull qwen3:8b
bash ai/eval/compare.sh --provider ollama --model qwen3:8b --tag ollama-qwen3-8b
```

Then reconcile as in `V10_1_LIVE_EVALUATION_COMMANDS.md` §2. A hosted run needs a person to authorise money in the ledger first (§3).
