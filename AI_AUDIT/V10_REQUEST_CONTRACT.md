# V10 BusinessRequest contract (version 1)

Code: `supabase/functions/_shared/ai/request.ts` (contract, validator, builders), `semantic.ts` (mode C). Tests: `request.test.ts` (24), `semantic.test.ts` (6) and the mode C end-to-end tests in `rebuild.e2e.test.ts`.

## What it is
One structured representation of what a person asked for. Text and voice use the same one (`channel: 'text' | 'voice'`; a spoken request is transcribed first, then read exactly like typed words). It is created three ways:

| Planner | Who writes the request | How it is checked |
|---|---|---|
| A (rules) | `requestFromConstraints(extractConstraints(text))` | built from the rules' typed constraints; round-trip tested on ten different requests |
| B (model-assisted) | the same builder, after the model rewrote the question and chose a tool | the plan is still held to the constraints read from the words |
| C (semantic) | **the model**, through one tool `submit_business_request` | strict runtime validation, then claim checks, then capability resolution |

## Shape
`{ v: 1, text, channel, objectives[], missing[], ambiguity[], references[] }`, each objective:
`id, kind (read | recommend | draft | order | reminder | explain | chat), domain, metrics, dimensions, selectors (item_prefix | item_code | description | vendor | category | division | store), filters (field, op, value), exclusions (on_order | zero_sales | blocked), period {weeks, compare}, sort, rank, budgetCents, forecastWeeks, output, dependsOn[], action {type, qty, itemCode, vendor, when}, needsConfirmation, evidenceRequired`.

Maximum 4 objectives, 6 selectors, 6 filters; periods 1 to 26 whole weeks; money in whole cents.

## What the model may NOT decide (server-controlled)
* **Who the person is, their roles, their stores:** there is no field for them. An unknown field anywhere (`storeId`, `roles`, `sql`) rejects the whole request (tested).
* **Confirmation and evidence:** `needsConfirmation` is forced true for any draft, order or reminder; `evidenceRequired` forced true for a read or recommendation, whatever the model wrote (tested).
* **Numbers it was not given:** `claimsOfItsOwn` rejects a period, rank, quantity, limit or budget that is not in the person's words, the chat or the notes (a fortnight, a month, a quarter and dollar amounts in cents are recognised). A code, range or supplier must appear in the conversation. A store selector must be a store the person can see.
* **Which tool runs:** `compileRequest` resolves each objective to a typed operation the person's assistants actually have (`planOf`), builds the arguments **in code**, and compares plan to request (`comparePlan`). A reminder is always made from the person's own words, never from a model's paraphrase.

## Validation outcomes
Invalid (shape, unknown field, bad value) → one bounded repair: the model is told exactly what was wrong and may try once. Still invalid, or the model gave no request → **fallback to mode A**, recorded in the trace as `planner_fallback`. A request that validates but needs something the data cannot give → said plainly (`unsupported`), never answered with something else. A request with a missing item or an ambiguous word → one targeted question.

## Comparing request, plan and evidence
1. **Request ↔ plan:** `comparePlan` (every constraint the contract holds must be in the arguments that will run: range, period, stock limit, on-order exclusion, supplier, cover limit).
2. **Plan ↔ the person's words:** the existing `checkPlan` in `execTool` holds the plan to the constraints (in mode C, those of the validated request's canonical wording).
3. **Plan ↔ evidence:** the existing `gateEvidence`: the result must report the filters it applied; a result that dropped one is not shown.
The trace stores the request in the model step's attributes (`request`, truncated to 1,500 characters, with `planner: 'C'`, `unsupported` and any `fallback` reason), and `plan_by` (`semantic`, `resolved`, `capability`, `objectives`).

## Known limits
* `compare: 'last_year'`, `forecastWeeks`, `rank`, `sort`, `category/division` selectors are part of the contract but few typed operations consume them yet; an objective needing one resolves to "not available" rather than an approximation.
* Mode C has been proven with a *scripted* model only (no live model was called). Real-model quality is unmeasured.
