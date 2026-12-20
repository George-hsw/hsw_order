# AI_FAILURE_ANALYSIS.md

Part of [AI_CURRENT_ARCHITECTURE_AUDIT.md](AI_CURRENT_ARCHITECTURE_AUDIT.md) (section 15). Audit date 2026-12-16, branch `mobile-capacitor`, HEAD `b1bd548b`.

## 0. Method and evidence labels

No production data, no production logs, no paid model and no network call was used. What was actually run:

- **EXECUTED** = the repository's real TypeScript was executed locally with `vite-node` (scratch scripts kept outside the repo, in the session scratchpad; `git status` before and after is identical). This covered the deterministic layers only: `keywordRoute`, `splitQuestion`, `rulePlan`, `forItem`, `structure`, `periodOf`, `parseReport`, `checkInput`, `forModel` and the `promo_buys` template. No model, no database.
- **READ** = established by reading the source (file:line given).
- **HYPOTHESIS** = plausible, not demonstrable from this checkout (needs the live database, live model, or deployed code).
- Full repo test run: `npx vitest run supabase/functions/_shared/ai src/lib/ai`: **82 files passed, 5 skipped; 1,263 tests passed, 42 skipped, 0 failed** (53 s). The skipped ones are the live-model, real-Redis and real-database suites.

A real conversation trace was **not** available: `ai_audit`, `ai_traces`, `ai_spans` live in the production database, which was not queried (rule: no sensitive production logs). So no actual `trace_id` for either failure was inspected.

---

## FAILURE CASE 1: "What are the best promo buys?" → "Try again"

### 1.1 Where the words "Try again" come from (READ, confirmed)
Three sources can put "Try again" on a George turn:

| Source | Text the person sees | Condition |
|---|---|---|
| `errors.ts:29` `tool_failed` | "That data is unavailable right now. Try again in a moment." (retryable) | a tool threw or timed out (`orchestrator.ts:244-250`) |
| `handler.ts:72` | "George could not answer. Please try again." (HTTP 500) | an exception escaped `handleChatInner` |
| `George.tsx:403` | a **Try again button** under any turn with `failed: true` | any SSE `error` event with `retryable !== false` (`George.tsx:256`) |

For this question the first is the only one reachable without a model failure: `promo_buys` is `templateOnly` (`tools.ts:534`), so there is **no answering-model call** and therefore none of the `model_*` errors (which also say "Try again") can occur at that stage.

### 1.2 Stage-by-stage trace (stages 1-17 as requested)

