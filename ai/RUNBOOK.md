# AI assistant runbook

For whoever deploys, watches or switches off the assistant. Nothing here has been done yet: the assistant exists only on the `ai-agents` branch and a local scratch database.

## Before anything leaves the branch

1. `npm run build` and `npm test` (unit tests, including prompt, copy and red-team checks).
2. `bash ai/tests/run-local.sh` (applies every migration to a throwaway Postgres and runs the isolation checks: expect `ALL CHECKS PASSED`).
3. `bash ai/tests/run-e2e.sh` and `bash ai/tests/run-redis.sh` (needs Docker; Ollama with `nomic-embed-text` for the manual search).
4. `bash scripts/ai-deno-check.sh` (type-checks and boots both edge functions under real Deno).
5. `bash ai/tests/run-bench.sh` and read `ai/reports/bench-latest.md`.
6. Remove `.env.ai` from any shared machine. Keys are never committed.

## Deploying to the scratch Supabase project first

1. Apply migrations 045 to 063 in order (`supabase db push`). They are additive: no existing table or function is changed.
2. Set secrets (never in git): `supabase secrets set NVIDIA_API_KEY=... AI_WORKER_SECRET=<long random> AI_DATA_CLASS=synthetic`. Optional: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `OLLAMA_URL`, `AI_MODEL_TIMEOUT_MS`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `AI_MONTHLY_TOKEN_CAP`, `AI_PRIMARY_MODEL`.
3. Add `ai-chat` and `ai-worker` to the function list in `.github/workflows/deploy-supabase.yml` (left out on purpose until merge) and deploy both. Both use `verify_jwt = false` and check the caller themselves.
4. Schedule the worker every 5 minutes: an HTTP POST to the `ai-worker` URL with the header `x-worker-secret`.
5. Load the manuals with the admin tool, enter store tags, themes and rules (Analytics > AI assistant), and upload product sizes.
6. Switch on a small group: Users screen, open a person, "George assistant", "Switch George on" (an admin does this; it calls `manage-user` with `set_ai`). Or in SQL: `update app_users set ai_enabled = true where email in (...)`. Admins are always on. The "George" chip in the Users list shows who has it. The switch takes effect on the person's next page load.

## Smoke test after any deploy

- Sign in as a pilot user: George appears, suggestions load, "What were our sales last week?" answers with Sources.
- Sign in as a user who is not switched on: no George, and `ai-chat` returns 403 if called.
- A store user asks about another store: refused or answered only from their own.
- Analytics > AI assistant shows the numbers and no critical alert.

## Switching it off

- **One person:** `update app_users set ai_enabled = false where email = '...'`.
- **Everyone:** `update app_users set ai_enabled = false` (admins stay on), or `update ai_agents set status = 'retired'`.
- **One agent:** `update ai_agents set status = 'retired' where agent = '...'`.
- **A bad prompt or model:** `select ai_rollback_agent('<agent>')` (an admin) makes the previous agent version the live one and returns its number; a model change is a row in `ai_models` (set `status` to `draft`).

## Changing a prompt or a model (a release)

1. Add the new prompt file (`ai/prompts/STANDARD.md` is the rule), run `node scripts/ai-build-prompts.mjs`.
2. Run the golden set and red-team and record the run (`ai_record_eval`); the database refuses `ai_publish_agent` without a passing run for that exact agent and version.
3. A version that has been live cannot be changed, even by SQL (migration 059): add a new row (`status = 'draft'`, next version number) and publish it. Switching a draft on by SQL is refused without a passing run, as `ai_publish_agent` is.

## Publishing the new agents (sales 2, quotes 2, planner 1, labels 1)

