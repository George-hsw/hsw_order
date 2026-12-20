# V10 capability registry and business data catalogue

Three layers, each held to the others by tests, none holding a rule about a particular question:

| Layer | File | What it states | Held to |
|---|---|---|---|
| Use cases | `catalogue.ts` `USE_CASES` | what each tool answers, what it needs, which periods it supports, example questions | `catalogue.test.ts`: every tool has an entry; examples route to it |
| Typed capabilities | `capabilities.ts` `CAPABILITIES`, `RPCS` | for the tools whose answer depends on item restrictions: domain, grain, the restrictions the database applies, read vs draft, whether it carries costs, and the database functions it calls | `capabilities.test.ts` (drift test: signatures read from the migrations) |
| Data catalogue (new) | `datacatalogue.ts` `DATASETS` | datasets, grain, freshness class, store scope, role-restricted fields, **limits** (what it cannot answer), the tools that read it | `datacatalogue.test.ts`: names a real use case, one dataset per tool, finite freshness, every typed tool covered |

## Dynamic discovery
* **Capability matcher** (`matcher.ts`): when no rule and no model chose a lookup, the question's words are matched to the catalogue's own words (what each tool *answers*, its examples, its name) with an inverse-frequency weight within the agent's tools. Only a clear winner (score >= 2.2 and 1.6x the runner-up) that needs nothing but the question is used; otherwise nothing is chosen and the person is asked. Adding a use case to the catalogue makes it discoverable; no question is written into the matcher.
* **Mode C** receives the list of lookups the person's assistants really have (`<capabilities>`), and `compileRequest` can only resolve to those.

## Typed analytical operations
Operations are parameterised, read-only, governed database functions behind typed tools. The model never sees SQL and no per-question function exists:

| Operation | Tool | Database function |
|---|---|---|
| search / filter / aggregate by item range, description, supplier | `sales_by_items`, `stock_by_items` | `ai_item_sales_filtered`, `ai_item_assortment` |
| time series | `sales_series` | `ai_sales_series` |
| compare periods, rank movers | `sales_compare`, `item_movers`, `compare_weeks` | existing governed functions |
| cover, replenishment, per-supplier draft | `reorder_for_items` | `ai_item_assortment`, `ai_item_weekly` |
| **one budget across several suppliers (new)** | `reorder_for_items` with `multi` | allocation in code (`purchasing.ts`), one draft and proposal per supplier |
| promo purchasing | `promo_buys`, `promo_risk` | `ai_order_inputs` |
| stocktake, transfers | `stocktake_gaps`, `transfer_options` | existing |
| **entity resolution (new)** | (before planning) | `ai_resolve_term` (migration 131): counts and at most five sample codes, over the person's own stores |

## Not done
* Per-store, per-category and per-division aggregate operations beyond the existing tools (the contract carries `category` and `division`; no typed operation consumes them yet, so such a request is told it is not available).
* The catalogue's `limits` are shown in the registry and doc, but the "why I cannot" answers still come from `limits.ts` / `CANNOT_ANSWER`; wiring `limitsFor()` into those sentences is open.
