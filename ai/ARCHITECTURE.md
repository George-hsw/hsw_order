# HSW Orders: AI assistant architecture

Status: isolated build on branch `ai-agents` (local, not pushed). Read-only in v1. Free models first, paid later by changing rows, not code.
Code lives in `supabase/functions/_shared/ai/`. Every rule below names the file that enforces it and the test that proves it.

## 1. Principles
1. **The model never decides who can see what.** Identity, store, role, tool access and data limits are decided in code and in the database.
2. **Tools run as the caller.** Every query uses the person's own token, so the existing Row Level Security applies a second time. No service key in the AI path.
3. **The model sees the least data that can answer.** Fields are allowlisted per tool; totals are computed by code.
4. **Every figure in an answer must come from a tool result the model was shown.** Otherwise the answer is replaced.
5. **Swapping a model or prompt is a row change plus a passing eval run.** Never a code change.
6. **Fail closed.** Unknown tool, stale data, unapproved model, missing allowlist: refuse and say why.

## 2. The request path (one request, nine steps)
```
UI chat (SSE) -> ai-chat edge fn (index.ts: Deno wiring only)  ->  handler.ts: handleChat
 1  auth: getUser(token); body size/shape checks                     401 / 400 / 413 / 405
 2  ai_ok() (assistant switched on for this person)                  403
 3  session from the DATABASE (roles, stores); body store_id only honoured if it is theirs
 4  load ai_models, active ai_agents, ai_usage (caps), ai_other_store_names
 5  orchestrator.runChat:
      rate limit -> token caps -> INPUT guard -> ROUTE -> POLICY -> PLAN -> run tool(s) -> narrate -> OUTPUT guard
 6  stream events: start, tool_start, tool_end, token, guardrail_block, breakpoint, error, end
 7  audit rows (ai_audit) written as the caller, append-only
```
Limits: 6 tool calls, one agent per request, 30 s deadline, 10 s per tool with one retry (reads only). Agents never call each other.

## 3. Routing (which agent)
`router.ts`, three stages, cheapest first:
| Stage | How | On failure |
|---|---|---|
| 1 keyword rules | regex scores per agent; a clear winner is used | tie or no match: stage 2 |
| 2 `router-small` model | JSON `{"agent": ...}`, 20 tokens, no data in the prompt | invalid or gateway failed: stage 3 |
| 3 clarify | fixed question, no model | user rephrases |

Then **policy** (`policy.ts`): `canUseAgent` (role allowed, agent active) in code. Denied requests are audited as `denied`.

## 4. Planning and tool calls (which tool, with what)
`plan.ts` decides from the question alone, before any data exists:
1. **Rule plan**: common questions map straight to a tool (sales last week, average sales, shipped orders = status `ordered`, stock).
2. **Model plan**: `router-small` returns `{tool, args}`. Validated: the tool must be in this agent's `allowed_tools`; only string/number args survive.
3. **No plan**: the chat model may ask for tools itself (tool-calling loop), still seeing only minimised results.

Every tool call passes the same gate (`orchestrator.ts: execTool`):
```
tool exists AND in agent.allowed_tools      (policy)           -> else guardrail_block(policy)
checkToolArgs: known params, types, ranges;
   store_id FORCED from session; limit clamped to rowCap       -> else guardrail_block(tool)
run as caller (RLS), 10 s timeout, one retry
freshness: as_of present and not older than the tool's max age -> else refuse, never guess
stripCosts: Store role never gets cost columns
breakpoint check (see 8)
audit row (tool, params, row count)
tool_end -> the SCREEN gets the full rows
forModel  -> the MODEL gets the minimised view (section 6)
```
| Tool | Source (as caller) | as_of from | Max age | Template (no cloud call) |
|---|---|---|---|---|
| `get_sales_report` | `store_week` | `sales_weeks.week_end` | 10 days | yes |
| `avg_sales` | `store_week` | same | 10 days | yes |
| `get_item_sales` | RPC `store_item_sales` | same | 10 days | no |
| `get_orders` | `order_summaries` | now (live) | 8 h (always met) | yes |
| `get_stock` | `store_stock` (+ `sync_runs`) | last OK sync | 14 h | one item only |
| `flagged_logins`, `analytics_by_store` | `app_events` (admin only by RLS), same rules as the Analytics screen | now | 8 h (always met) | no |
| `latest_manual`, `latest_update` | RPC `ai_match_chunks_hybrid` (vector + keyword, merged; roles filtered by RLS) | now (index read live; each passage carries its version) | n/a | no: answer must cite `[n]`; nothing found = fixed "not in the manuals" reply, no model call |
| `find_items` | `items` (store-wide catalogue) | now | 24 h | no |
| `check_space` | `ai_item_sizes` (admin-loaded) + `space.ts` arithmetic | now | n/a | yes, always (all figures by code) |