Migrations 061, 062 and 063 add `sales` 2, `quotes` 2, `planner` 1 and `labels` 1 as **drafts**. Nobody is switched onto them until an admin publishes them, which the database allows only after a passing evaluation run for that exact version (`ai_record_eval`, then `ai_publish_agent('sales', 2)`, `('quotes', 2)`, `('planner', 1)` and `('labels', 1)`). The end-to-end test (`ai/tests/run-e2e.sh`) shows the whole loop on the scratch database; for your real project, run the golden questions against it first (the handler accepts `useVersions` so a draft can be evaluated without being live), read the answers yourself for a few real weeks, and then publish. `ai_rollback_agent('sales')` returns to version 1 at once.

Migration 064 adds two outlook tools to the **sales 2 draft**: `item_outlook` (one item: weekly rate, 13-week units, how long the stock lasts, what to order to reach the store's cover target) and `sales_outlook` (the store's sales for the next 13 weeks). Both are a flat carry-forward of the recent rate worked out in code (`_shared/ai/outlook.ts`, held to the Order screen's arithmetic by a test), answered from a template, with no seasonal lift until a year of sales is loaded. The release loop must be run on a **freshly rebuilt** scratch database each time (`bash ai/tests/run-local.sh`, then `bash ai/tests/run-e2e.sh`): the suite publishes agents, so a second run on the same database fails for that reason alone.

**Pilot publication, 2026-11-25.** Migrations 064 and 065 and the functions were deployed to the pilot, and sales 2, quotes 2, planner 1 and labels 1 were published there. The evaluation runs recorded for them (`ai_eval_runs` ids 1 to 4, `git_sha` `local-e2e@5aa78d6`) are the metrics from the end-to-end suite on the **local scratch database with stand-in models and synthetic data**: the e2e suite prints them as `EVAL_METRICS`. They show the logic, the guards and row-level security hold; they are not a run on real sales or with the hosted models. Repeat the run on real data (local model only) before real data goes anywhere near the pilot, and use `ai_rollback_agent('<agent>')` to go back if anything looks wrong.

Before publishing the Label maker, print one label of each design at a custom size and look at it: the tests prove the marks stay inside the cell, not that it looks right.

## Models: the registry on OpenRouter (migration 068)

One key, a different model for each kind of work. `ai_agents.model_alias` says what kind of work an agent does; a question that asks why, compares or asks what to do moves to `think` (`tier.ts`). Each alias is a chain tried in rank order; for real data the chain is cut to rows marked `data_class = 'real'`, which are paid models sent with `data_collection: "deny"` so OpenRouter only routes them to providers that do not store or train on prompts. A free (`:free`) model can never be marked real: a database check refuses it.

| Alias | Work | Rank 1 (synthetic data) | Rank 2 (may see real data) |
|---|---|---|---|
| router-small | picking a tool, cheap background | `nvidia/nemotron-3.5-lightning:free` | `nvidia/nemotron-3.5-lightning` (migration 075; was gemini-2.5-flash-lite, which has no zero-retention endpoint) |
| chat-primary | everyday answers | `nvidia/nemotron-3-ultra-550b-a55b:free` | `openai/gpt-6-luna` (migration 075) |
| think | reasoning, comparing | `deepseek/deepseek-v4.1-flash` | `anthropic/claude-sonnet-5.5` |
| vision | reading photos and labels (OCR) | `nvidia/nemotron-3.5-super-vl:free` | `nvidia/nemotron-3.5-super-vl` (migration 075) |
| spatial | measuring from the camera | `google/gemini-3.5-flash` (075) | `google/gemini-3.1-pro-preview` (075) |
| judge | grading answers in the background | `anthropic/claude-haiku-5.5` | |
| embed | searching procedures | Supabase `gte-small` (inside Supabase, free) | |

IDs were checked against OpenRouter's public catalogue on 2026-11-25 (`claude-sonnet-5.5` is newer and cheaper than the `4.6` first listed). Flux image generation and the OpenRouter embedding models were left out: nothing in the app uses them. **Set the key** by adding `OPENROUTER_API_KEY=` to the git-ignored `.env.supabase` and running `bash scripts/pilot-supabase.sh secrets` (never paste a key into a chat or a file in git). Until it is set these rows are skipped, and nothing changes. With real data and no OpenRouter key there is no allowed model, so answers worked out by code still work and anything that needs a model shows figures only. `reasoning: {enabled: false}` and `data_collection` were written from OpenRouter's documentation and **have not been run against the live API yet**: try one question per alias once the key is set.

## Measuring from the camera

Admin > George > Measure a space opens the camera, takes one photo and sends it to the `spatial` model, which estimates the width and height from what is in the picture (a door, a power point, a sheet of paper). Code checks the reply, rounds to 10 mm and quotes the error (10, 15 or 30 percent for high, medium or low confidence): the model's own error figure is ignored. **It is an estimate.** One photo cannot give an exact scale without a known-size object, the model can be wrong, and the screen says so and tells the person to check with a tape. Accuracy has not been measured against real shelves yet: do that with a dozen real openings and a tape before staff rely on it. The earlier reference-sheet method (tap four corners of an A4 sheet) was removed at the request of the user; a depth model (Apple Depth Pro) or WebXR on Android are the routes to better accuracy.

## Procedures and documents (search in the cloud)

Admin > Analytics > AI assistant > **Procedures and documents** uploads text or Markdown (`#` headings mark sections; save Word and PDF files as text first). The `ai-ingest` function checks the caller is an active admin, cuts the text at its headings, embeds each section and stores it in `ai_docs` / `ai_chunks` (pgvector) as that admin, so row-level security is the lock. In the cloud the embedding model is Supabase's own `gte-small` (migration 066; free, the text never leaves Supabase, padded with zeros to the table's 768 numbers, which leaves cosine similarity unchanged). A local build with `OLLAMA_URL` uses `nomic-embed-text` instead. **A document keeps the model that made its numbers** (shown on the screen): after changing the embedding model, upload the documents again.

