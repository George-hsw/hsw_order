# AI_DATABASE_SCHEMA.md

Part of [AI_CURRENT_ARCHITECTURE_AUDIT.md](AI_CURRENT_ARCHITECTURE_AUDIT.md) (section 7). Derived from `supabase/migrations/*.sql` (121 files, 001 to 124 with gaps) and from the SQL the AI tools actually call. **The live database was not inspected** (the connected Supabase MCP project is a test project that stops at migration 090, per project memory); every statement here is "what the migrations define". Column lists are abridged to what the AI or its sync touches. No production rows were read.

## 1. Data sources and how data gets in

| Source | Mechanism | Frequency | Target tables | Evidence |
|---|---|---|---|---|
| **LS / Dynamics NAV (Business Central)** item list ("Retail Items") | GitHub Action runs `scripts/sync-dynamics.mjs` (read-only OData GET), per-store protection (empty or much smaller feed keeps yesterday's data, run fails) | `cron '0 23,3,7,11 * * *'` plus `'30 14 * * *'` UTC (about 4 times a day, 9am/1pm/5pm/9pm in winter per the workflow comment) | `items`, `store_stock` (inventory, on PO, MOQ, store cost, vendor, PO-blocked, promo cost dates), `sync_runs` | `.github/workflows/sync-dynamics.yml:12-15`, `scripts/sync-dynamics.mjs:1-30` |
| LS discount offers | same script `--offers-only` | hourly (`15 * * * *`) | `offers`, `offer_lines` | `.github/workflows/sync-offers.yml` |
| NAV purchase prices (cost per vendor, promo start/end) | same script, only the store's own vendor's cost written | with the stock sync; `publish-prices.yml` weekly | `store_stock.store_cost / normal_cost / cost_promo_from / cost_promo_until` | migrations 106, 108; `docs` memory `purchase-price-cost` |
| **Power BI reports** (weekly store results, daily, detailed item sales) | Admin uploads in the web app (xlsx/csv parsed in the browser), writes through admin-only RLS | Weekly, manual | `store_week`, `store_day`, `sales_item_week`, `sales_weeks`, `report_uploads` | `012_sales.sql:1-100` |
| App-native data | The app itself | live | `orders`, `order_lines`, `documents` (quotes, invoices, customer orders), `payments`, `stock_counts`, `transfer_requests`, `store_holds`, `label_queue`, etc. | various migrations |
| Supabase | Postgres + RLS + RPC + pgvector | live | all of the above, plus `ai_*` tables | |
| **BigCommerce** | **MISSING.** No integration code. Only hits for the word are in `docs/staff-logins.md` and `100_staff_logins.sql` (unrelated text). | | | `grep -ril bigcommerce` |
| Vector store | pgvector in Supabase: `ai_chunks.embedding vector(768)`, hybrid RPC `ai_match_chunks_hybrid` (migrations 047, 051, 066, 088). Used only for manuals (ops agent) | on ingest (`ai-ingest`) | `ai_docs`, `ai_chunks` | |

**Data freshness:** the AI refuses data older than `MAX_AGE_MS` (`policy.ts:22`): stock 14 h, sales 10 days, orders 8 h, everything else 24 h. Sales "as_of" is the `week_end` of the newest loaded week (`tools.ts:113-117`), so item and store sales are at best **one week behind** and are only as fresh as the admin's last upload; stock "as_of" is the last OK `sync_runs` row (`tools.ts:97-98`).

**Historical coverage:** item-level sales rows are pruned to the last **26 weeks** (`sales_prune(p_keep_weeks default 26)`, `012_sales.sql`; tools read `weekRows(…, 26)` at `tools.ts:121`). `store_week` is not pruned by that function (store-level history can be longer, UNVERIFIED), and carries `ly_sales`/`ly_trans`/`gp_ly` (last year, store level only).

## 2. Tables and functions the AI reads

### 2.1 Catalogue and stock (NAV/LS)
**`items`** (PK `code`; `002_catalogue.sql`, later 113-116): `code`, `description`, `vendor_no`, `vendor_item_no`, `barcode`, `division`, `category`, `status` (ACTIVE/NEW/…), `price` (RRP inc GST), `sales_uom`, `base_uom`, `blocked`, `exclude_from_replen`, `fingerprint`, `synced_at`, `removed`. Index: `items_barcode_idx`, `items_vendor_idx`. **No index on `description` or a trigram index**, so the `find_items` `ilike '%word%'` scans. RLS: `in_any_store() and not removed`.
**`store_stock`** (PK `store_id,item_code`): `inventory` (NAV inventory; since migration 112 "Qty. Sold not Posted" is no longer subtracted), `qty_on_po`, `moq`, `store_cost`, `normal_cost`, `cost_promo_from`, `cost_promo_until`, `sales_qty` (last week's units, "for information"), `vendor_no`, `po_blocked`, `transfer_in` (used by `ai_order_inputs`; defined in a later migration, UNVERIFIED column home), `synced_at`. Index `(store_id, vendor_no)`. RLS: admin or `my_store_ids()`.
**`sync_runs`**: `store_id, started_at, finished_at, ok, rows, message`.
**`offers` / `offer_lines`** (`105_offers.sql`): offer header (status, priority, start/end) and `(offer_no, line_no, item_code, price inc GST)`.
**`vendor_cover`** (`065`): `vendor_no`, `cover_weeks` 1-26 (a vendor's lead time as weeks of cover). **`store_prefs`**: `cover_weeks` 1-26 default 4. **`store_holds`**, **`store_blocked_items`**: per-store minimums and blocks.

### 2.2 Sales (Power BI uploads)
**`sales_weeks`** (PK `fy,week`): `week_start`, `week_end` (Mon to Sun).
**`store_week`** (PK `fy,week,store_name,co_fran`; index `(store_id,fy,week)`): `store_id` (null for eShop/closed), `ty_sales`, `ly_sales`, `ty_trans`, `ly_trans`, `member_sales`, `member_trans`, `stock` (value), `sys_sales`, `gp_ty`, `gp_ly`, `qty_sold`, `basket`, `l4l_adjust`, plus region/state/centre type/sqm. Granularity: **store x week**. Gross profit exists **only here, only as a store-week dollar figure**.
**`store_day`**: `fy, week, store_id, weekday 1-7, ty, ly`. Granularity: store x weekday. **Not read by any AI tool** (grep of `_shared/ai` finds no reference).
**`sales_item_week`** (PK `fy,week,store_id,item_code`; `wk` generated `fy*100+week`; index `(store_id,wk)`): `description`, `vendor_no`, `division`, `qty`, `net_sales`, `store_rank`, `group_qty`, `group_net`, `stores_stocking`, `business_rank`, `potential_sales`, `potential_loss`, `moq`. Granularity: **store x item x week**, only items that sold, ranked or lost sales ("Detailed Sales report"). **No cost, no GP, no discount/promotion flag, no transaction count at item level.** `potential_sales/loss` are in the table but unused by any AI tool.
RPCs (all `security invoker`, so RLS applies):
- `store_item_sales(p_store, p_fy, p_week)` → item rows for one store-week joined to current stock (`012_sales.sql:162`, redefined `030_area_manager.sql:60`).
- `ai_business_item_sales(p_fy, p_week)` → whole-business item totals for one week (`083`).
- `ai_sales_report(p_by, p_weeks[], p_prev[], p_store, p_vendor, p_category, p_division, p_status)` → groups by `store|vendor|category|division|status|item`; filters are **vendor, category, division, status only** (`084:3-39`). **No item-code prefix, description, brand or promotion filter, and no exclusion filter.**
- `ai_sales_dimensions()` → distinct category/division/status values (used to match names in a question).
- `ai_order_inputs(p_store, p_vendor)` → per item for one vendor: 13-week `series[]`, store total series, inventory, on order, transfer in, already in this vendor's open order, customer-waiting units, MOQ, store cost, cover weeks (`057`, redefined later for migration 112).
- `order_needs(p_stores[])` → the Order screen's "what needs ordering" rule per store/vendor (`020`, `022`, `103`, `104`, `098`).

### 2.3 Quotes, invoices, customers
**`documents`** (`014_quote_documents.sql`): `id, store_id, doc_type (Quote|Tax Invoice|Customer Order), doc_number, status (open|part_paid|paid|void), total_cents, due_date, created_at, fulfilment (to_order|ordered|arrived|collected), archived_at (123), customer_name, payload jsonb` (`validUntil`, `customerRef`, `lines[]` of `{code, qty,…}`). **`payments`** (`document_id, amount_cents, kind, paid_on`). The tool layer never returns customer names to the model (`modelFields` omit them; `find_quotes` accepts a `customer` substring filter that is applied in SQL only).
**`orders` / `order_lines` / `order_summaries` (view, security invoker)**: stock orders to vendors, statuses open/copied/ordered/received.
**Planner/labels:** `ai_reminders`, `label_queue`.

### 2.4 AI control and audit tables (`045` onward)
| Table | Purpose | Key columns |
|---|---|---|
| `ai_models` | model registry | `alias, fallback_rank, provider, model_id, region, data_class (synthetic|real), supports_tools, cost_in_per_m, cost_out_per_m, status, approved` (a `:free` model cannot be `real`) |
| `ai_agents` | agent registry, one active version per agent (unique partial index) | `agent, version, status, allowed_roles[], allowed_tools[], model_alias, prompt_version, limits jsonb {max_tool_calls 6, deadline_s 30, tool_timeout_s 10, min_confidence}` |
| `ai_sessions` | stored chats | `id, user_id, store_id, turns jsonb (<=20,000 bytes), summary text (<=4,000, unused by code)` |
| `ai_audit` | append-only audit | `trace_id, agent, tool, outcome (ok|denied|blocked|error), row_count, tokens_in/out, cost_usd, detail jsonb (<=8,000 bytes)` |
| `ai_traces`, `ai_spans` | one trace per request and its timed steps (route, plan, tool, model, guard, rewrite, understand) | `trace_id, route_by, plan_by, path, outcome, latency_ms, tokens, cost_usd, model, fell_back, degraded, cached, confidence, level, guard_layer, question(<=500)` |
| `ai_usage_log`, `ai_usage_secret`, `ai_rate_hits` | token caps (written through a token derived from `AI_WORKER_SECRET`) and per-minute rate | |
| `ai_eval_runs` | recorded evaluation runs, `ai_record_eval` recomputes pass/fail from metrics; `ai_publish_agent` refuses a version with no passing run | `subject, kind, git_sha, metrics jsonb, pass` |
| `ai_judgments`, `ai_feedback`, `ai_jobs` | judge results, thumbs, background job queue (judge jobs, 3 tries) | |
| `ai_docs`, `ai_chunks` | manuals for RAG, `vector(768)`, roles per chunk | |
| `ai_drafts` | order drafts written by `draft_order`/`promo_buys` (insert policy requires `ai_ok()`, `created_by = auth.uid()` and `store_id in my_store_ids()`) | `kind='order', payload jsonb(<=100 KB), status draft|applied|discarded` |
| `ai_store_context`, `ai_item_themes`, `ai_order_rules` | local ordering knowledge written by admin/operations | rule bounds -50%..+100% |
| `ai_item_sizes` | admin-loaded item dimensions for `check_space` | |
| `ai_settings` | key/value: `tone` (<=300 chars), `understand` (on/off) | |
| `ai_memory`, `ai_notes` | per-user preferences (`report_by`, `period`) and notes (<=20 read) | |

## 3. Row Level Security and store isolation
- Every AI tool runs with the **caller's JWT** (`asCaller(token)`, `ai-chat/index.ts:20`); the service-role key is not used in the AI path (`index.ts` header comment; confirmed by reading the file). RLS therefore applies on every read.
- `store_id` in tool args is overwritten from the session (`guards.ts:144`); `sessionFor` (`tools.ts:990-1012`) builds roles and the store list from `app_users`, `store_members`, `is_owner()`; a requested store is honoured only if it is in the person's list (or they are admin).
- Cross-store aggregation (admin, area manager) goes through RPCs marked `security invoker` with `public.ai_ok()` guards (`083`, `084`).
- Tests: `ai/tests/rls.sql` (744 lines, run by `ai/tests/run-local.sh` against a throwaway Postgres 16 + pgvector, **not run in this audit**), `supabase/functions/_shared/ai/e2e.test.ts` (756 lines, run by `run-e2e.sh`, **not run**; the hermetic copy under vitest is skipped without a database).

## 4. Where each requested business fact lives

| Fact | Where | AI can read it? |
|---|---|---|
| Item number | `items.code`, `sales_item_week.item_code`, `store_stock.item_code` | yes (`get_stock`, `get_item_sales`, `find_items`) |
| Item description | `items.description`, `sales_item_week.description` | `find_items` (substring on words/code/barcode), item rows; **no description filter in sales** |
| Barcode | `items.barcode` | `find_items` only (`barcode.eq.<word>`) |
| Category / division / vendor | `items.category/division/vendor_no` (also on `sales_item_week` for division/vendor) | `ai_sales_report` filters |
| Brand | **no column** (brand may be inside description) | no |
| Supplier | `items.vendor_no`, `store_stock.vendor_no` (the vendor this store orders it from), vendor names: **no vendor-name table found** (only numbers) | by number only |
| Sales quantity / amount (net) | `sales_item_week.qty/net_sales` (item), `store_week.ty_sales/qty_sold` (store) | yes |
| Gross profit | `store_week.gp_ty/gp_ly` (store x week) | **stripped from the model view** (`get_sales_report.modelFields` has no `gp_ty`; `costFields:['gp_ty']`), never in a template; **not answerable** |
| Cost | `store_stock.store_cost/normal_cost` | cost columns excluded from `modelFields`; shown on screen to roles that may see cost |
| Discounts / promotions (selling) | `offers`, `offer_lines` | only inside `find_items` (shelf price); no promotional sales history |
| Promotional buying dates | `store_stock.cost_promo_from/until` | `promo_buys`, `get_stock` (`cost_promo_until`) |
| Stock on hand | `store_stock.inventory` | yes |
| Reserved stock | "customers waiting" = Customer Order documents with `fulfilment='to_order'` (`ai_order_inputs.waiting`) | inside draft order maths only, not exposed as a question |
| Incoming stock / purchase orders | `store_stock.qty_on_po` (a quantity only), `transfer_in`; **no PO line, PO date or ETA** | quantity only (`get_stock.qty_on_po`) |
| Transfer orders | `transfer_requests`, `transfer_request_lines` (closures) | **not read by any AI tool** (only the `transfer_in` quantity) |
| Lead times | `vendor_cover.cover_weeks` (weeks of cover, a proxy), `store_prefs.cover_weeks` | used inside `item_outlook` and ordering only |
| Replenishment quantities | computed by `order_needs`, `suggest.ts` | yes (`get_orders` "needs ordering", `draft_order`) |
| Historical sales | 26 weeks item-level; store-level longer | yes within limits |
| Stocktake records | `stock_counts`, `stock_count_lines` (`024_stock_counts.sql`) | **not read by any AI tool** (`grep stock_counts` in `_shared/ai` returns nothing) |
| Transactions / basket | `store_week.ty_trans/basket` | yes (`get_sales_report` template) |
| Last year | `store_week.ly_sales/ly_trans/gp_ly` | store level only; **no item-level last year** |

## 5. Known limitations
1. No trigram/FTS index on `items.description`; no description or prefix search in sales.
2. Item sales exist only for items that sold, ranked or lost sales that week, so "zero sales" cannot be derived from `sales_item_week` alone (it needs `store_stock` left-joined to sales; no tool does that).
3. Sales are weekly only; daily (`store_day`) is loaded but unused.
4. `allRows()` pages at 1,000 rows with a hard ceiling of 50,000 (`tools.ts:46-56`), enough for a store; the whole-business sales path reads every store's rows week by week.
5. The `ai_sessions.turns` cap of 20,000 bytes and the conversation window (6 turns, 3,500 chars) bound chat memory.