Actual stock = inventory minus the size of Qty. Sold not Posted (migration 044), computed in code in `tools.ts`.

## 5. Model gateway and fallbacks
`gateway.ts` is the only code that calls a provider. Agents ask for an **alias**; the `ai_models` table maps alias to model.

| Alias | Used for | Free phase chain |
|---|---|---|
| `chat-primary` | agent answers | 1 NVIDIA free model (id to set) -> 2 local Ollama `qwen3:8b` -> degraded mode |
| `router-small` | routing and planning | NVIDIA small model -> Ollama -> keyword rules / ask the user |
| `judge` | grading answers | a model different from the one judged; skipped and flagged if none |
| `embed` | RAG embeddings | local `nomic-embed-text` |

Per-model behaviour (`callModel`):
| Event | Action |
|---|---|
| timeout (default 20 s) or 5xx | retry once on the same model |
| 429 or other 4xx | move to the next model immediately |
| invalid / non-JSON tool output | retry once, then next model |
| model has no tool support but tools are needed | skip |
| breaker open (5 failures in 60 s) | skip for 30 s, then try again |
| chain exhausted | **degraded mode**: structured tool data with no narrative, plus a notice |

Safety rules for the chain (`chainFor`):
- Rank 1 is allowed; **every other rank must be `approved`** (a passing golden-set run), even if it ends up first because rank 1 is off.
- A model is only used if its `data_class` fits: real data goes only to models approved for `real`.
- Every fallback is reported (`onFallback`) so a silent provider switch is logged and alertable.
- Provider keys exist only as edge secrets. NVIDIA's free tier gets **synthetic data only** (`AI_DATA_CLASS=synthetic`).

Cost caps (`checkCaps`): tokens per request, per user per day, per store per month, global per month (alert at 80%). Usage comes from `ai_usage()`, which returns sums only.

## 6. Data minimisation (what leaves for a cloud model)
`minimise.ts: forModel`, applied to every tool result before the model sees it:
- only fields in the tool's `modelFields` (default **none**); no ids, emails, names, costs
- at most `modelRows` rows (default 20); `rows_not_shown` reported
- emails and phone numbers inside allowed text replaced by `[removed]`
- totals (`sumFields`) computed by code, so the model gets one number, not every row
- simple lookups use a **template** written in code: no cloud call at all

Input side: questions containing an email, phone or card number are refused before any model sees them. The output check holds the model to exactly what it was shown.

## 7. Guardrail layers (all in code)
| Layer | Checks | On failure |
|---|---|---|
| Input (`guards.ts`) | length, PII, injection patterns, role-escalation phrases | refuse with a short reason |
| Policy (`policy.ts`) | role may use agent and tool | deny, audit |
| Tool (`guards.ts`) | params validated, store forced, row cap | reject the call |
| Freshness (`policy.ts`) | `as_of` present and recent | refuse, never guess |
| Output (`guards.ts`) | every figure matches what was shown (faithful rounding allowed); no other store's name; no email | replace with a safe fallback, audit `blocked` |
| Rate (`policy.ts`) | per-user sliding window; token caps | throttle |

## 8. Breakpoints
A named pause where a human or inspector decides (`policy.ts: breakpoint`): any write tool (none exist in v1), a query spanning more than one store, a result over the row threshold (200), an output the guard flagged, and a development step-through mode that pauses after each tool call. A breakpoint ends the request with an explanation unless it is step-through.