The match bar for `gte-small` is 0.84 (`SUPABASE_MIN_SIMILARITY`). Measured on 2026-11-25 on the pilot with the four synthetic documents in `ai/tests/docs` and 12 questions: the right passage scored 0.876 to 0.945 and ranked first every time; questions the documents do not cover scored at most 0.807. That is a small synthetic sample. When the real procedures are loaded, measure again with questions staff really ask and move the bar if needed.

## Security review, 2026-11-25 (white-box, following the Strix skills by hand: no scanner, no model key)

Method: map the database attack surface from the schema (row security, grants, policies, definer functions), then try to exploit each suspicion on the scratch database as an ordinary store user, in a rolled-back transaction, and fix only what was proved.

**Fixed (migration 070, commit `9b76caa`).** Any signed-in person could insert an `ai_audit` row of their own with a negative token count; the per-person, per-store and company token caps were added up from that table, so one insert turned every cap off for everyone (proved: totals went to about -2 billion). Usage for the caps now lives in `ai_usage_log`, written only by `ai_usage_write`, which needs a token derived from `AI_WORKER_SECRET` that only the function holds; the first admin request records its hash (`select count(*) from ai_usage_secret` should be 1 once an admin has used George after deploying 070, and **until then the caps count nothing**). Also fixed: `ai_usage` and `ai_data_version` no longer tell a person about a store they cannot see.

**Fixed (dependencies).** `jspdf` 2.5.2 and `jspdf-autotable` 3.8.4 carried advisories (one critical). None were reachable from how the app uses them (no `addJS`, forms, `html()`, metadata or new-window output), but they are now `4.2.1` and `5.0.9` and `npm audit` reports 0. The old and new libraries produce **identical page contents** for a sample quote and tax invoice (569 drawing lines, 0 differences); still look at one real quote and one label sheet after the next deploy.

**Checked and found sound.** Every public table has row security; the anonymous role holds no rights; no policy lets everyone write; every definer function that returns data checks who is asking; a store-A user and a store-B user cannot read each other's rows in any of the 29 store-scoped tables; no unsafe HTML sinks in the app; no secrets in git or its history; the payment, email and user-management functions check access, validate amounts and escape what they send.

