# Final remaining gaps (intelligence phase, completion pass)

Date 2026-12-17. Nothing was committed, pushed or deployed; no paid model provider was called; production delivery remains off.

## Verified at the end of the completion pass

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| Full `npx vitest run` | 152 files passed, 6 skipped; **2,031 passed, 106 skipped, 0 failed** (the 6 extra skips are the rebuild tests added below, which run only under `run-rebuild.sh`) |
| Rebuild suite on a fresh disposable database (migrations 001 to 130, built from scratch) | **64 passed, 0 failed, 0 skipped** (was 58: 5 new Q14 tests, 1 new Q24 test); item-sales, assortment and action SQL checks all passed |
| Deno type-check and smoke (`scripts/ai-deno-check.sh`) | passed, exit 0 |
| `npm run build` and `npm run cap:sync` | both exit 0. This pass changed server code only (`supabase/functions/_shared/ai`); the web bundle is unchanged, so **the Android app does not need rebuilding for it**. Not run on a device |
| Briefing schedule and delivery simulation | unchanged and passing (in-memory outbox) |

## Items that were partial, now done

1. **Q14 declining-sales edge cases** (`rebuild.e2e.test.ts`, real database, oracle in SQL):
   - New products, returns (negative sales) and ties, with the order fixed by code. A `$400 → $250` decline ranks above `$100 → $40`, and `$100 → $300` is not a decline.
   - An incomplete newest week is left out.
   - A missing newest detail week: George says "7 of 8", does not compare and shows no dollar figure.
   - Summary rows missing while the detail is fresh: the same declines.
   - Data three weeks old: a stated refusal naming the date of the newest sales.
   - The fiscal-year rollover from week 52 into week 1.

   One product change came from this. The stale-data message now says how old the newest data is ("the newest sales I have are from 18 Oct 2026"). It still gives no figure.
2. **Q24 authorised multi-store transfer** (real database, row-level security):
   - A manager made a member of a second store sees transfer options from that store only, never from a store they are not a member of.
   - Direct reads of the third store's stock and sales as that user return nothing.
   - The positive case, two stores both authorised, was already tested and still passes.
3. **Follow-ups in conversations** (`carry.ts`, new, wired into the orchestrator; 19 unit tests). Each follow-up is turned into a whole question, which then goes through every existing check as if typed:
   - a quote follow-up uses the quote's number;
   - "that supplier" uses the vendor;
   - a bare vendor number answers George's "which supplier?";
   - "keep it under $200" re-runs the vendor draft within that budget;
   - a time, or a change of time, sets the reminder that was just asked for;
   - "and Alpha?" re-asks with the store swapped (only stores the person can see);
   - "which weeks were those" gives the weekly view of the same range;
   - "say that again shorter" repeats the last reply, cut down, with no lookup.

   The chat now keeps the last lookup's arguments for every tool (never the store). Other changes:
   - Constraints now handle:
     - "not the ones on order";
     - "drop the stock limit but keep leaving out what's on order";
     - "which of those are on order / low";
     - "just the ones under 3 weeks" as weeks of cover, which fixes the wrong-answer defect B040.
   - "the XELF one" picks the item shown whose code starts with XELF, or asks which.
   - Several named codes are looked up together.
4. **Admin and multi-store overview** ("how are the stores going?", "whole business picture"):
   - Someone who sees several stores gets the stores side by side.
   - Someone who sees one store is told the answer covers that store alone, then gets its day plan or its at-risk stock.
5. **Draft with a budget** ("draft an order for ELFV01 but only spend $50") runs the budgeted vendor draft (the amounts are worked out in code).
   - A draft with no vendor and no item asks which supplier.
   - "put 6 on order" and "order the usual" ask which item or supplier.
6. **Wording**: shorthand and misspellings are now understood ("on po", "sles", "stok", spelt-out letters "E L F,"). Reminders always go to the planner, and "how much X1 do I have" goes to stock.
7. **Clarification figures re-measured** (Phase 8 partial): a clarification that ends in a question is now 50% of 6 on regression (was 16.7%) and 60% of 15 on blind (was 26.7%).

