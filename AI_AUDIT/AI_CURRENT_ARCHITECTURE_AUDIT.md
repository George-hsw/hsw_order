# AI_CURRENT_ARCHITECTURE_AUDIT.md: "George", the HSW Orders retail-operations assistant

Audit date 2026-12-16 · repo `HSW_ORDERS`, branch `mobile-capacitor`, HEAD `b1bd548b` · read-only audit, **no application code was changed** (the only files added are the six `AI_*.md` documents in the repo root).

Companion documents (full detail lives there, this file summarises and cross-references):
| File | Contents |
|---|---|
| [AI_SYSTEM_PROMPTS.md](AI_SYSTEM_PROMPTS.md) | every prompt, verbatim: 8 agent prompts, router, planner, follow-up, understand, style/conversation rules, judge, etc. (§4) |
| [AI_TOOL_SCHEMAS.md](AI_TOOL_SCHEMAS.md) | all 29 tools: description, parameters, model-visible fields, JSON definition (§5, §6) |
| [AI_DATABASE_SCHEMA.md](AI_DATABASE_SCHEMA.md) | tables, RPCs, RLS, sync sources, data availability matrix (§7) |
| [AI_FAILURE_ANALYSIS.md](AI_FAILURE_ANALYSIS.md) | the 17-stage trace for both reported failures (§15) |
| [AI_CAPABILITY_MATRIX.md](AI_CAPABILITY_MATRIX.md) | the 30 questions (§16) |

## Evidence rules used throughout
- **IMPLEMENTED / PARTIAL / PLANNED / MISSING / UNVERIFIED** are used literally.
- "**EXECUTED**" = I ran the repo's real code locally (vite-node, no model, no database, no network). "**TESTED**" = covered by the repo's own passing test run (`npx vitest run supabase/functions/_shared/ai src/lib/ai`: 82 files passed / 5 skipped, 1,263 tests passed / 42 skipped / 0 failed, 53 s). "**READ**" = from source only.
- Not done, by the audit's rules: no production database, log, trace or conversation was read; no model provider was called (the repo owner's standing rule is to test via the deployed function, never with keys directly); no secret values were read or are quoted here. `gh` is not installed on this machine, so the **deployed** state (which commit the Deploy Supabase workflow last shipped, which secrets are set, which migrations are applied) is **UNVERIFIED** throughout.
- No latency, cost or accuracy number in this document is invented. Numbers quoted from the repo's own reports are labelled as such and are from synthetic data.

---

## 1. Stack (all READ unless stated)

| Layer | Technology | Evidence |
|---|---|---|
| Web app | Vite + React 18 + TypeScript on Vercel; Capacitor 9 Android shell | `package.json`, `vercel.json`, `docs/mobile.md` |
| AI UI | `src/George.tsx` (chat, voice, draft cards, Try-again button), `src/lib/ai/{chat,stream}.ts` (SSE client) | `George.tsx:249,256,313,403` |
| AI backend | **Supabase Edge Function `ai-chat`** (Deno), shared code in `supabase/functions/_shared/ai/*.ts`; also `ai-ingest` (manuals), `ai-worker` (job queue) | `supabase/functions/ai-chat/index.ts`, `deploy-supabase.yml:81-83` |
| Database | Supabase Postgres + RLS + RPC + Realtime; pgvector for manual chunks | migrations 001-124 |
| Auth | Supabase Auth JWT; `ai-chat` is deployed `--no-verify-jwt` and verifies itself with `auth.getUser` (`handler.ts:81-83`); tools run **as the caller** (user JWT), not service role | `ai-chat/index.ts`, `handler.ts` |
| LLM access | custom provider adapters for **OpenRouter, NVIDIA, Ollama** (`providers.ts`), selected by the DB model registry through a **gateway** (`gateway.ts`) | §3 |
| Agent framework | **None.** No LangChain, LangGraph, Vercel AI SDK, OpenAI Agents SDK or MCP in the AI path. Hand-written TypeScript: router + planner + tool executor + guards | `grep` of imports in `_shared/ai` |
| MCP | **MISSING** in the product (MCP servers visible in this audit session belong to the auditor, not the app) | |
| Vector DB | pgvector in Supabase (`ai_chunks.embedding vector(768)`, `ai_match_chunks_hybrid`); embeddings: Ollama `nomic-embed-text` if `OLLAMA_URL` else Supabase `gte-small` (zero-padded to 768) | migrations 047, 066, 088; `rag.ts:55` |
| Cache | optional **Upstash Redis** (`cache.ts`, off unless env set; caches tool results and plan decisions) | `cache.ts` |
| Queue | no message broker. `ai_jobs` table drained by `ai-worker` (judge sampling); schedule to be created by hand (RUNBOOK step 4) , whether it exists live: UNVERIFIED | `ai-worker/index.ts`, `ai/RUNBOOK.md:19` |
| Observability | `ai_traces`, `ai_spans`, `ai_audit` tables; optional OTLP export (`trace.ts`); alert rules in `alerts.ts` run by the worker | §14 |
| Data sync | GitHub Actions: `sync-dynamics.yml` (cron `0 23,3,7,11 * * *` UTC + one more, LS stock/items), `sync-offers.yml` (hourly), `publish-prices.yml` (weekly) | `.github/workflows` |
| Sales data | **not synced**: admin uploads Power BI exports in the web app | `012_sales.sql` |

---

## 2. Complete AI request lifecycle

### 2.1 Architecture

