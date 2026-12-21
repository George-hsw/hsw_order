# V10 multi-objective business workflows

Example request: *"Check which products are running low, exclude anything already on order, prioritise promotional items, keep it within $2,000, spread it over the suppliers and remind me tomorrow to review the drafts."*

## How it runs
1. **Split into objectives** (words in modes A/B, the request's `objectives[]` in mode C): a recommendation (read), a draft per supplier, a reminder. Each is its own question with its own plan, evidence, confirmation and status. A reminder or order is never folded into another's text.
2. **Recommendation:** `reorder_for_items` for the person's range with the exclusion carried (`exclude_on_order`); the evidence gate refuses a result that dropped it.
3. **Drafts:** "draft orders for each supplier within $2,000" (plural / each / every / across suppliers) runs `reorder_for_items` with `multi=1`. `purchasing.ts` spends **one** budget across all suppliers, in whole cents and whole boxes, never over: promotional-cost lines first, then the fewest weeks of stock left, then item code (deterministic). It saves **one draft and one recorded proposal per supplier**; nothing is combined into a single order, and each is confirmed or declined on its own.
4. **Combined summary** (written by code from the allocation): how many drafts, suppliers, lines, units, the total spent of the total budget, and how many lines did not fit and are in no draft. Costs need a role that sees costs; a store-role person gets no budget spending, and is told why.
5. **Reminder:** made only from the person's own words, and only if the objective it depends on actually produced a draft; otherwise "I have not prepared the reminder, because it depends on a draft that was not prepared".
6. **Closing status:** each objective: done / prepared for you to confirm / not prepared, with the reason.

## Rules held by code, not by wording
* No claim of a proposal that was not created: the summary and statuses read from the tool results.
* Partial results are explained: lines left out for budget, a supplier with no cost on record, an item with no supplier.
* Independent confirmation: each supplier's draft has its own proposal id; confirming one does not confirm another (existing action guard, 20 simultaneous confirmations create one effect).
* All figures are computed by `purchasing.ts` / `budget.ts`; the model writes none.

## Promotional buys across all eligible suppliers
`promo_buys` with no supplier named reads **every** supplier that has promotional costs (up to 60), a few at a time, within a time budget; the best buy is the best across all of them; **any supplier not read when time runs out is named**, never silently dropped (already in the tool before V10; its coverage statement is part of the answer and tested). The multi-supplier budgeted draft above uses the same priority (promotional lines first).

## Tests
* `purchasing.test.ts` (6): never over budget for any budget, promo and urgency order, unpriced / unsupplied lines named, whole boxes, determinism, nothing fits.
* e2e (real DB, real RLS): MSP1/MSP2/MSP3 under three suppliers, MSP1 on promotion, $6,000 total: two or more drafts, one per supplier, each `proposed` (never applied), summary total equals the sum of the lines, the promotional line is served first, text says "separate draft orders ... of your $6,000.00 total budget"; the store role gets no spend.
* e2e compound request (mode C, scripted model): check -> draft -> reminder with dependencies; the reminder's status equals the draft's.

## Limits
* A multi-supplier draft needs the recommendation first in the same chat (it drafts "exactly the lines just recommended"), or a range the typed planner can read; a bare "draft orders for all suppliers" with no list and no range asks what to base it on.
* The one budget is allocated greedily by priority, not optimised (a knapsack could fit slightly more units for the same money). That is documented behaviour: predictable beats optimal for an order a person must check.
