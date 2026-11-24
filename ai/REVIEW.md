# AI assistant: full review, 25 November 2026

Scope: everything on the `ai-agents` branch (migrations 045 to 058, the `ai-chat` and `ai-worker` edge functions, `_shared/ai`, the Alex screens, the admin screens, tests and scripts). Method: read the code, query the real local database for privileges and policies, run every test suite, type-check the edge functions under real Deno, drive the screens in a browser against a mock backend, and try to defeat the output guards with fabricated answers.

## Verdict

**Safe to pilot on the scratch project with synthetic data. Not yet ready for production use on real store data.** The code is in good shape; what is missing is things only the real environment can prove (below, "Before real data"). Nothing here is deployed, and `main` is untouched.

## Ratings (out of 10, my judgement)

| Area | Score | Why |
|---|---|---|
| Store and role isolation | 9 | Every query runs as the caller, so Row Level Security applies; the store comes from the signed session; the database, the tool guard and the end-to-end tests all agree. Not yet run on the real Supabase project. |
| Hallucination control | 8 | Figures, spelled-out figures, item codes, other stores' names, email addresses, manual citations and sentence support are all checked in code after the model answers; weak answers are held back by a code-computed confidence. 36 fabricated or faithful test answers, all handled. These are cases I wrote, so they are a floor, not a measure of real traffic. |
| Calculations | 9 | No model does arithmetic. Orders use the Order screen's own rules (a test fails if the copy drifts); fit checks and measuring are plain code with tests. |
| Writes | 9 | Alex cannot write an order. It prepares a draft; a person confirms; the existing `open_order` and `save_line` apply every existing check and audit row. |
| Release control | 8 | The database refuses to publish an agent without a passing evaluation run, and since migration 059 also refuses changing a live version in place or switching one on by plain SQL. The golden set has not yet been run against prompts 1.1.0 and 1.2.0. |
| Evaluation | 6 | Real machinery (golden sets, red-team, retrieval test, judge, calibration), but small and synthetic: about 20 routing and number questions, 11 manual questions, 36 red-team answers, 20 judge labels that are synthetic. The judge is not trusted yet. |
| Observability | 7 | One trace per request with steps, tokens, cost, latency, tier; an admin dashboard; optional OpenTelemetry export. Alerts go to logs only, nobody is paged. |
| Latency and cost | 7 | Benchmark built (p50, p95, p99, tokens, cost). First run: template p95 1.5 s, model p95 2.4 s, think p95 7.3 s on the free tier. Only 30 requests, and cost reads $0 because the free tier has no price set. |
| Screens | 7 | Alex, sources, confidence, photo, measuring, draft card, rules and size import all driven in a browser. Tested on a mock backend; the Alex panel, draft card and admin screens measured at 390 px with no overflow (one bug fixed). Not yet seen on a real phone. |
| Operational readiness | 5 | The functions had never been type-checked as Deno; they now pass `deno check` and boot. They have still never run against the real Supabase, with real auth, secrets or a scheduler. |

## Found and fixed in this review

**Security**
1. **Judge verdicts could be forged.** Any person the assistant was on for could insert a judge verdict, skewing the "not grounded" counts and judge calibration. Now only the worker (service role) or an admin can. *(migration 058, test in `rls.sql`)*
2. **Signed-out access.** New tables and functions are open to `anon` by default on Supabase. All `ai_` tables and functions are now closed to `anon` and `public`; the local-knowledge policies are for signed-in people only. *(058)*
3. **Query-filter injection.** An admin could send a store id that was not a uuid, and it was placed into a query filter. A store id must now look like a uuid. *(test added)*
4. **Worker secret** was compared with `!==`; now compared in constant time.
5. **Large bodies** were read into memory before the size check; the declared length is checked first. Any unexpected error now returns a plain message, never an error text.

**Hallucination holes**
6. A model could write a figure out in words ("fifty thousand dollars", "twenty five units") or in full-width digits and slip past the digit check. Both are now checked against the data. Words that come from the data itself ("Two Tier Shelf") are allowed.
7. Item codes written like `TUB-4821` or `AB-77` were not recognised as codes. They are now.
8. Tool numbers may not be negative.