```mermaid
flowchart LR
  U[George.tsx / Android] -->|POST message, chat_id, page, store_id| EF[ai-chat edge function]
  EF --> H[handler.ts: auth, ai_ok, sessionFor, history, memory, rate, caps]
  H --> O[orchestrator.ts runChat]
  O --> G[guards.ts input/tool-args/output]
  O --> R[router.ts / plan.ts / understand.ts]
  R -.small model.-> GW[gateway.ts]
  O --> T[tools.ts 29 tools]
  T -->|caller JWT, RLS| DB[(Supabase Postgres)]
  O -->|template or 1 model call| GW
  GW --> P1[OpenRouter]:::ext
  GW --> P2[NVIDIA]:::ext
  GW --> P3[Ollama]:::ext
  O --> TR[(ai_traces, ai_audit, ai_sessions)]
  O -->|SSE| U
  W[ai-worker] --> J[(ai_jobs)]
  classDef ext fill:#eee,stroke:#999
```

### 2.2 Sequence for one question

```mermaid
sequenceDiagram
  participant UI as George.tsx
  participant H as handler.ts
  participant O as orchestrator
  participant M as small model (router/understand/plan)
  participant T as tool (caller JWT)
  participant L as answering model
  UI->>H: POST {message, chat_id, page, store_id}
  H->>H: getUser, ai_ok(), sessionFor (roles, stores from DB), load history from ai_sessions, ai_memory, ai_notes, rate (20/min), token caps
  H->>O: runChat
  O->>O: checkInput (PII, injection, harm, write intent)
  opt understand = on
    O->>M: understand() tool-choosing call (<=8 s, 400 tokens)
  end
  opt looks like follow-up
    O->>M: resolveFollowUp rewrite (80 tokens)
  end
  O->>O: route(): keyword scores, page hint, else router-small JSON, else clarify
  O->>O: canUseAgent (role), plan: rulePlan, then plan cache, then modelPlan (60 tokens)
  O->>O: forItem, structure (item codes, period shaping)
  O->>T: execTool: checkToolArgs, 10 s timeout, 1 retry, freshness, stripCosts
  T-->>O: rows, as_of, summary
  alt template tool
    O->>O: template(forModel(result))
  else
    O->>L: ONE call: agent prompt + style rule + history + minimised data JSON
  end
  O->>O: checkOutput, cleanAnswer, confidence (<0.55 => abstain)
  O-->>UI: SSE start, tool_start/end, token..., sources, confidence, end
  O->>O: audit + trace + session append
```

### 2.3 Step table with code locations
| Step | Where | Status |
|---|---|---|
| Auth, `ai_ok()`, session from DB (never from the body) | `handler.ts:81-129`, `tools.ts:990-1012` | IMPLEMENTED |
| History comes from `ai_sessions`, **never from the request** | `handler.ts:150-153` | IMPLEMENTED |
| Body cap 4000 chars, input cap 1000 | `handler.ts MAX_BODY`, `guards.ts MAX_INPUT` | IMPLEMENTED |
| Rate limit 20/min (`ai_rate_take`), token caps request 4,000 / user-day 200k / store-month 5M / global-month 50M | `handler.ts:194`, `policy.ts` | IMPLEMENTED (limits TESTED, live values UNVERIFIED) |
| `understand()` (model picks the tool) | `orchestrator.ts:176-190`, `understand.ts:110` | IMPLEMENTED; switched on by migration 121 (2026-12-16), live state UNVERIFIED |
| Follow-up rewrite | `followup.ts`, `orchestrator.ts:191-197` | IMPLEMENTED |
| Two-part question split (`splitQuestion` → `secondPart`) | `orchestrator.ts`, `catalogue.ts` | IMPLEMENTED |
| Route: keyword → page hint → `router-small` → clarify | `router.ts:75-100` | IMPLEMENTED |
| Plan: `rulePlan` (regex, 1st match) → plan cache → `modelPlan` → open tool loop (≤6 calls) | `plan.ts:26-109`, `orchestrator.ts:299-395` | IMPLEMENTED |
| Argument shaping in code (`forItem`, `structure`, injected `vendor_no`/`words`) | `catalogue.ts:72,84`, `orchestrator.ts:319-328` | IMPLEMENTED |
| Tool exec as caller, 10 s timeout, 1 retry, freshness (`MAX_AGE_MS`), cost stripping, >200-row breakpoint, audit | `orchestrator.ts:226-271` | IMPLEMENTED |
| Minimise → template (no LLM) **or** one model call (`standard` 800 / `think` 1800 tokens) | `minimise.ts`, `tier.ts`, `orchestrator.ts:335-348` | IMPLEMENTED |
| Output checks, clean-up, confidence, abstain, sources | `guards.ts:212-257`, `confidence.ts` | IMPLEMENTED |
| SSE events: `start, tool_start, tool_end, token, sources, confidence, end, error, guardrail_block, no_answer, breakpoint, chat, speech` | `handler.ts`, `stream.ts` | IMPLEMENTED |

**Documentation discrepancy:** `ai/ARCHITECTURE.md` states "one agent per request" and a 6-step pipeline. The code can make up to **three model calls before the answering model** (understand, follow-up rewrite, router/planner) and runs a second agent for split questions. Those extra calls are not in the doc.

---

## 3. Model configuration