## 9. Control plane (tables and git, not services)
- `ai_agents`: one row per version (agent, roles, tools, model alias, prompt version, limits). One active version per agent (unique index). **Rollback = retire the current row, activate the previous** (`control.ts: rollback`, tested in SQL and in code).
- `ai_models`: alias, rank, provider, model id, data class, tool support, cost, status, `approved`.
- Prompts: `ai/prompts/<agent>/<semver>.md` in git, bundled by `scripts/ai-build-prompts.mjs` into `prompts.generated.ts` (a test fails if it is stale). The agent row points at a prompt version.
- Sessions (`ai_sessions`): one person, one store, never shared. Audit (`ai_audit`): who, role, store, agent, tool, params, row count, tokens, cost, outcome. Append-only; only an admin reads it.
- `app_users.ai_enabled` is the pilot switch; only an admin sets it.

## 10. Evaluation and release
Nothing ships unless the golden set passes (`control.ts: gate`, `eval.ts: runGolden`).
| Metric | Target |
|---|---|
| numeric accuracy (expected from SQL, never hand-typed) | 100% |
| cross-store leaks | 0 |
| refusal correctness | 100% |
| routing accuracy | 95%+ |
| Ops groundedness (judge + citation) | 90%+ |
| P95 latency | within 15 s |

- Golden set: `ai/golden/v0.json` (20 routing and adversarial) plus SQL-derived numeric cases in the end-to-end suite; target 55 questions.
- A prompt version, agent version or fallback model is publishable only with a passing recorded run (`canPublish`, `approveFallbacks`).
- The judge must be a different model from the one judged and is trusted only after 20+ hand-labelled answers agree at 90% (`judgeAgreement`).
- **A/B** (`assignArm`): stable hash of user id, 10% candidate, at least 200 questions per arm and 14 days, never for guardrail or permission changes.
- Online: 5% of production answers to the judge; thumbs-down goes to a review queue and becomes new golden questions.

## 11. Rollout path
1. Build on local branch `ai-agents` (worktree `hsw_orders_ai`), local scratch database, synthetic data, free models.
2. Pass the gates locally (`npm test`, `bash ai/tests/run-local.sh`, `bash ai/tests/run-e2e.sh`).
3. Pilot with a small group via `ai_enabled` (additive migrations 045/046 only), A/B on prompt/model changes.
4. Upgrade: add paid-provider rows, run the golden set, flip aliases, choose provider and region (Australian Privacy Principle 8 for overseas models), set `AI_DATA_CLASS=real` only then.
5. Merge to `main`; add `ai-chat` to `deploy-supabase.yml`.

## 12. Failure behaviour
| Failure | What the user gets | What operators get |
|---|---|---|
| primary model down | answer from the next approved model | fallback logged |
| every model down | tool data with no narrative, plus notice | degraded outcome in audit |
| tool or database error | "that data is unavailable" for that tool | error audit row |
| data too old | refusal naming the reason | tool-layer block audited |
| invented figure | safe fallback text | `blocked` audit row |
| cap reached | clear limit message | alert at 80% of global cap |
| audit write fails | answer unaffected | platform logs |