**Correctness**
9. **Tool-use loop sent an invalid request to hosted models.** When a model chose its own tools, the follow-up carried a tool result with no matching tool call, which hosted APIs reject. This only appeared against the real NVIDIA API. Fixed and tested.
10. **Staff-role drafts could save at cost 0.** Alex hides costs from the Store role, but a draft line needed one to be saved. The cost is now read from the store's own stock record, as the Order screen does.
11. **Edge functions did not type-check under Deno** (13 errors, including a wrong argument to the error class and a comparison that could never be true). The app's own `tsc` and Vitest do not look at those files. All fixed; `scripts/ai-deno-check.sh` now checks and boots both functions.
12. "Mark draft applied" never ran because the query was not awaited. Fixed.
13. Every page load woke the assistant function for everyone. Alex now asks the database first (`ai_ok`) and only calls the function for people it is switched on for.
14. The bundled prompts could drift from the files; a test now fails if they do.

## Fixed after the review (migration 059)

15. **Release gate now holds for plain SQL.** A trigger on `ai_agents` freezes any version that has been live (changes must be a new version), refuses switching a draft on without a passing evaluation run, and refuses inserting a version already live. Rollback goes only to a version that was live before; that mark cannot be written by hand. *(tests in `rls.sql`)*
16. **Per-minute limit is shared.** `ai_rate_take` counts each person's requests in the database across every function instance (20 a minute; the in-memory limit stays as a backstop if the database cannot answer). Suggestion chips are not counted. *(tests in `rls.sql` and `handler.test.ts`)*
17. **Cache follows new data at once.** `ai_data_version` (newest NAV sync or sales upload) is part of every cache key, so a sync or upload makes old entries unreadable with no change to the sync or upload code. `bumpStore` remains for manual use. *(tests in `rls.sql` and `handler.test.ts`)*
18. **Ordering rules on a phone.** The twelve month buttons ran off the screen at 390 px (September to December could not be reached). They now wrap. The Alex panel, sources and draft card were measured at 390 px with no overflow.
19. "1 smaller lines were left out" on the draft card now reads "1 smaller line was left out".
20. The Deno boot smoke test gave a cold container 15 s to start and failed at random; it now waits up to 60 s and says so if the function never starts.

21. **Alex launcher is now the eight-point star** (`src/AlexStar.tsx`, drawn as an SVG so it takes the theme colour). Tapping it tilts the star 22.5 degrees and the suggestions slide up out of it, nearest first (a long list scrolls and fades at the top); Escape or a tap elsewhere folds them away; a suggestion opens the chat and asks it. Motion is off under reduced-motion. Closing the chat now returns focus to the star (it never did before: the star was not on screen yet).

22. **A held-back answer could show technical wording.** When an output check failed, the screen could show the internal reason ("the figure 77777 did not come from the data") before the plain fallback. The audit log keeps the exact reason; the person now only sees plain words (`shownReason` in the orchestrator), and the held-back text is not shown twice.
23. **Asking about a store you cannot see** now gets a clear message ("You do not have permission to see that. I can only answer about your own store and what your role allows.") before any agent, tool or model runs. It names nothing. Any other access refusal uses the same message.
24. **Clean final text.** An answer is refused if it contains a web link, markup, its own instructions, or (for a model-written answer) almost nothing in common with the question and the data. What passes is shown as plain text: markdown marks, fences, stray tags, "Sure!" openers and "Let me know…" sign-offs removed; no figure is touched.
25. **Streaming.** The server already streamed its steps. The screen now shows them while the person waits ("Working out what you need", "Looking at your sales", "Checking and writing the answer") and then reveals the answer progressively (about a second). The answer is revealed only after it passes every check, on purpose: showing words as a model writes them would put an unchecked figure on screen, even briefly. Screen readers get the whole text at once; reduced-motion gets it instantly.