| Item | Finding | Evidence |
|---|---|---|
| Registry | DB table `ai_models(alias, fallback_rank, provider, model_id, region, data_class, supports_tools, costs, status, approved)`. Aliases: `chat-primary, router-small, think, judge, vision, spatial, embed, transcribe, speak` | `045`, `068`, `gateway.ts` |
| Models set by migrations for **real** data | chat-primary `openai/gpt-6-luna`; router-small `nvidia/nemotron-3.5-lightning`; think `anthropic/claude-sonnet-5.5`; judge `anthropic/claude-haiku-5.5`; transcribe `openai/whisper-large-v3` (via OpenRouter) | migrations 075, 077, 079, 085. **What is live in the production `ai_models` table: UNVERIFIED** |
| Doc says | "free NVIDIA models" | `ai/ARCHITECTURE.md`: **stale** |
| Rule for real data | only rows with `data_class='real'`; rank 1 allowed, any other rank must also be `approved`; a `:free` model can never be `real` (DB check) | `gateway.ts chainFor`, `045` |
| Fallback chain | by `fallback_rank`; but for the main aliases the real-data chain is **a single model** (chat-primary, router-small), so "fallback" is effectively none for them | READ (075/085) |
| Timeout / retry | 20 s per call (handler); 1 retry on timeout/5xx/bad output; 429 or 4xx moves to next model at once | `gateway.ts` |
| Circuit breaker | 5 failures in 60 s opens it for 30 s (per process, in memory) | `gateway.ts Breaker` |
| Parameters | `temperature: 0`; `max_tokens` default 800 (`standard`) / 1800 (`think`) / 400 understand / 80 follow-up / 60 plan; thinking off except `think`; **no top_p, no seed, no structured-output/JSON-mode, no stop sequences** | `providers.ts`, `tier.ts` |
| Privacy | OpenRouter calls with real rows carry `provider:{data_collection:'deny', zdr:true}` | `providers.ts` |
| Tool calling | native OpenAI-style `tools` in the open loop and `understand`; elsewhere the model emits JSON text parsed by code | `orchestrator.ts:367-395`, `plan.ts:90-109` |
| Context window management | no token counter; limits by characters: history 6 turns, 300/600 chars per question/answer, total 3,500; tool rows trimmed by `rowCap`/`modelRows` | `chats.ts`, `minimise.ts` |
| Prompt caching, streaming of model tokens | token streaming IMPLEMENTED; provider prompt caching: MISSING (not used) | |
| Cost tracking | per-call cost from registry prices into `ai_audit.cost_usd`; caps enforced | `policy.ts` |
| Different models per task | yes: router/plan/follow-up on `router-small`; understand and answers on `chat-primary`; "why/compare/trend/should" questions on `think`; judging on `judge` | `tier.ts:11-19` |
| Eval of model choice on real data | **MISSING**; only synthetic-data results are recorded (migrations 111/120 and `ai/reports/bench-latest.md`, 2024-11-24, synthetic, free models) | §18 |

---

## 4. System prompts
Full verbatim text, assembly order and token estimates: **[AI_SYSTEM_PROMPTS.md](AI_SYSTEM_PROMPTS.md)**. Summary:
- 8 agent prompts (versions: sales 1.2.0, orders 1.2.0, quotes 1.3.0, ops 1.1.0, analytics 1.1.0, planner 1.0.0, labels 1.2.0, space 1.1.0) bundled into `prompts.generated.ts`. A missing key silently yields an **empty prompt** (`handler.ts:337`).
- Code-held prompts: router, planner, follow-up rewrite, understand, `STYLE_RULE`, `CONVERSATION_RULE`, tone block, notes block, judge, photo, measure, rerank, voice hint.
- Conflicts found: agent prompts say "at most five short sentences, no lists unless asked" while `STYLE_RULE` says "use `- ` lists for 3+ items"; orders 1.2.0 says "open and shipped orders" while the tool note says shipping is not tracked; orders 1.2.0 never mentions `promo_buys`, sales 1.2.0 never mentions `item_outlook`/`sales_outlook`. Prompts instruct "figures only from the data" but give **no instruction to state the filters that were applied** or to say when a requested filter could not be applied.

---

## 5. Orchestrator and agent architecture

**Pattern: router-based, rule-first hybrid; one primary agent per question** (plus an optional second for split questions). Not planner-executor with memory, not multi-agent debate, no supervisor LLM. Code: `orchestrator.ts` (400 lines).

### 5.1 Agents → tools
| Agent | Roles allowed (migrations) | Tools | Prompt |
|---|---|---|---|
| sales | store, manager, area, ops, admin | get_sales_report, avg_sales, get_item_sales, compare_weeks, sales_trend, item_movers, item_outlook, sales_outlook | 1.2.0 |
| orders | same | get_orders, get_stock, find_items, draft_order, promo_buys | 1.2.0 |
| quotes | store roles | find_quotes, get_quote, quote_summary, check_quote_stock, quote_help | 1.3.0 |
| planner | all | daily_brief, my_reminders, draft_reminder | 1.0.0 |
| labels | store | list_label_types, labels_waiting, label_help | 1.2.0 |
| analytics | admin/ops | flagged_logins, analytics_by_store | 1.1.0 |
| ops | all | latest_manual, latest_update (RAG) | 1.1.0 |
| space | store | check_space, find_items | 1.1.0 |

(`AI_TOOL_SCHEMAS.md` has the mapping with migrations. The registry in the database `ai_agents.allowed_tools` is authoritative at run time; live content UNVERIFIED.)