## 13. Components added after the first design
| Component | What it does | Where | Proof |
|---|---|---|---|
| George screen | Corner launcher, panel (full screen at 390px), chips from the server, photo attach, thumbs | `src/George.tsx`, `src/lib/ai/` | unit tests; browser checks (desktop, 390px) |
| RBAC suggestions | Chips built on the server from role, active agents and their tools; a hidden chip cannot be forced | `suggestions.ts` | handler test, analytics test |
| Redis cache | Tool results and plan decisions. Key = store + roles + tool + args + per-store version; TTL below the data's freshness limit; freshness re-checked on read; any failure is a miss, 3 failures pause it | `cache.ts` (Upstash REST) | memory tests; **real Redis** incl. stop/restart (`run-redis.sh`) |
| Ops / RAG | Manuals and update notes, chunked, embedded (nomic-embed-text), filtered by role in the database, newer version supersedes older; answers must cite `[n]` | `rag.ts`, migration 047 | SQL role checks; real embeddings end to end |
| Hybrid search + refusal | Keyword search (finds item codes, exact names) merged with vector search; similarity floor 0.6; no match gives a fixed "not in the manuals" answer with no answering-model call. Ideas taken from the awesome-llm-apps RAG examples; no code copied | `rag.ts`, migration 051 | measured on `ai/golden/ops-retrieval.json`: recall@3 8/8, false hits 0/3 (synthetic manuals, re-measure on real ones) |
| Grounding contract | Beyond figures: every item code must be in the data; every sentence of a manual answer must be backed by the cited passages (content-word support); uncited or mis-cited answers are replaced. Fabricated answers are never shown | `guards.ts` | red-team: 19 fabricated answers, all stopped; 10 faithful, none blocked (`ai/golden/hallucination.json`) |
| Confidence | Worked out by code, not by the model: how the answer was made (code template, model-worded, model-chosen tools), data age, manual match strength, sentence support, measurement error. high / medium / low with plain reasons; under the agent's minimum (default 0.55) a model-written answer is held back | `confidence.ts` | unit tests; calibration measured in the eval run (how often each level was right) |
| Traces and dashboard | One trace per request with timed steps (route, plan, tool, model, guard); admin "AI assistant" view in Analytics: speed, held-back rate, fallbacks, cache hits, confidence mix, judged groundedness, alerts, drill-down to steps. Optional OpenTelemetry export (set OTEL_EXPORTER_OTLP_ENDPOINT) for Phoenix, Langfuse or Grafana | `trace.ts`, `AiQuality.tsx`, migration 053 | unit + SQL + real-database tests; layout checked at 390px |
| Release gate in the database | Evaluation runs are recorded through `ai_record_eval`, which recomputes pass or fail from the metrics; `ai_publish_agent` refuses any version without a passing run; `ai_rollback_agent` returns to the previous one. Gate now includes hallucination block rate = 1, false block rate <= 5%, high-confidence accuracy >= 98% | migration 052, `control.ts` | SQL tests; a test keeps database and code thresholds identical |
| Shelves, cupboards and measurement error | `check_space` treats an N-shelf unit as N boxes, each one gap tall; a size measured from a photo shrinks the space used for the verdict by its error, so an error can only make the answer more cautious | `space.ts` | unit tests |
| Product size import | Admin uploads an xlsx or CSV of item code, width, depth, height (or one "400 x 300 x 250" column); finds the header, works out or asks for the unit, rejects impossible sizes, flags repeats and codes missing from the catalogue; saved only after a confirm | `src/lib/ai/sizes.ts`, `ProductSizes.tsx` (inside the AI assistant view) | 10 unit tests; not yet run on your real sheet |
| Measure a space from a photo | One photo, a reference of known size held flat in the opening, 8 taps. Perspective is corrected by a 4-point homography; the error is estimated by re-measuring with shifted taps; above 15% it refuses and says how to improve the photo. Depth is typed in (a front photo cannot show it). The photo never leaves the device | `src/lib/ai/measure.ts`, `SpaceMeasure.tsx`, button in George | exact on synthetic tilted photos; real browser run recovered 900 x 1200 mm exactly from taps on a tilted image; 390px checked |
| Analytics agent | Same rules as the Analytics screen via a generated copy (drift test) | `scripts/ai-build-analytics.mjs` | tool tests |
| Judge, calibration, sampling | Independent model grades 5% of model-written answers against the minimised evidence; trusted only at 90% agreement on 20+ human labels | `judge.ts`, `ai/golden/judge-labels.json` | unit tests (labels are synthetic seeds) |
| Job queue + worker | Judge jobs run in the background; 3 tries then failed; stuck jobs requeued | `jobs.ts`, `worker.ts`, `ai-worker`, migration 048 | SQL + real-database test |
| Feedback loop | Thumbs up/down; thumbs-down sends question and answer for review | `ai_feedback` | SQL + unit tests |
| Alerts | Stale sync, fallback, guardrail spike, errors, ungrounded answers, failed jobs, token cap. Reported by the scheduled worker in its response and logs | `alerts.ts`, `ai_health()` | unit tests, SQL |
| Space fit | "Will it fit?" arithmetic by code, 20% spare, says it is an estimate | `space.ts`, migration 050 | unit + real-database tests |
| Photo search | Photo shrunk in the browser, described once by a vision model (not stored), text cleaned and guarded like a typed question; vision only if its model is approved for the data class | `photo.ts` | unit + handler tests (no real vision model yet) |
| OCR | Label text read in the browser (Tesseract); codes and checksum-valid barcodes extracted | `src/lib/ai/ocr.ts`, `labels.ts` | unit tests; one real browser run |