26. **Stored chats** (migration 060, reusing `ai_sessions`). Each answered turn is saved by the server as the caller: the question that passed the input check, the checked answer, the agent and the sources; never data rows. Only the owner can read, reopen or delete a chat (not even an admin); chats are removed after 90 days; the most recent 50 per person are kept; a long chat drops its oldest turns at a size limit. A refused or failed question is never stored (a refused one may hold personal details). History on screen: **History** and **New chat** in the Alex header; reopening a chat shows it at once, sources included, and nothing in it can be rated or acted on again (a draft order is not re-offered).
27. **Short follow-up memory.** A short question that looks like a continuation ("and the week before?", "why is it low?") in a stored chat is rewritten into a standalone question by the small model, from the **earlier questions only** (the last three that were answered; never answers or data). Nothing else is rewritten, so ordinary questions cost nothing extra. The earlier questions come from the database, never from the request, so a person cannot plant fake history; the request carries only the chat id, and a chat of another store, another person or an unknown id gives no memory. The rewrite must pass the input check, name no store the person cannot see, contain no link or markup, and add no figure that was not in the questions; if it fails any of these, or the model is down, the question is used exactly as typed.

28. **Retention was never enforced.** `ai_prune` (traces, judge verdicts, audit rows, and now chats) existed but nothing called it, so the documented 90 days did not happen. The worker now runs it in the 03:00 UTC hour and reports the result.

29. **Sales analyst** (sales 2, prompt 1.2.0). Three new tools, every comparison worked out by code in `analyst.ts`: `compare_weeks` (this week against the week before and last year, and how much of the dollar change came from more or fewer transactions versus a bigger or smaller basket; the two parts add up to the cent), `sales_trend` (recent weeks: total, average, best and worst, rises and falls) and `item_movers` (which items rose or fell most). Answers are written by the thinking model for why, compare and trend questions; the model only describes finished figures. The figure check now compares sizes, so "down 11.1%" is accepted when the data says -11.1, and the direction comes from a code-made up or down field.
30. **Quote supporter** (quotes 2, prompt 1.2.0). Lookups only: `find_quotes`, `get_quote`, `quote_summary`, `check_quote_stock`, all as the caller (a person sees only their own store's documents). Customer names and emails are on the screen row but are never in what a model is sent (proved in the end-to-end test). Balances, overdue and expired are worked out by code. Caution is enforced in code, not left to the prompt: an answer that promises a price, a date, held stock or a delivery is refused; every quote answer ends with a fixed line (stock is a snapshot / this is what is saved now). Chips are now spread across agents so the new ones do not crowd the others out.
31. **Release path proved end to end.** Both agents arrive as drafts (migration 061). The end-to-end test evaluates the exact draft versions (`useVersions`, harness only, never from a request), runs the golden questions with figures from SQL and the red-team (now 52 cases), shows the database refusing to publish with no run, records the run, publishes, and then answers live. The test seed is also now dated from today: its sales week used a fixed date and would have become "too old" for the freshness limit and failed the earlier end-to-end tests from tomorrow.
32. The off-topic check's threshold was loosened from 15% to 8% shared words after the red-team showed it blocking a faithful stock answer.

## Known gaps (not fixable by code alone)

- **Never run on the real Supabase project**: real sign-in, edge-function secrets, the scheduler for the worker, and PostgREST row limits on large stores are unproven.
- **Real data policy.** `AI_DATA_CLASS` is `synthetic`; the free NVIDIA tier may log prompts, so it must not see real data. Real data needs a paid, no-training provider in an approved region (APP 8) and the Redis cache region decided.
- **Evaluation depth.** Needs real questions from staff, real manuals, 20 or more human-labelled answers for the judge, and a larger benchmark.
- **Alerts** are logs only.
- **Photo recognition and OCR** are untested on real item photos; **measuring** is tested on synthetic photos only; **product sizes** import is untested on your real sheet.
- **Order rules** are untested against real sales: start with small percentages and compare drafts with what a manager would order.
- Draft lines do not yet count **transfers out or stock held** beyond what the Order screen counts (they match the Order screen).
- **Sales analyst and Quote supporter are drafts** (sales 2, quotes 2): publish them only after running the golden set against your real project data. The evaluation here used synthetic data and a stand-in model; the analyst's why-explanations need checking by a person on real weeks. Quotes cover Quote, Tax Invoice and Customer Order documents; they do not read the quote's printed line prices (the app calculates those), so the supporter reports totals, payments and stock, not line prices.
- **Not built yet:** label maker, reminders and the daily "what should I do today", page-aware chips (Alex does not yet know which screen you are on), image generation and document question-answering.