### 5.2 Questions asked about the design
- **Does an LLM decide the route?** Only when keywords tie or find nothing (`router.ts:90`, `router-small`).
- **Who picks the tool?** In priority order: `understand()` (if on) → `rulePlan` regex (first match) → cached plan → `modelPlan` (60-token JSON) → open tool loop. `understand` is applied first, but **when its choice equals the rule's tool, the rule's arguments win** (`understand.ts:165-167`).
- **Multi-step?** No chain. Each question executes **one tool**; the open loop (≤6 calls, 30 s) is only the last-resort fallback. "Compare X to Y", "why", then "which of these" each need separate turns.
- **Retry/replanning?** One retry of a failed tool; no re-planning after a poor result, no "did that answer the question" step.
- **Final answer source:** a code template (no LLM) for `templateOnly` tools; otherwise one model call over the minimised rows.
- **Hand-offs between agents:** none (no shared state beyond the stored turns).

---

## 6. Tool and MCP inventory
All 29 tools with parameters, `modelFields`, `rowCap`, `costFields`, JSON definitions: **[AI_TOOL_SCHEMAS.md](AI_TOOL_SCHEMAS.md)**. **MCP: MISSING.** Every tool is a TypeScript function that calls Supabase through the caller's JWT.

### 6.1 Capability checklist (item matching and filters), the answer the architect asked for
| Capability | Status | Where / why |
|---|---|---|
| Exact item-code match | IMPLEMENTED | `get_item_sales {item_code}`, `item_outlook`, `check_quote_stock`, code-side `itemsIn` (2-5 letters + 3-7 digits) |
| Prefix match (starts with ELF) | **MISSING** | no parameter, no SQL, no parser |
| Wildcard / contains on code | PARTIAL | `find_items` `ilike %word%` over code or description, catalogue rows only |
| Description search | PARTIAL | `find_items` only; 10 rows; no trigram index; no sales or stock attached |
| Barcode | PARTIAL | `find_items` `barcode.eq.<word>` |
| Brand | MISSING | no brand column |
| Vendor filter on sales | IMPLEMENTED | `ai_sales_report p_vendor` (vendor **number**; no vendor-name table) |
| Category / division / status filter | IMPLEMENTED | `ai_sales_report` (names matched against `ai_sales_dimensions`) |
| Date range | PARTIAL | N weeks (≤13 / ≤26), named periods; no arbitrary dates; day-level, "yesterday", YTD → refused |
| Compare periods | PARTIAL | `compare_weeks` (latest vs previous week and vs last year, store level); reports compare N vs prior N when loaded |
| Top-N | PARTIAL | fixed caps: `get_item_sales` 10, `get_stock` 20, `find_items` 10, `get_orders` 20 vendors |
| Threshold filter (`< 5 in stock`) | MISSING | |
| Exclusions ("exclude promo") | MISSING | |
| Promotion filter | PARTIAL | `promo_buys` (buying promotions only) |
| Weeks of cover | PARTIAL | `item_outlook` for **one** item; no store-wide filter |
| Group by | PARTIAL | report `by` store/vendor/category/division/status/item, one dimension, no time × group |
| Multi-condition combination | PARTIAL | a report may combine vendor+category+division+status; nothing combines item text, period and stock |

---

## 7. Database and data architecture
See **[AI_DATABASE_SCHEMA.md](AI_DATABASE_SCHEMA.md)** for tables, columns, RPCs, RLS, sync and the data-availability matrix. Key points:
- Item-level sales exist for **26 weeks** (`sales_prune`); item-level last year does not exist; item GP/cost history does not exist; GP exists only as store-week dollars.
- Sales freshness is bounded by the admin's last upload (≥ one week behind by design); stock by the LS sync (14 h tolerance).
- Unused data with value: `store_day`, `stock_counts`, `transfer_requests`, `sales_item_week.potential_sales/loss`.
- **BigCommerce: MISSING.** No online-sales data exists in this database.
- RLS applies to every tool read because tools run as the caller (`READ`; `ai/tests/rls.sql` exists, **not run in this audit**).

---

## 8. Natural-language query processing

There is **no structured query representation**. Language is turned into tool calls by four mechanisms, none of which produces a general filter object:

| Mechanism | What it extracts | Limits |
|---|---|---|
| Regex RULES (`plan.ts:26-79`) | tool choice and, for some, `weeks` (`last N weeks`) | first match wins; entities in the sentence do not influence it |
| `itemsIn` / `forItem` (`catalogue.ts`) | item **codes** (letters+digits) | "ELF", "bamboo", brand words are not codes |
| `parseReport` (`report.ts:20-49`) | `by` and a vendor/category/division/status name that equals a known dimension value | no item text, no prefix, no threshold, no negation |
| `periodOf` / `structure` (`period.ts`) | weeks/last week/this month; others map to `other` ⇒ refusal | no dates, ranges, "yesterday", YTD with items |
| LLM (`understand`, `modelPlan`) | picks a tool and fills only parameters the tool declares; unknown keys are dropped by `cleanArgs` | cannot pass a constraint no tool accepts |

Specific answers: *"Starting with ELF"*: not understood (nowhere parsed). *"Contains"*: only inside `find_items`. *"Not including"*: not parsed. *"Last 8 weeks"*: understood (`weeks=8`) but only by regex. *Misspellings*: `didYouMean` for item codes only. *Ambiguity*: `CLARIFY`/`UNCLEAR` fixed texts when routing fails. *Negation/exclusion*: MISSING. Filter extraction accuracy: **no tests, no golden cases** (no occurrence of "ELF", "starting with" or "prefix" in `ai/golden/*` or any test).