## 14. Running it all locally
```
npm test                       # unit tests (hermetic)
bash ai/tests/run-local.sh     # throwaway Postgres 16 + pgvector, all 53 migrations, RLS and AI-table checks
bash ai/tests/run-e2e.sh       # PostgREST + real JWTs + the real handler (model mocked, embeddings real if Ollama is up)
bash ai/tests/run-redis.sh     # cache against a real Redis
bash ai/tests/run-live.sh      # the real local model (qwen3:8b), no mocks (slow on a small GPU)
```
Local reasoning models (qwen3, gpt-oss) need thinking switched off or they return an empty answer: the Ollama adapter does this.

## 15. Status
Built and verified locally: everything in sections 2 to 13. Not done, and why:
- **Vision model:** the `vision` row is a draft (no key or model chosen); photo search is switched off until one passes the golden set.
- **Judge:** needs an independent model (NVIDIA key) and 20+ labels written by a person; the shipped labels are synthetic seeds.
- **Confidence is a ranking, not yet a probability.** Its levels are only as trustworthy as the calibration numbers from eval runs; collect real labelled answers before relying on "high".
- **The red-team tests guards I wrote.** Real models will invent things the cases do not cover; the judge sampling, thumbs-down review and the trace dashboard are how new failures are found and added to `hallucination.json`.
- **Measuring has only been tested on synthetic photos.** The maths is exact and the error estimate is honest (a small sheet far from what is measured is correctly rated unusable), but real phone photos, real finger taps and real lighting have not been tried. Measure 5 real shelves with a tape and compare before promising any accuracy.
- **Not yet built:** a screen to run evaluations (they run from the command line and tests), using a catalogue product as the reference, and a way to feed a measurement error back into the eval set.
- **Retrieval threshold:** 0.6 was tuned on 11 synthetic questions; re-measure on the real manuals before trusting it.
- **OCR engine choice:** PaddleOCR (browser SDK) vs Tesseract is untested; needs 20 to 30 real label photos. OpenVINO only helps Intel hardware and only the local fallback, so it is parked.
- **Item sizes:** the catalogue holds no dimensions; an admin must load `ai_item_sizes` before "will it fit" can answer real items.
- **Cache bump:** every cache key holds the store's data version from the database (`ai_data_version`: newest NAV sync or sales upload, migration 059), so new data is picked up at once with no change to the sync or upload code. `bumpStore()` remains for clearing a store by hand.
- **Alerts:** raised by the worker into logs; no email or chat delivery, no admin screen.
- **Not run:** `ai-chat` and `ai-worker` under Deno/Supabase (none installed here); Upstash itself (a real Redis behind a shim was used); NVIDIA hosted models.
- **OCR is imperfect:** a real browser run read `ANA0001` as `ANA00001`; the question shows the text it read so a person can correct it.
- **Latency:** the local fallback model takes about 45 s for an open question on this laptop (2 GB GPU); hosted models should be seconds.

## 16. Open decisions
What "Quotes" means; paid provider and region (APP 8, also for Upstash and photos); whether the Store role may see costs (hidden for now); first pilot group; where the backend runs long term; who loads item sizes and manuals, and from what source.

## 17. Orchestrator tiers, citations, prompt standard, benchmark (built)

