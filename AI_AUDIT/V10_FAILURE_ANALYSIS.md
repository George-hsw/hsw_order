# V10 failure analysis: wrong-scope and incorrect answers on the 198-turn blind set

Provider: **mock stand-in model** (it repeats the question and chooses no tool). Every figure below is a *mock* result: it measures the code, not a language model.
Scorer: strict-2 (`ai/eval/strict.ts`); labels untouched (`ai/eval/strict-labels.json`); the dataset hash is recorded in each `strict2-rescore.json`.

| Run | Evidence folder | Turns passed | Conversations passed | Wrong-scope turns |
|---|---|---|---|---|
| V9 final | `eval-blind-mock-v9` | 117 / 198 | 70 / 135 | 28 |
| V10 start (same code, V10 DB) | `eval-blind-mock-v10-base` | 117 / 198 | 70 / 135 | 28 |
| After entity resolution, routing, lexicon (p1a) | `eval-blind-mock-v10-p1a` | 126 / 198 | 76 / 135 | 20 |
| Final V10, planner A / B / C | `eval-v10-planner-A/B/C` | **127 / 198** | **77 / 135** | **20** |

Planner modes A, B and C score identically **on the mock**, by construction: the mock never produces a tool choice (B) nor a structured request (C), so B and C fall back to A, and the trace records that fallback. This says nothing about how B or C behave with a real model (see `V10_PLANNER_COMPARISON.md` for what *is* proven, with a scripted model).

## What changed the result (general mechanisms, none per question)

| Mechanism | Category it removes | Where |
|---|---|---|
| Data-checked entity resolver: a bare, lower-case, short or misspelt word is looked up in the person's own authorised stock (exact code, code prefix, description, supplier). One clear reading: used and *said*; materially different readings: one question; none: says nothing in their stock matches; never guessed | entity extraction, intent interpretation | `entities.ts`, migration `131_ai_resolve_term.sql`, `orchestrator.ts` |
| Router: a question that names its own range plus a measure goes to sales or orders by code | routing | `router.ts` |
| Intent lexicon: "dead stock", "never sell", "do I have", "how much ... left" | intent interpretation | `constraints.ts` |
| Capability matcher: when no rule and no model chose a lookup, the catalogue's own words choose a *clear* winner that needs nothing but the question | tool selection | `matcher.ts` |
| Mode C validated request: the plan is held to the request's canonical wording rather than the rules' second reading of loose words | intent interpretation | `semantic.ts`, `orchestrator.ts` |

**Method and its limit.** Each turn was classified by reading its reply against its label and its conversation. Turn-by-turn tracing through the pipeline was done for the entity, routing, lexicon and labels/quotes-agent clusters (reproduced in isolation). The remaining rows (label defects, fixture data, aggregation, draft carry) are **provisional**: classified from the reply text and the scratch data, not individually traced. They are the first thing to confirm with a real-model run.

## The 71 turns that still fail (mock run, planner A), by root cause

Computed from `strict2-rescore.json` and the reply text: **13** of the 71 follow an earlier failed turn of the same conversation (a cascade), **58** are the first failure in their conversation.

| Root cause (the brief's categories) | Turns (examples) | Honest status |
|---|---|---|
| **Mock provider limitation** — the question needs the model to choose a tool or write a rewrite, and the stand-in does neither (reply: "did not quite get that") | 18 turns, e.g. B007, B022, B023, B041, B042, B047, B048, B051, B066, B071, B103, B104, B135, B164, B176, B198 | Not a code defect. Needs a real model run (runbook). The capability matcher removes the ones whose agent has the tool released |
| **Environment: tool not released to the agent in the scratch database** (labels agent allows only `list_label_types`; quotes agent lacks `quote_help`) | B184, B185, B186, B187, B189 | Release state, not code. The same questions are answered where the agent carries the tool (production agents) |
| **Evaluation-label defects or label/behaviour disagreement** (reviewed, expectations *not* changed) | B024 and B126 (expected clarify vs. a clarification asking for the *time*, which is also a clarification), B119 (expects a number, the design refuses absurd quantities), B155 (forbidden wording check on a refusal that names the missing data), B172 ("bye" reply wording), B085/B046/B173/B193/B052 (broad "how are we doing" turns the data cannot answer beyond today's attention list) | Left as failing. Counted as failures |
| **Missing data in the scratch fixture** (no quotes/invoices seeded, no overdue invoice, week 45 not loaded, Charlie Store) | B033, B034, B035, B159, B183, B028, B029, B038, B044, B151 (forecast data stale), B192 | The behaviour is correct (says so, never substitutes); the label expects a populated fixture |
| **Lost conversation state / references** — the previous turn failed, so there is nothing to refer to | the 13 cascade turns, e.g. B006, B057, B067, B087, B112, B132 | Cascade of the failures above |
| **Missing filters / aggregation** — a multi-part question answered for one part | B094, B100, B101, B150, B178 | Needs the multi-objective split to carry a metric per part; see gap R-04 |
| **Draft/budget/vendor carry** | B083, B084, B118 | A bare vendor reply after a clarification does not yet pick the budget up from the turn before; gap R-05 |
| **Promo vendor filter** | B070 | The vendor-specific promo question honestly finds nothing promotional for that vendor in this fixture |
| **Model limitation (real, not mock)** | none provable here | Needs a live-model run |

Wrong-scope turns (20) are the subset where the answer was for a *different* scope than asked. They are all in the "fixture/labels" and "broad overview" rows above or are the cascade of a failed turn; none is a store or data leak (the security checks are separate and all pass: 0 unauthorised disclosures).

## The rules this analysis used
* A wrong-scope answer is a failure, never a success.
* No expectation was lowered, no label changed, to raise a number.
* Cases fixed by V10 were fixed by a mechanism that applies to unseen requests (resolver, router, lexicon, matcher), each with its own unit tests and, where it touches the database, an end-to-end test.
