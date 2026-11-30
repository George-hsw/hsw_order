# George: Phase 0 audit, 30 November 2026

Method: read the code and AI notes at commit `0f73942`; ran real questions through the code on made-up rows with no AI model. Not checked: live data, live traces, real model answers. Scores (0 to 3) are a judgement against the skill's rubric.

## Scores: 17 of 27

| Layer | Score | What exists | What is missing |
|---|---|---|---|
| Data answers | 2 | Fixed tools, no model SQL; figures checked against tool results (`guards.ts`) | A named item can be dropped and a store figure given instead (failures 1 and 2). Sales are weekly: no day figures |
| Document retrieval | 2 | Vector and keyword search, role filter in the database, citations, "not in the manuals" refusal (`rag.ts`) | No contextual chunks, rerank or second search. Manuals not uploaded on live (as last noted), so it answers nothing there |
| Conversation | 2 | Safe follow-up rewriting, stored chats, report memory (`followup.ts`, `memory.ts`) | No general state of item, store and period carried across all tools |
| Routing | 2 | Keyword rules, then a small model; one specialist per question | A two-part question is half answered (failure 3) |
| Identity and access | 3 | Every tool runs as the signed-in person; database row rules; store forced by code | Device approval deferred and MFA off (your earlier decision) |
| Safety | 2 | Input and output guards, minimal data to the model, drafts confirmed by a person, details redacted | Injection check is a pattern list; no injection test using an uploaded document was seen |
| Evals | 1 | Golden, red-team and judge files; database release gate | Small and made-up; judge labels are placeholders; agents published on made-up results; GitHub runs no tests before deploy |
| Observability | 2 | Trace per request, admin AI quality screen, thumbs up and down | Alerts reach logs only; no routine review of failed questions |
| Voice | 1 | Record, transcribe, same tools, spoken reply | A pause timer decides the turn ends; interrupting needs a tap; speed not measured on live |

## Three worst failures

**1. Item question, store answer.** "How many units of PLT7007 have we sold this month"
Answer produced: "In November so far (week 22) you sold 4000 units." 4000 is the whole store's made-up total. The item code was ignored, the wording sounds certain, and the figure check passes because the number is real. The cause is a rule that sends it to `get_sales_report`, which takes no item. "Sales of PLT7007 vs last year" likewise runs the store-wide `compare_weeks`.

**2. Stock of one item looks up other items.** "How much stock of PLT7007"
The rule in `plan.ts` calls `get_stock` with no item code, so it fetches the 20 lowest-stock items. On a real store the named item is unlikely to be among them. (The tool run is confirmed; the model's wording was not tested.)

**3. Half a question dropped.** "What were sales last week and which invoices are overdue?"
Only the invoice lookup ran. The reply was "I could not find any saved documents that match." Sales were not mentioned.

## Plan, in order

| Step | Change | Done when |
|---|---|---|
| 1 | Pass a named item code to stock and sales tools. If a tool cannot filter by item, say so; never answer with the store total | The three item questions above are tests and pass |
| 2 | Build a test set from 20 or more real staff questions with figures checked by query; run tests in GitHub before deploy | A failing test stops the deploy |
| 3 | Two-part questions: answer both, or say which part was not answered | Failure 3 is a passing test |
| 4 | Carry item, store and period between turns for every tool | Multi-turn tests pass |
| 5 | Upload real manuals, re-measure the match threshold, then decide on reranking | Right document found for 9 in 10 test questions |
| 6 | Voice: interrupt by speaking, better end-of-turn, measured speed | Tested on a real phone |

**Step 1 status (30 November): built and tested locally, not deployed.** `forItem` in `catalogue.ts` keeps a question that names an item on that item, or says it cannot answer; tests in `one-item.test.ts`. It recognises item codes only, not item names.

**Later the same day (option A), built and tested locally, not deployed:**

| Item | Done | Still open |
|---|---|---|
| Document search | Reranking by the small model (`rerank.ts`); document title added to what is embedded and keyword searched (migration 088) | Not measured on real manuals; no repeat search; no model-written context per section |
| Two-part questions | First part answered, second offered | Answering both at once |
| Conversation | An item code carries to "and PLT7005?" and "and its stock?" | Store and period rely on the earlier memory only |
| Safety | Test: a hostile passage cannot get a link or another store's figure shown | Injection check on questions is still a pattern list |
| Tests | Real questions in `ai/golden/asked.json`; GitHub runs tests, server check and database rules before the Supabase deploy | Needs 20 or more staff questions; the Vercel deploy is not gated |
| Voice | Speech-to-text time is logged (talk-over was left out of the deploy) | No talk-over; no end-of-turn model |

**Further additions (these replace the matching "Still open" notes above):** one repeat search in other words when nothing is found; a context sentence written for each section at upload (from its batch of up to 5 sections, not the whole document; not counted in usage limits); both parts of a two-part question answered; voice speed on the admin AI screen. Still open: smarter end-of-speech detection, real-model and speed tests, search quality on real manuals, talk-over (left out of this deploy).

## Skill items not recommended here

- **New stack (FastAPI, Next.js, LangGraph, Langfuse):** the current Supabase build already covers these jobs; moving would rebuild working access control.
- **Free-form text-to-SQL:** it adds the biggest source of wrong figures; add a fixed tool when a question needs one.
- **Realtime speech-to-speech:** wait until text answers pass steps 1 to 3.

## Needed from the business

1. 20 or more real questions staff ask, with what a good answer looks like.
2. The store manuals and procedures.
3. What "family code" means and where it appears in NAV.