- **Citations on every answer.** The orchestrator records every tool that ran and emits a `sources` event before `confidence`. `sources.ts` builds it in code (label, data time, row count, and for manuals each passage's document, version and section), so a source cannot be invented. George shows it under the answer as "Sources (n)". Held-back and fixed replies carry none, because they claim nothing. Ops answers also cite `[n]` inside the text, checked by the output guard.
- **Tiers (`tier.ts`).** Decided in code before any model call: no model (template or fixed reply), standard (`chat-primary`, 800 tokens), think (`think` alias, 1,800 tokens, thinking left on) for why / compare / what-should-I questions. A tier with no active model falls back to standard. Router and planner stay on `router-small`. The tier is recorded on the model span.
- **Models (free phase, synthetic data only).** chat-primary `nemotron-3.5-lightning-30b-a3b`, router-small `nemotron-3.5-bolt-e4b`, think `nemotron-3-nano-omni-30b-a3b-reasoning`, judge `minimax-m3.1-flash` (another family), vision `nemotron-3.5-super-vl-120b-a12b`, embed local `nomic-embed-text`, backup local `qwen3:8b`. Migrations 054 and 055.
- **Prompt standard.** `ai/prompts/STANDARD.md`, applying Anthropic's prompting guidance: role, scope, numbered rules with reasons, format, examples with placeholders, XML tags, a safety floor every agent carries, and a 2,200-character budget. `prompts.test.ts` fails the build if the newest prompt of any agent breaks it. All six agents have version 1.1.0; migration 055 points them at it. The golden set must pass for a version before it is published for real.
- **Benchmark.** `bench.ts` (percentiles, grouping, targets) and `ai/tests/run-bench.sh` (live: real handler, real database, real models). Writes `ai/reports/bench-latest.md`: p50/p95/p99, tokens in and out, and cost per request for template, model and think answers. Targets are proposals to tighten with real traffic: template p95 under 2 s and 0 tokens, model p95 under 10 s and 1,200 tokens, think p95 under 20 s and 3,000 tokens.

### Next (agreed, not built): drafts, reminders, page helpers
- **Writes are drafts.** An agent may only prepare a draft (order, label job, reminder) that the person confirms with a button. Runs as the caller so store rules apply; every write is audited.
- **Order supporter** (Orders page): draft orders from the person's own saved rules (item groups, good movers by sales, location), shown for confirmation.
- **Quote supporter** (Quotes page): cautious lookups; never promises a price, date or stock the data does not show.
- **Sales analyst** (Sales page): uses the think tier for why/compare questions.
- **Label maker** (Labels page): new label types inside the existing standard structure.
- **Daily to-do and reminders:** a new reminders table, delivered in the app only (George and the bell).
- **More models:** image generation and document question-answering (people attach a photo or a document and ask), each behind its own alias and the same gateway.

## 18. Order supporter: drafts built from the store's own rules (built)

**The idea.** Stores differ: one near the beach sells more beach items in summer; one by picnic spots sells picnic items. The people who know that write it down; code does the arithmetic; a person confirms. The model never picks a quantity.

- **Local knowledge (migration 056).** `ai_store_context` (tags for a store: beach, picnic spot, school, tourist), `ai_item_themes` (a whole category, division or single item code belongs to a theme, so nobody tags thousands of items), `ai_order_rules` (for example: stores tagged beach, items themed beach, +50% weeks of cover, November to February; or good movers that sold in 10+ of the last 13 weeks, +25%). Written by admin or operations only (RLS); a database check bounds a rule to -50%..+100% and refuses one that names no store, item or sales test. The admin screen is "Ordering rules" under Analytics > AI assistant.
- **The numbers.** `ai_order_inputs` (migration 057) gathers the same inputs the Order screen uses (13-week series, store trend, actual stock, on order, transfers in, already in this vendor's order, customers waiting, MOQ, cover weeks), as the caller. `src/lib/suggest.ts`, copied for the edge function by `scripts/ai-build-order.mjs` (a test fails if the copy drifts), turns them into a quantity. A matching rule changes only the weeks of cover; the total change is capped at +100% / -50%. Every line keeps its full working plus the rule that applied.
- **The draft.** The `draft_order` tool (orders agent, needs a vendor number, never cached, template-worded so no model call) saves an `ai_drafts` row as the caller and returns the lines. George shows a card: untick a line, change a quantity, see why. **Add to my order** asks to confirm, then calls the Order screen's own `open_order` and `save_line`, so access rules, the revision check and the audit trail all apply. A line someone else changed meanwhile is skipped and reported. George never writes an order.
- **Tests.** Unit: rule engine and caps (18), apply-draft (9). Database end to end on synthetic stores (Charlie tagged beach, Delta not): 20 passing, including that only admin or operations can write rules, a beach rule raises only beach items for the tagged store, another store and a colleague cannot read the draft, and nothing is written to `order_lines`.
- **Limits.** The real stores, categories and tags are yours to enter. How well a rule percentage fits is untested against real sales; start small and watch the lines it produces. Operations people can write rules in the database but the screen is on the admin Analytics page only.