## Intelligence results (stand-in model only)

| | Baseline | Previous pass (v7) | Now (v8) |
|---|---|---|---|
| Regression 55, intent | 43.6% | 90.9% | **90.9%** (50 of 55 pass in `analyse55`, baseline 24) |
| Blind 198, intent | 35.4% | 62.1% | **74.2%** |
| Blind, tool choice | 48.2% | 60.4% | **69.5%** |
| Blind, filters kept | 42.3% | 55.6% | **68.1%** |
| Blind, numbers correct | 36.9% | 46.4% | **58.9%** |
| Blind, generic "did not quite get that" | 89 | 52 | **23** |
| Blind, multi-turn intent | – | 52 of 90 | **69 of 90** |
| Blind, single-turn intent | – | 71 of 108 | **78 of 108** |

These numbers have two limits:
- **The blind set is no longer fully blind.** The fixes in this pass were chosen by reading its misses. They are general mechanisms, not answers to individual questions, but a fresh held-out set is needed for an unbiased figure.
- **These numbers measure the rules, not a language model. Real-model accuracy is unmeasured.**

## Still not done, and why

1. **Real-model accuracy.** The harness, dataset, scorer, caps and guard are ready. No real model was run: paid providers are excluded, and local qwen3:8b is too slow on this machine. This needs your decision on provider and budget (`LIVE_MODEL_EVALUATION_GUIDE.md`).
2. **Briefing delivery to real people.** It is simulated only, and production delivery stays off by instruction.
3. **Android on a device**: built and synced, not run.
4. **Forecasting** on real data: synthetic benchmark only.

## Open defects found by the evaluation

- **An empty result with no date is reported as "That data is out of date".**
  - Seen for the item outlook ("forecast ELF001 for the next 13 weeks", "how long will the XELF one last").
  - Diagnosed: the scratch database has only one store-week row for Store A, so the outlook has no history and returns nothing undated. The freshness check reads that as stale.
  - The wording is wrong for that case. The item-outlook route was left as it was.
- **Procedure questions** (damaged delivery, refund) get "I could not confirm those figures against the data" when no manual matches.
- **18 blind questions that should be answered still get the generic reply.** Examples:
  - "how many weeks will that one last" after a list;
  - "compared with last year?" and "average sale per customer?" as follow-ups;
  - "what labels are waiting to print?";
  - "which supplier do we use for ELF001?";
  - long mixed questions.
- **B066** "just ELF001, both stores" (admin) now asks which store. Before, it answered with a wrong "no sales for ELF001" business total. That was not counted against v8, but it is still not a useful answer.
- **The scorer** flags the code-computed "11.1%" in the store sales report as ungrounded (B027, B188, B191). Quote questions B033, B034 and B159 expect a limit and get the safe "not found in your store".
- **Dataset caveats:**
  - nine store-level questions depend on the clock;
  - there is little store history in the fixture;
  - the promo fixtures belong to a store the test users cannot reach.

## Files in this pass (all uncommitted)

New:
- `carry.ts` and `carry.test.ts` (19 tests).

Changed:
- `constraints.ts`, `lingo.ts`, `clarify.ts`, `reference.ts`, `router.ts`, `plan.ts`, `orchestrator.ts`, `insightTools.ts` (a code tie-break when sorting);
- `one-item.test.ts` (two named codes are now looked up together, as one exact list);
- `rebuild.e2e.test.ts` (Q14 and Q24 tests).

The unrelated uncommitted files (`ClosureUpload.tsx`, `LabelPush.tsx`, `ProductSizes.tsx`, `template*.ts`) were left as they were.

## Release position

The work is safe to keep building on. It is **not** evidence that the assistant is ready on real models. Before any deploy:
1. Run the live evaluation (see the guide) on a fresh held-out set.
2. Decide the open items above.
3. Commit, then use the existing Deploy Supabase Action.

Production delivery of briefings stays off.