---

## 9. Business semantic layer
**MISSING as a layer.** Business terms are scattered as code constants and prompt prose; there is no glossary, metric catalogue or ontology. Evidence by term:

| Term | Defined where | Definition |
|---|---|---|
| Sales | `store_week.ty_sales` / `sales_item_week.net_sales` | net, GST basis not stated in code (UNVERIFIED) |
| Units | `qty` / `qty_sold` | |
| Stock / "actual stock" | `store_stock.inventory` | since migration 112 not reduced by Sold-not-Posted; **`tools.ts:377` comment and `ARCHITECTURE.md` still say it is** (stale) |
| Needs ordering | `order_needs` RPC (migrations 020-104) and `suggest.ts` | store-rule logic shared with the Order screen |
| Weeks of cover | `outlook.ts` (`rate13` 13-week average) | one item at a time |
| Overstock, slow mover, low stock, dead stock | **not defined** in code; `SLOW_RATE 0.5/week` exists only in ordering maths | "low stock" = the 20 lowest absolute quantities |
| Promo buy | `promo.ts` | see §11 |
| GP / margin | only `store_week.gp_*`, stripped | MISSING at item level |
| Seasonality | none | |
| Store tags/themes | `ai_store_context`, `ai_item_themes` (admin-entered) | feeds ordering boost only |

---

## 10. Conversation memory

| Mechanism | Detail | Evidence |
|---|---|---|
| Stored chat | `ai_sessions.turns` jsonb; each turn ≤9,000 bytes; the whole array trimmed past 16,000 bytes (table check 20,000); keep 50 chats/user; deleted after 90 days (`ai_prune`) | `060_ai_chat_history.sql:14-47` |
| Prompt window | last 6 turns, 300/600 chars per question/answer, 3,500 total | `chats.ts` |
| Preferences | `ai_memory` keys `report_by`, `period` | `memory.ts` |
| Notes | `ai_notes` (user saved) injected into the prompt | `chats.ts` |
| Follow-up | `looksLikeFollowUp` regex + `router-small` rewrite; `joinPeriod`/`joinItem` carry a period or item to a bare follow-up; `continueReport` carries `{by, filters, period}` of the **last report only** | `followup.ts`, `memory.ts` |
| Structured state (filters, selected rows, last result set) | **MISSING.** Tool results are not stored; a follow-up cannot refer to "these items" | |

### 10.1 The 4-turn scenario
1. "Show sales of items starting with ELF over 8 weeks." → store-level `sales_trend` (ELF dropped; EXECUTED, see Failure 2).
2. "What about 12 weeks?" → **EXECUTED:** `looksLikeFollowUp = true`, `joinPeriod = null`, `keywordRoute = null`, `continueReport = null` (no report context). The result depends on the live rewrite model (UNVERIFIED); it can restate the period only because the prior question text is in history. ELF is in history text but never in a structured filter.
3. "Only show items with less than 5 units in stock." → `looksLikeFollowUp = false`, `keywordRoute = orders`, rule → `get_stock {}`: lowest 20 store-wide items, **neither ELF nor 5 applied** (EXECUTED).
4. "Which of these should I reorder?" → `looksLikeFollowUp = true`, route orders, rule `NEEDS_ORDERING` → `get_orders {}` (store-wide per-vendor needs). "These" has no referent in code (EXECUTED).

Conclusion: filters from turn 1 are never carried as data, because there is nowhere to carry them. Memory is text, not state.

---

## 11. Forecasting and ordering engine
**Deterministic code; the LLM never chooses quantities.** All TESTED by unit tests in the repo; **not backtested against real history (MISSING)**.