| # | Stage | What happens | Status |
|---|---|---|---|
| 1 | Frontend payload | `ask()` POSTs `{message, chat_id?, page?, store_id?, screen_changed?, vendor_no?}` (`src/lib/ai/chat.ts:72`). Only the chat id travels; history is never sent. | READ |
| 2 | Endpoint | `ai-chat` edge function, deployed `--no-verify-jwt` (`deploy-supabase.yml:81`); it authenticates itself with `auth.getUser(token)` (`handler.ts:81-83`). | READ |
| 3 | Intent / route | `checkInput` passes; `keywordRoute("What are the best promo buys?")` = **orders** via the `promo…buys` regex (`router.ts:11`). | **EXECUTED** |
| 3b | If `ai_settings.understand='on'` (migration 121 turns it on from 2026-12-16; live state UNVERIFIED) | first, one `chat-primary` call with tools (`understand.ts:114`, ≤8 s, 400 tokens). If it returns `promo_buys` the step is `{tool:'promo_buys', agent: orders}`; if it fails or returns anything unsafe it returns `null` and the rule path below runs. | READ |
| 4 | Agent | orders (`orchestrator.ts:206-210`); `canUseAgent` requires role store/manager/area/ops/admin (`046`). | READ |
| 5 | Prompt | **None for this tool.** `templateOnly` ⇒ the answer is the code-written template (`orchestrator.ts:339-343`); the orders prompt is never sent. | READ |
| 6 | Tools offered | orders agent: `get_orders, get_stock, find_items, draft_order, promo_buys`. | READ (migrations) |
| 7 | Tool chosen | `rulePlan` matches the first rule in `RULES` (`plan.ts:28`) ⇒ `{tool:'promo_buys', args:{}, narrate:'template', by:'rule'}`. | **EXECUTED** |
| 8 | Arguments | `{}`; if the person has a vendor on screen `vendor_no` is injected (`orchestrator.ts:326`). | READ |
| 9 | Validation | `forItem`: no item code → unchanged; `structure`: no periods; `checkToolArgs`: `store_id` forced from session, `limit` = 40 (`guards.ts:130-147`). | **EXECUTED** (forItem/structure) |
| 9b | Store gate | `promo_buys` has no `whole`, so a person who sees many stores and has not named one gets `WHICH_STORE` ("Which store? That one is worked out one store at a time…") rather than a failure (`orchestrator.ts:232-233`). | READ |
| 10 | Backend params | `store_id`, optional `vendor_no`. | READ |
| 11 | Query construction (`tools.ts:535-585`) | (a) `sync_runs` newest OK row; (b) `store_stock` where `store_id = X and cost_promo_until >= today and store_cost > 0`, paged by `allRows`; (c) **per vendor** RPC `ai_order_inputs(p_store, p_vendor)` (13 weeks of item sales for that vendor's items); (d) `items.status` for the codes (batches of 200); (e) `promoBuys()` maths; (f) **INSERT into `ai_drafts`** as the caller. | READ |
| 12 | Filters applied | store, promo-active date, store cost > 0, vendor if named, blocked/`noOrderReason` vendors/status excluded. | READ |
| 13 | Result structure | `{rows: PromoBuy[] (<=40), as_of, row_count, summary{lines,units,total_saving,other_vendors,after_weeks}, note?, draft{id,…}}` | READ |
| 14 | Response generation | `template(shown)` where `shown = forModel(full)`. **See defect D1 below.** | **EXECUTED** |
| 15 | Output validation | `checkOutput(text, …, relevance:false)` (template path) passes: figures come from `summary`; no code check problem. | READ |
| 16 | Frontend | `tool_end` carries the full result incl. `draft`; George draws a draft card with "Add to my order" (`George.tsx:249`); an `error` event instead sets `failed:true` and shows the message with a **Try again** button (`George.tsx:256, 403`). | READ |
| 17 | Failure location | see 1.3 | |

### 1.3 Why "Try again" appeared: root-cause assessment

**C1. Tool timeout from unbounded vendor fan-out (strongest evidence, but not provable here).** Before `b1bd548b` (2026-12-16 14:14) `promo_buys` read **up to 25 vendors in one `Promise.all`**, each an `ai_order_inputs` RPC that aggregates 13 weeks of item sales (`git show b1bd548b -- tools.ts`: `const vendors = [...new Set(...)].slice(0, 25)` then `Promise.all(vendors.map(... ai_order_inputs ...))`). The tool is wrapped in `withTimeout(…, tool_timeout_s × 1000)` with the default `tool_timeout_s = 10` (`045_ai_foundations.sql:50`, `orchestrator.ts:242`), retried once (`orchestrator.ts:243`). A timeout becomes `tool_failed` ⇒ exactly the text the user reports. The developer's own commit message states the same symptom ("ran past the tool time limit ('That data is unavailable right now')") and the fix: read at most 6 vendors, 3 at a time (`PROMO_VENDORS = 6`, `PROMO_AT_ONCE = 3`).
- **CONFIRMED:** the old code shape, the 10 s default, the retry, and that a throw/timeout maps to the reported wording.
- **NOT CONFIRMED:** that this is what happened on the reporter's request. Pre-fix failures were logged without the reason (`why` was added by the same commit, `orchestrator.ts:247`), so the production audit rows for the failure will not distinguish a timeout from a database error.
- **Deployment state: UNVERIFIED.** The fix is commit `b1bd548b` on local branch `mobile-capacitor` (3 commits ahead of its remote) and as `25c46c35` on `origin/main`. Whether the `Deploy Supabase` GitHub Action has redeployed `ai-chat` since 2026-12-16 14:14 could not be checked (`gh` is not installed on this machine).

**C2. An exception on the write path (HYPOTHESIS, not reproduced).** `promo_buys` is the only read-looking tool that also **inserts** (`tools.ts:571`). The `ai_drafts` insert policy requires `store_id in (select my_store_ids())` (`056_ai_order_context.sql:77`). `my_store_ids()` returns every store only for an **admin** (`038_must_change_password.sql:67-75`); an operations or area person looking at a store they are not a member of would fail the policy, `ok()` would throw, and the turn would end with the same "Try again". Needs the live RLS to confirm. `ai/tests/rls.sql` was not run.

**C3. Other thrown errors** from any of the ~6 `ok()` calls (any PostgREST error becomes `throw new Error(error.message)`, `tools.ts:37-41`), a transient database error, or an `ai_order_inputs` plan that is slow under load. HYPOTHESIS.

### 1.4 Defects found on the same path even when it does not time out (EXECUTED)

**D1. The answer text names the wrong vendor and drops the "other vendors" note.** In the normal path the template is called with the **minimised** result (`orchestrator.ts:335, 339`: `shown = forModel(full, def)`, then `template(shown, asked)`). `forModel` keeps only `rows, as_of, row_count, report, exact, summary` and only the `modelFields` columns (`minimise.ts:20-28`). `promo_buys.modelFields` has no `vendor_no` (`tools.ts:529`) and `note` is not copied. Executing the real code with a synthetic result:

```
SHOWN KEYS [ 'rows', 'as_of', 'row_count', 'summary' ]
TEMPLATE(shown): Best promo buys for undefined: 1 item, 12 units, saving $12.00 against the normal cost, ... Nothing is ordered until you tap Add to my order. ...
TEMPLATE(full) : Best promo buys for V100: 1 item, 12 units, ... Other vendors with promo buys: V200 (3 items, save $40.00). Ask for "best promo buys for" a vendor to draft theirs. ...
```
So even a successful answer says "Best promo buys for undefined", and the sentence that tells the person other vendors exist, or (after the b1bd548b fix) that vendors were **not read**, never reaches them. `promo-tool.test.ts` asserts `r.note` and `rows[0].vendor_no` on the raw `run()` result, not on the minimised path, so CI does not catch it. The output guard cannot catch it (the word "undefined" is not a figure). **CONFIRMED by execution of the real `forModel` and `template`; the orchestrator call order is READ.** (The same class of defect should be checked for any other `template` that reads a field outside its own `modelFields`; the ones read in this audit (`get_stock`, `get_orders`, `find_quotes`, `draft_order`) do not have it.)

**D2. "Best" is defined by total saving only** (`promo.ts: promoBuys`, sort by `total_saving`) and the answer covers one vendor (the one saving most, or the named one), not the store. Not a failure but it determines what "best promo buys" means; there is no explanation in the answer of which vendors were skipped (see D1).

**D3. No clarifying behaviour.** If nothing is on promotion the fixed reply is `whenEmpty` (`tools.ts:533`): honest and specific. If the tool throws, the person is only told to retry; there is no partial result and no explanation of which data was missing.

### 1.5 Earliest point the expected behaviour can diverge
The earliest divergence is **stage 11, the tool's own execution** (vendor fan-out exceeding the 10 s tool limit, or an RLS/DB exception on the draft insert). Routing, planning and argument validation are correct for this question (EXECUTED). The earliest *wrong-by-construction* point for a successful run is **stage 14** (D1).

---

## FAILURE CASE 2: "What are the sales of items starting with ELF over the last 8 weeks?" → store-wide sales

### 2.1 Executed result (deterministic layers, real code)

| Layer | Result |
|---|---|
| `checkInput` | passes |
| `keywordRoute` | **sales** (`\bsales?\b`) |
| `splitQuestion` | none |
| `itemsIn(question)` | `[]`: the item-code pattern needs 2-5 letters **plus 3-7 digits** (`catalogue.ts:55`), "ELF" has none |
| `rulePlan` | `{tool:'sales_trend', args:{weeks:8}}` from the "last N weeks" rule (`plan.ts:50`) |
| `forItem` | unchanged (no item codes) |
| `structure` | `{weeks:8}` |
| `parseReport(question, dims)` | `null` (not a report question: no vendor/category/division/status named) |

Variants run: "Show sales of ELF items over the last 8 weeks." → same `sales_trend {weeks:8}`; "Show weekly sales trends for ELF products." → `sales_trend {weeks:8}`; "Compare ELF sales against last year." → `compare_weeks {}`; "Show sales of items starting with ELF." and "Show the top 10 ELF products by revenue." → **no rule matches** (plan = null, so the small model plans). In every one of them the string ELF is **not present in the plan or its arguments**.

### 2.2 Stage-by-stage (stages 1-17)

| # | Stage | Finding | Status |
|---|---|---|---|
| 1-2 | Payload / endpoint | as case 1 | READ |
| 3 | Intent | keyword → sales | **EXECUTED** |
| 3b | If understand is on | `chat-primary` is shown 8 sales tool specs rewritten by `offer()` (no `words` param) and picks a tool + a `question`; the arguments it supplies are then discarded in favour of the rule's if the rule picks the same tool (`understand.ts:165-167`), otherwise they are cleaned by `cleanArgs`, which **silently drops** any key the tool does not declare (`plan.ts:118`). A prefix argument cannot exist because no tool declares one. | READ |
| 4 | Agent | sales | |
| 5 | Prompt | for a model-narrated tool: `sales@1.2.0` + `STYLE_RULE` + earlier turns + `Data returned by sales_trend … (use only this):` + JSON of 26 allowlisted week rows (fields `fy, week, ty_sales, ly_sales, vs_ly_pct, vs_ly_direction`) | READ |
| 6 | Tools available | `get_sales_report, avg_sales, get_item_sales, compare_weeks, sales_trend, item_movers, item_outlook, sales_outlook` | |
| 7 | Tool selected | `sales_trend` (rule) | **EXECUTED** |
| 8 | Arguments | `{weeks: 8}` | **EXECUTED** |
| 9 | Validation | `checkToolArgs` accepts it; an unknown param such as `prefix` would be **rejected** here (`guards.ts:134`) on the open tool-loop path, but **silently dropped** earlier on the planner/understand paths (`plan.ts:118`): two different behaviours for the same mistake | READ |
| 10 | Backend params | `store_id`, `weeks` | |
| 11 | Query | `weekRows(store, 8)` = `select fy,week,ty_sales,… from store_week where store_id = X order by fy desc, week desc limit 8` (`tools.ts:77-78`). The table is store × week; **it has no item dimension at all** | READ |
| 12 | Filters applied | store, last 8 loaded weeks. **No ELF filter** (none exists) | |
| 13 | Result | `{rows: 8 weekly store totals + total/avg/best/worst summary}` | |
| 14 | Response | `sales_trend` has no template, so a model writes it. This wording has no "trend/why/compare" word, so `pickTier` chooses the standard tier (`chat-primary`, 800 tokens; `tier.ts:11-19`); a question that did say "trend" would use the `think` alias if one is active. Prefix "For <store>:" is only added in the many-store mode (`orchestrator.ts:290`). The answer reads like a sales trend for the store, with nothing saying ELF was ignored | READ |
| 15 | Output validation | every figure comes from the data ⇒ passes. **No check compares the answer or the tool's filters with the user's constraints**; "ELF" is in the question so it even counts as allowed evidence text (`guards.ts:228`). Confidence 0.8 × path model − 0 (rule plan) = 0.80 ("medium"), above the 0.55 hold-back (`confidence.ts`). | READ |
| 16 | Frontend | text + a sales trend chart (`chartFor`) | |
| 17 | Failure location | stages 3b/7 (planning), and the absence of any filter in the tool layer | |

### 2.3 Confirmed root causes (all READ, the first also EXECUTED)
1. **There is no structured representation of the request.** The only things extracted from words are: item **codes** (letters+digits), vendor/category/division/status names (`report.ts parseReport`), a period (`period.ts`), and a store (`scope.ts`). "Items starting with ELF" (a prefix), "containing bamboo" (description substring), brand, promo status, stock thresholds, "zero sales", or exclusions have **no slot** anywhere between the question and the database. (`grep -riE "starting with|starts with|begins with|prefix"` over `_shared/ai/*.ts` excluding tests finds nothing relevant.)
2. **No tool can filter by item-code prefix or description.** `ai_sales_report` (the only filtered sales query) accepts vendor, category, division, status (`084_ai_sales_report.sql:3-39`). `get_item_sales` takes a single exact `item_code` and returns the top/bottom 10 for the store (`tools.ts:260-290`). `find_items` does substring matching but returns catalogue rows with price, never sales, capped at 10 (`tools.ts:435-453`).
3. **A rule pre-empts the model.** `/\blast (\d+|few) weeks\b/` routes any "last N weeks" sales question to the store-level `sales_trend` regardless of the entities in the sentence (`plan.ts:50`). Rules run before the planner model (`orchestrator.ts:304`), so the model is never consulted on this wording.
4. **No post-condition check.** `checkOutput` (`guards.ts:212-257`) validates figures against data, item codes against evidence, markup, other stores and relevance by word overlap (≥8% content-word overlap, skipped for templates). It never asks "did the data returned correspond to every constraint in the question?".
5. **Silent narrowing-loss in two places:** `cleanArgs` drops unknown keys from a model's plan (`plan.ts:118`), and the tool-loop rejects them (`guards.ts:134`) with a message the person reads as "I could not run that lookup. Try asking in a different way." (`orchestrator.ts:153`).

### 2.4 Hypotheses (need the live model and data)
- H-A (understand on): the model may pick `get_item_sales` and put `ELF` in `item_code`. `checkToolArgs` accepts it; `reportFor` returns null because `item_code` is a string (`tools.ts:154`); the code filters `r.item_code === 'ELF'` ⇒ no rows; `didYouMean('ELF')` returns '' because the code has no digits (`tools.ts:69`) ⇒ the person would hear "I do not have item sales for that in that period." That would be a *different* symptom from the one reported (whole-store sales).
- H-B: the model may pick `get_sales_report` with the question as `words`; `parseReport` returns null, so the code returns the store's weekly total (the "entire store's sales" symptom).
- H-C: if a real category or division were literally named "ELF" (case-insensitive, ≥3 characters, appearing as a whole word), `parseReport` would apply it as a category filter (`report.ts:24`). Whether `ai_sales_dimensions()` contains such a value is unknown (needs the live `items` table). If it did, this question would work for that dimension; the reported failure suggests it does not.
- Which path the live request took is **UNVERIFIED**: it needs the `ai_spans` rows for that `trace_id` (`route`, `plan`, `tool`, `model`).

### 2.5 Earliest point of divergence
**Planning, specifically the first moment a decision is made on words: `rulePlan` (`orchestrator.ts:304`) or, when understand is on, the understand call (`orchestrator.ts:176`).** The ELF constraint is already lost there, because no plan/argument schema can carry it. Architecturally the earliest cause is stage 8: the tool parameter schema has no filter slot, so even a perfect planner could not express the request.

---

## Related failures found while tracing (EXECUTED unless noted)

| Question | Routed to | Result | Problem |
|---|---|---|---|
| "Create a chart of weekly sales by category" | `sales_trend {weeks:13}` | store-level weekly line | "by category" dropped (`plan.ts:34-36`) though a category report exists (`ai_sales_report`) |
| "Which products have stock but no sales in 90 days?" | `keywordRoute` = **tie** (sales/orders) → router model | unsupported anyway | no tool; also "90 days" is `periodOf` = other |
| "Which items have declining sales?" | sales, no rule → planner model | probably `item_movers` (latest week vs previous only) | not a trend per item |
| "Compare the last four weeks with the previous four." | route = null | planner/clarify | `compare_weeks` compares only latest week vs previous week and vs last year |
| "Only show items with less than 5 units in stock." | orders → `get_stock {}` | 20 lowest-stock items, no threshold | the number 5 is not used |
| "Which of these should I reorder?" | orders → `get_orders {}` (`NEEDS_ORDERING` rule) | store-wide needs by vendor | "of these" (previous result) is not carried |

See [AI_CAPABILITY_MATRIX.md](AI_CAPABILITY_MATRIX.md) for all 30.