**Known and accepted (low).** Any assistant user can insert `judge` jobs, `ai_traces` and `ai_feedback` rows for themselves, which could skew the quality dashboard (not the caps, not anyone else's data). The site sets security headers but no Content-Security-Policy; adding one needs testing against the scanner and OCR, so it was left for a separate, checked change. Function CORS is `*`, which is fine because they authenticate with a bearer token, not cookies. `send-document` lets a signed-in store user email a PDF to any address under the company's sender (40 an hour): that is how quotes reach customers, and the limit is the control.

## Watching it

- The Analytics > AI assistant screen: held-back share, backup-model share, cache share, p50 and p95, tokens and cost, confidence mix, the latest questions and their steps, and "Needs a look" alerts.
- Function logs: lines starting `[ai] ALERT` (stale stock sync, many held-back answers, backup model in use, token cap near) and `[ai] fallback`. Forward them to wherever you read logs.
- `ai_traces` keep 90 days (`ai_prune`). In traces, questions are stored (500 characters, screened for personal details); answers and data rows are not.
- **Chat history** (`ai_sessions`, migration 060) holds each person's earlier questions and the checked answers (with their sources, no data rows) so they can reopen a chat and ask follow-ups. Only the owner can read it (no admin access, by design), they can delete any chat, and `ai_prune` removes chats after 90 days. The worker runs `ai_prune` in the 03:00 UTC hour (any run in that hour, so the 5-minute schedule must be on); its response shows `pruned`, and a failure is logged as `[ai] prune failed`. Answers contain store figures: treat the table like the stock and sales tables for backup and region decisions.

## Keys and data

- The NVIDIA key was pasted into a chat during the build. **Rotate it** and set the new one only as a function secret.
- Free hosted models may log prompts: **synthetic data only** until a paid, no-training provider in an approved region is in the chain and `AI_DATA_CLASS=real` is set deliberately.
- The Redis cache holds store data for minutes; choose its region the same way.
- Cached answers follow new data on their own: the newest NAV sync or sales upload time (`ai_data_version`) is part of every cache key. `bumpStore` is only needed to clear a store by hand.
- The per-minute limit (20 per person) is counted in the database (`ai_rate_hits`, pruned on each request) and shared by every function instance.

## Rolling out to the real project (checked 2026-11-25; not done yet)

**What the schema dry run showed.** Migrations 001 to 044 on this branch are byte-for-byte the ones on `main`; 045 to 074 are new files. The local test database builds all 74 from empty and passes every database test (`ai/tests/run-local.sh`). Reading 045 to 074 for anything that touches existing data: none of them alters, drops or rewrites a table that exists today. They create AI tables and settings, and change the definitions of existing functions (`is_admin`, `is_owner`, `is_operations`, `is_area_manager`, `order_needs`, `low_stock_by_vendor`, `closure_need`) in ways that behave as before while their switches are off: two-step sign-in (`auth_settings.mfa_mode` = off), safety stock (`order_settings.safety_z` = 0), vendor cover weeks (only when a vendor has weeks set). The `update ... ai_agents / ai_models` statements only touch AI rows these migrations create. Migration 071 moves the pgvector extension to the `extensions` schema and revokes four trigger functions from the public API.

**What it did not show.** Real data. The one thing a copy of the real database would add is a check that the changed functions give the same Needs and bell numbers as today on real sales and stock (compare `order_needs` and `low_stock_by_vendor` before and after on the copy), and the safety stock replay. That needs a read-only copy, which has to be made by someone with the real project's database password.

**Order of steps, each one stopped on a failed check**
1. Copy the real database to a scratch project or the local Docker database; apply 045 to 074 there; run `ai/tests/rls.sql`; compare `order_needs` and `low_stock_by_vendor` for every store before and after (they must match with every switch off).
2. Take a backup of the real project (Supabase dashboard, Database, Backups) and note the time.
3. Apply 045 to 074 to the real project with the Supabase CLI against the real ref. Never reuse `scripts/pilot-supabase.sh`: it refuses any ref but the pilot, on purpose.
4. Deploy `ai-chat`, `ai-ingest`, `ai-worker`, and the changed `manage-user`, `record-payment`, `send-document`. Set the secrets (`AI_WORKER_SECRET`, and the model provider keys only when the real-data models are approved). Schedule the worker.
5. Check: every `app_users.ai_enabled` is false; an unsigned call to each AI function is refused; George is hidden for staff; `select public.mfa_mode(), public.safety_z()` gives `off` and `0`.
6. Switch on `ai_enabled` for the owner only. Try sales, outlook, quotes and procedures on real data. Add people one at a time on the Users screen.

**Undo.** Per person: switch `ai_enabled` off. All: `update app_users set ai_enabled = false`. Two-step sign-in: the owner sets it to off (or, if locked out, an admin with database access runs `update auth_settings set value = 'off' where key = 'mfa_mode'`). Safety stock: set it to "No buffer". The migrations themselves are additive and are not undone; restore from the step 2 backup only as a last resort.

## Keeping data safe when choosing a model (the rule for every model, now and later)

**What reaches a model.** The recent turns of the same chat (at most 6, questions and the answers the person was given, 3,500 characters in all, personal details removed again, held-back turns left out, never data rows; a new chat sends none); the person's question (screened first for email addresses, phone numbers and card numbers, and refused if it has one); the rows a tool returned for that person's own store and role (quote tools give numbers, dates and status only: no customer name, email or phone; cost fields are removed for staff); and the agent's rules. Not sent: passwords, keys, other stores' data, anyone else's role's fields, or uploaded files. Questions are kept 90 days in traces (500 characters, personal details screened out); answers and data rows are not kept there.

**A model may be used with real data only if all of these are true.** Each is enforced by the database or the code, not by good intentions.
1. It is a **paid** model (a `:free` model is refused for real data by a database check; free models can see made-up data only).
2. Its row is marked `data_class = 'real'` by an admin deliberately; the default is synthetic.
3. The request carries `provider: { data_collection: "deny", zdr: true }` (`providers.ts`): OpenRouter must route only to providers that do not store or train on prompts and keep none. If no provider qualifies the call fails and the next row is tried; it is never sent somewhere less private. A model that has no such provider simply cannot answer with real data, however good or cheap it is: pick another.
4. Before adding any new model, read its OpenRouter page for the providers that serve it and what each says about retention, and check where they process data. This is the part a person has to do: the code cannot know a provider's promises are true.
5. The new model passes the accuracy check (golden set) against the one it replaces, and its cost per answer is recorded.

**Decisions that are the owner's, not the code's.** OpenRouter routes through the United States and other regions: Australian Privacy Principle 8 (sending personal information overseas) is the owner's call. The current design keeps customer names and contact details out of what is sent, which is what keeps that risk small; adding a tool that sends them would need a fresh decision. Your OpenRouter account setting for Zero Data Retention (account or guardrail level) applies on top of the per-request flag and is worth turning on in the OpenRouter dashboard.

**Candidates to be tested before use.** GPT-6 Luna (OpenAI, served by OpenAI and Amazon Bedrock) for `router-small` and `chat-primary`: check both providers meet rule 3, compare accuracy against Gemini 2.5 Flash-Lite, then decide. Not added to the registry yet.

**Live finding, 2026-11-25 (pilot), and how to re-check.** With real-data mode on, `google/gemini-2.5-flash-lite` was refused by OpenRouter: *404 No endpoints found matching your data policy (Zero data retention)*. The strict request worked exactly as intended (it fails closed rather than send data to a provider that retains it). OpenRouter publishes the list of models that have a zero-retention endpoint at `https://openrouter.ai/api/v1/endpoints/zdr` (a public list; no key). Migration 075 moved every real-data row onto models that are on it, and left the new rows **not approved**: an admin approves each (`ai_models.approved`) after reading the model's OpenRouter page. The list changes when providers change policy (OpenRouter removed 125 endpoints from it in November 2026), so before approving a row, and now and then after, fetch the list and confirm the model still appears. The error text of a refused request is now recorded in `ai_audit.detail` (`errors`), so a refusal is explained, not guessed at.

## Push day: merging `ai-agents` into `main`

**What the push does, by itself, at once** (`.github/workflows/deploy-supabase.yml`, plus Vercel if it deploys from `main`): applies migrations 045 to 077 and 079 to the REAL database (078, the label queue, is already there, so the workflow uses `--include-all`) (076 moves temporary password hashes out of reach of signed-in people); redeploys `record-payment`, `send-document`, `manage-user`; publishes the new screens. It does **not** deploy `ai-chat`, `ai-ingest` or `ai-worker`, so George stays hidden. Two-step sign-in is off, safety stock is 0, and every real-data model added by 075 is unapproved.

**Rehearsed** (re-run before pushing if anything changed): `bash ai/tests/upgrade.sh` builds the live version (001 to 044 and 078) with made-up data, applies 045 to 077 and 079 over it, and requires identical row counts, Needs list, low-stock bell, closure need and role visibility before and after.  It uses made-up data: the one thing it cannot show is behaviour on the real rows.

**Before**
1. The plan has no dashboard backups. With the app not in use, run `C:\Users\GeorgeMridun\hsw_backups\backup-live.ps1` (read-only copy of the REAL database) and see BACKUP OK. Note the file name. Without it, stop.
2. A quiet time, with someone able to open the live app straight afterwards.
3. `git status` clean apart from the untracked judging files; `git fetch` and `git rev-list --count HEAD..origin/main` is 0.

**Push** `git push origin ai-agents:main` (a fast-forward), then watch the "Deploy Supabase" run in GitHub Actions to the end.

**Check on the live app, in this order:** sign in; reset a test login's password and change it at first sign-in; open Order for one store and compare a few suggested quantities with yesterday's; the Needs list and bell; Labels (add one from Price check, see it appear, preview a print); product photos load; open and save a quote, and preview its PDF; open the payment screen; Sales; the Users screen (Two-step card says Off); the George star is not shown.

**If the deploy fails part way:** each migration is its own transaction, so the earlier ones stay applied and are harmless with the switches off. Read the failing step, fix it on the branch, push again (applied migrations are skipped). **If the live app misbehaves:** redeploy the previous Vercel build (Vercel, Deployments, Promote) to get the old screens back at once; the database changes are additive and the old screens work against them. Restore from the backup file only if data is wrong (by hand with `pg_restore`; not yet rehearsed, and anything entered after the copy is lost).

## Making quotes by chat, and voice

**Quotes and customer orders by chat** (`src/lib/ai/quoteFlow.ts`). "new quote" or "new customer order" starts a step-by-step conversation that runs entirely in the browser: no model, nothing sent to the server until Save. It fills the same form the Quote screen saves (`documents.payload`), prices come only from the published price list, totals from the same calculation, and it is saved as the signed-in person under row-level security. A customer order is saved with `fulfilment = 'to_order'`, so it appears on the Order screen. These chats are not kept in chat history. The microphone is hidden while one is being made: customer details are typed.

**Voice** (`ai-chat` with `{audio}`, `_shared/ai/voice.ts`). The browser records up to 60 seconds; the recording goes once to the `transcribe` model and is never stored; the words return to the message box for the person to check and send. Every recording is sent with `data_collection: deny` and `zdr: true`, in made-up-data mode too. It counts against the same rate and usage limits (a second of speech counts as 25 tokens when the provider gives no figure); the provider's cost is written to `ai_audit`. Reading answers aloud uses only voices installed on the device. Models (migration 077): `openai/whisper-large-v3-turbo` for made-up data, `openai/whisper-large-v3` for real data, **not approved** until an admin approves it. The microphone needs `Permissions-Policy: microphone=(self)` (`vercel.json`).

**Not yet measured:** how well speech to text hears Australian accents, product codes and brand names. Try twenty real questions before staff rely on it.