| Piece | Method | Parameters |
|---|---|---|
| `outlook.ts` (`item_outlook`, `sales_outlook`) | `rate13` = 13-week average units/week, **flat carry-forward**; no trend, no seasonality, no promo uplift | MIN_WEEKS 4, HORIZON 13, DEFAULT_COVER 12 |
| `promo.ts` (`promo_buys`) | qty = ceil(rate × ((days to promo end + 1)/7 + 8 weeks)) − (stock + on order + transfer in + already in order), rounded **up** to MOQ; ranked by total saving = (normal − promo cost) × qty | AFTER_WEEKS 8; ≤40 lines |
| `suggest.ts` (generated from `src/lib/suggest.ts`, the Order screen's logic) | per-line reorder with safety stock `z × capped sd × √weeks` (≤50% of rate×cover), SLOW_RATE 0.5, REORDER_AT 0.5, MAX_MOQ_WEEKS 26 | shared with the UI |
| `order/context.ts planOrder` | store tag/theme rules adjust weeks of cover −50%…+100%, MAX_LINES 40 | admin-set rules |
| Lead time | proxied by `vendor_cover.cover_weeks` / `store_prefs.cover_weeks`; no supplier lead-time data | |
| Seasonality, trend, stock-out correction (censored demand), new-item cold start, promo uplift, cannibalisation, accuracy tracking | **MISSING** | |
| Forecast shown to the user | "forecast" column in promo lines and a template line; MIN_WEEKS rule hides items with <4 weeks | |

Hazards noted: the 13-week average includes stock-out weeks (understates demand) and is flat (a promo or Christmas week distorts it); no confidence interval is shown.

---

## 12. Response generation
- **Template path** (no LLM): `templateOnly` tools and any tool with a `template` (≈ a dozen). Text is produced by code from `forModel(result)`. **Defect D1** (EXECUTED): templates receive the *minimised* result, so a template that reads a field outside the tool's `modelFields` or `note` silently gets `undefined` (promo buys prints "for undefined" and loses the vendor note). See AI_FAILURE_ANALYSIS.md §1.4.
- **Model path**: agent prompt + `STYLE_RULE` + history + `Data returned by <tool> (use only this):` + JSON. One call; `think` tier for "why/compare/trend/should" wording.
- **Numbers:** the model is told to quote only returned figures; `checkOutput` verifies every figure in the answer against data/question tokens. This also means figures **in the user's question are accepted as evidence**.
- **Charts and cards:** the UI draws charts (`chartFor`) from the tool result; the chart is independent of the narrative (so a wrong tool gives a correct-looking chart).
- **Does the answer state the filters used?** **No** (no code or prompt requires it). That is why a store-wide answer to an ELF question reads as normal.
- **Streaming:** token SSE, then `confidence` and `sources`.
- **Voice:** optional TTS clips follow the answer as `speech` events (`b1bd548b`).

---

## 13. Guardrails
| Guard | Where | Status |
|---|---|---|
| Input: PII, injection, harm, write-intent regexes; length | `guards.ts:74` | IMPLEMENTED, TESTED |
| Policy: role per agent, tool allow-list per agent version | `policy.ts` `canUseAgent`, `ai_agents.allowed_tools` | IMPLEMENTED |
| Tool args: unknown param → blocked; `store_id` forced to the session's; limits clamped | `guards.ts:130-147` | IMPLEMENTED (but planner path **drops** unknown keys silently, `plan.ts:118`) |
| Cost fields stripped from model view | `stripCosts`, `modelFields` | IMPLEMENTED |
| Data freshness | `MAX_AGE_MS` | IMPLEMENTED |
| Output: figures, item codes, links/markup, other stores, off-topic (overlap ≥ 8%), citations | `guards.ts:212-257` | IMPLEMENTED, TESTED (52 hallucination golden cases) |
| Abstain below 0.55 confidence | `confidence.ts`, `ABSTAIN_TEXT` | IMPLEMENTED; confidence is heuristic (path + guard results), not calibrated on real data |
| **Constraint-satisfaction check ("was every requested filter applied?")** | none | **MISSING** |
| **Result-vs-question scope check ("is this store-wide when the question named a subset?")** | none | **MISSING** |
| Row-level security | DB | IMPLEMENTED (RLS test file not run here) |
| Writes | the AI never writes business data; `draft_order`/`promo_buys` write an `ai_drafts` row, and `draft_reminder` an `ai_reminders` row; a person must tap Add | IMPLEMENTED |
| LLM-as-judge sampling | `ai-worker`, `judge` alias, jobs hold minimised evidence cleared once judged | IMPLEMENTED; schedule/real-data results UNVERIFIED |

**Answer to the audit's question:** the system does **not** verify that every requested constraint was applied. It verifies only that numbers and codes in the text exist in the data.

---

## 14. Error handling and observability
### 14.1 Error texts (grep of `Try again` / `try again`)
| Text | Source | Cause |
|---|---|---|
| "That data is unavailable right now. Try again in a moment." | `errors.ts` `tool_failed` | tool threw or hit the 10 s limit |
| "Something went wrong. Please try again." | `errors.ts` `internal` | unexpected exception in orchestrator |
| "...Try again." | `errors.ts` `model_bad_output` | model returned unusable output twice |
| "George could not answer. Please try again." | `handler.ts:72` (HTTP 500) and `chat.ts` (non-OK) | uncaught handler error / network |
| **Try again** button | `George.tsx:403` | any failed turn with `retryable !== false` |
| "I could not run that lookup. Try asking in a different way." | `orchestrator.ts:153` | tool args blocked |
| `WHICH_STORE`, `CLARIFY`, `UNCLEAR`, `NO_SHIPPING`, `CANNOT_ANSWER`, `ABSTAIN_TEXT` | fixed strings | various |

Failure categories **are distinguished in code** (≈ 14 codes in `errors.ts` with `retryable` flags) and written to `ai_audit.outcome`/`detail` and `ai_traces.outcome`, but the **user always sees a generic message**, and until `b1bd548b` a tool failure did not record *why* (timeout vs database error) (`orchestrator.ts:247`).

### 14.2 Telemetry
`ai_traces` per request (route_by, plan_by, path, latency, tokens, cost, model, fell_back, degraded, cached, confidence, guard layer, question ≤500 chars); `ai_spans` per step; `ai_audit` per tool call; admin screens read them; alerts (`alerts.ts`) run in the worker: fallback rate, error rate, monthly token cap. **Not present:** per-step latency percentiles in production dashboards (UNVERIFIED), user feedback joined to traces (`ai_feedback` exists), request/response payload capture for debugging (by design: only the question ≤500 chars is stored).

---

## 15. Critical failure investigation
Full 17-stage traces: **[AI_FAILURE_ANALYSIS.md](AI_FAILURE_ANALYSIS.md)**.

### Failure 1: "What are the best promo buys?" → "Try again"
- **CONFIRMED (EXECUTED/READ):** routing = orders → `promo_buys` (rule) → template, so the model is not involved; "Try again" can only come from `tool_failed`/500 and the retry button.
- **Most probable root cause (not provable here):** before `b1bd548b` the tool fanned out up to 25 vendor RPCs at once, exceeding the 10 s tool limit. The same commit limits it to 6 vendors, 3 at a time, and records failure reasons. **Deployment of that fix: UNVERIFIED.**
- **Alternative hypotheses:** RLS rejection of the `ai_drafts` insert for non-members; other database errors.
- **Additional defect found (CONFIRMED by execution):** even when it works, the text says "for undefined" and loses the other-vendors/not-read note (D1).

### Failure 2: "Sales of items starting with ELF, last 8 weeks" → whole store
- **CONFIRMED (EXECUTED):** rule routes to `sales_trend {weeks:8}`, a `store_week` query with **no item dimension**; "ELF" is not parsed anywhere; the output guard cannot detect a missing filter.
- **Structural cause (CONFIRMED by reading):** no tool has a prefix/description filter; `ai_sales_report` filters only vendor/category/division/status; planner/understand cannot pass what no tool declares; the "last N weeks" rule pre-empts the model.
- **Which path the live request took: UNVERIFIED** (needs the `ai_spans` for that trace).

---

## 16. Functional capability matrix
Full table: **[AI_CAPABILITY_MATRIX.md](AI_CAPABILITY_MATRIX.md)**. Result of the 30 questions at the deterministic layer: **2 supported** (one with defects), **7 partial**, **21 unsupported**; at least 6 return a confident wrong-scope answer (rows 4, 5, 9, 10, 11, 25) and row 3 does the same via the model path. No question was run end to end against a live model or live data.

---

## 17. Performance and scalability (26+ stores, 150+ users)
No load test exists (MISSING). What the code shows:
- **Per-request database work:** auth + `ai_ok` + session + parallel loads (`handler.ts:198-208`) + the tool query + audit/trace/session writes: roughly 8-12 round trips per question (READ; not measured).
- **Edge function state:** the circuit breaker and any in-process cache are **per isolate**, so counters are not shared across instances (READ).
- **Rate limit** is in the database (`ai_rate_take`), shared and correct across instances; the 20/min cap protects providers.
- **Hot spots:** `ai_order_inputs` per vendor (13-week aggregation, the cause of the promo timeout), `ai_business_item_sales` for whole-business questions (reads every store's rows week by week), `find_items` `ilike '%word%'` without a trigram index, `allRows` paging up to 50,000 rows, the 10 s tool limit (not scaled to data size).
- **RLS cost:** policies use `(select my_store_ids())` once per query (prior optimisation, memory note), still evaluated per query.
- **Model concurrency:** single-model real-data chains for chat-primary and router-small: a provider outage or 429 storm takes the assistant down (no second model), the breaker then fails fast.
- **Admin vs store users:** admins touch all stores; the many-store scope forces "whole" tools or asks "Which store?".
- **Benchmarks:** the repo's `bench-latest.md` (2024-11-24) reports template p50 98 ms and model p50 1,374 ms on **synthetic data and free models**; these are not production figures and predate the current models, `understand`, and multi-store scope. No production latency/cost number was available to this audit.
- **Cost model:** per-token caps exist; real monthly spend: UNVERIFIED.

---

## 18. Testing and evaluation
| Asset | Content | Status |
|---|---|---|
| Unit/integration tests | 82 files in `_shared/ai` and `src/lib/ai`, hermetic with fake models | PASS: 1,263 tests (run in this audit) |
| `e2e.test.ts` (+`run-e2e.sh`), `ai/tests/rls.sql` (+`run-local.sh`) | real Postgres 16 + pgvector, RLS, tools | exist; **not run** here (need local Postgres) |
| Live tests (`live.e2e`, `calibrate.live`) | real models | skipped (42 tests); would call paid providers |
| Golden sets (`ai/golden/*.json`) | v0 20 questions, asked 9, hallucination 52 cases, ops-retrieval 11, judge-labels 20 | exist; synthetic; **no prefix/description/threshold/exclusion cases; no multi-turn filter-carry cases; no promo-buy cases** |
| Evaluation gating | `ai_record_eval`/`ai_publish_agent` refuse to publish an agent version without a passing run | IMPLEMENTED |
| Real-data accuracy eval | **MISSING** (deferred per project memory) | |
| Regression for the two failures | none existed; promo fan-out has a unit test of the vendor cap (`promo-tool.test.ts`) but **not** of the minimised-template path | |

---

## 19. Technical debt ranked
| P | Item | Evidence |
|---|---|---|
| **P0** | No filter/entity model: prefix, description, threshold, exclusion, brand cannot be expressed; rules pre-empt the model | §8, Failure 2 |
| **P0** | No post-condition check that results match the request; answers do not state applied filters | §13 |
| **P0** | Promo fan-out/timeout fix deployment unverified; tool time limit not scaled; `promo_buys` template defect D1 | Failure 1 |
| **P1** | Memory is text only; no structured state or result reference ("these") | §10 |
| **P1** | Unused data with a product use: `store_day`, `stock_counts`, `transfer_requests`, potential sales; no item GP/cost history; 26-week item window; no item-level LY | §7 |
| **P1** | Single-model real-data chains (no fallback) for chat-primary and router-small | §3 |
| **P1** | No real-data evaluation; goldens miss the failing categories; no CI test on the minimised-template path | §18 |
| **P2** | Semantic layer absent (overstock, slow mover, cover undefined); stale docs/comments (stock definition, "free NVIDIA models", pipeline) | §9 |
| **P2** | Generic user-facing errors; error causes only in audit rows | §14 |
| **P2** | Planner drops unknown args while the loop blocks them: inconsistent | §13 |
| **P2** | Prompt conflicts (style rule vs agent prompts), empty prompt on a missing key, `modelPlan` 60 tokens may truncate JSON | §4 |
| **P3** | Flat 13-week forecast (no seasonality/trend/stock-out correction); no backtest | §11 |
| **P3** | `find_items` has no trigram index; fixed row caps without "more available" notice | §7 |
| **P3** | Per-isolate breaker/cache state; no load test | §17 |

---

## 20. Final summary

### 20.1 Executive summary
George is a hand-built, rule-first assistant over 29 read-mostly tools, with strong **safety** engineering (caller-JWT RLS, tool allow-lists, cost stripping, figure/code verification, audit and traces, token caps) and a **narrow, brittle language layer**. Questions are routed by keyword and regex to fixed tools whose parameters cannot express most analytical constraints. When a constraint cannot be expressed it is **silently dropped** and the answer is still fluent, passes the output guard and shows a chart, so a wrong-scope answer looks right. Both reported failures follow from that design: Failure 2 is a structural capability gap (no item-prefix filter, no filter slot, a regex that pre-empts planning); Failure 1 is most probably an operational timeout from unbounded vendor fan-out, fixed in code on 2026-12-16 but not verifiably deployed, with a separate wording defect on the success path.

### 20.2 Diagrams: §2. Agent/tool inventory: §5, §6 and AI_TOOL_SCHEMAS.md. Model configuration: §3.

### 20.3 Data availability matrix: AI_DATABASE_SCHEMA.md §4 (summary: sales weekly, 26 weeks item level; no item GP; stocktake/transfer/daily data present but unused; BigCommerce absent).

### 20.4 Capabilities: §16 and AI_CAPABILITY_MATRIX.md.

### 20.5 Confirmed vs suspected causes
| Confirmed (code read and/or executed) | Suspected (needs live data) |
|---|---|
| No prefix/description filter exists anywhere | Failure 1 was the 10 s fan-out timeout |
| `rulePlan` maps "last N weeks" sales questions to store-level `sales_trend` | Failure 1 might be RLS on the draft insert |
| Output guard does not check constraints | Which path Failure 2 took with `understand` on |
| Templates receive minimised data (D1) | Whether `understand` is on live and how the model behaves |
| Follow-ups do not carry filters (no state) | Real-data accuracy of all answers |

### 20.6 Missing components
Filter/entity extraction into a typed query object; a generic, parameterised sales/stock/catalogue query tool (with prefix, text, threshold, exclusion, group by, period); a constraint-satisfaction verifier and "filters applied" disclosure; structured conversation state; business metric catalogue; real-data eval harness with filter-heavy goldens; item-level GP/cost, daily and transfer/stocktake tools; model fallback for real data; load testing.

### 20.7 Top 15 priorities for a redesign
1. Introduce a typed query intent (metric, entity filters incl. prefix/text, period, comparison, threshold, grouping, exclusions) produced by the model with schema validation.
2. Replace the 29 narrow tools for sales/stock/catalogue with a small set of parameterised, RLS-safe query tools driven by that intent.
3. Add a verifier: every filter in the intent must appear in the executed query and the result's scope; otherwise say so or refuse.
4. Always state applied filters, period and store in the answer.
5. Remove regex pre-emption: let rules only handle exact, unambiguous cases and let entities override.
6. Persist structured conversation state (last intent, result set ids) for follow-ups.
7. Add item-text/prefix search with a trigram or FTS index.
8. Add a metric/term catalogue (overstock, slow mover, cover, low stock) used by both tools and prompts.
9. Add item-level cost/GP and longer item-sales history where the business wants margin questions.
10. Expose existing unused data (daily, stocktake, transfers, potential sales).
11. Bound tool work by data size (budgeted vendor fan-out, async for heavy reports) instead of a flat 10 s.
12. Give real-data chains a second approved model; keep the breaker shared (DB or Redis).
13. Build a real-data eval set with filter, multi-turn and promo cases; gate publishing on it.
14. Surface failure causes to the user and support (specific, safe messages) and join feedback to traces.
15. Backtest and improve forecasts (seasonality, stock-out correction, promo uplift) before offering more forecast features.

### 20.8 Files most relevant to a redesign
`supabase/functions/_shared/ai/{orchestrator,plan,router,understand,catalogue,report,tools,guards,minimise,memory,followup,period,outlook,promo}.ts`, `ai/prompts/*`, `supabase/migrations/{012,083,084,057,045,121}*.sql`, `src/George.tsx`, `src/lib/ai/*`, `ai/golden/*`, `ai/ARCHITECTURE.md` (stale).

### 20.9 UNVERIFIED list
Live `ai_models`, `ai_agents` and `ai_settings` contents; whether `understand` is on; which commit is deployed (and whether `b1bd548b`/`25c46c35` is live); which secrets and `AI_DATA_CLASS` are set; the `ai-worker` schedule; real-data accuracy and latency; trace of either reported failure; RLS test results and e2e suite (not run here); Deno runtime limits (wall time, memory) of the edge function; sales GST basis; whether any category/division is literally named "ELF"; behaviour of every model-dependent path (route fallback, planner, understand, follow-up rewrite, answer wording).

### 20.10 Application impact
No application file was modified. The Android app needs no rebuild.
