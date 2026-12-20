# AI_TOOL_SCHEMAS.md

Part of [AI_CURRENT_ARCHITECTURE_AUDIT.md](AI_CURRENT_ARCHITECTURE_AUDIT.md) (section 6). Extracted by loading the real registry (`buildTools`, `ragTools`, `spaceTools`) with a stub database client and serialising each tool's `def` (what code enforces), `spec` (what the model is shown) and metadata. 29 tools. Generated 2026-12-16.

## How to read this

- **def.params** is what `checkToolArgs` (`guards.ts:130`) enforces: unknown keys are **rejected** (blocked, "unknown parameter"), type mismatch rejected, `number` params must be finite, ≥0 and ≤ `max` (except `limit`). `store_id` is always overwritten from the session; `limit` is forced to `rowCap`.
- **spec** is the JSON schema sent to a model **only** in the open tool-loop (no plan) and, rewritten by `offer()` (`understand.ts:96`), in the understand step. In the planner path the small model sees only `name(param, …): USE_CASES.answers`, not these schemas.
- **modelFields / modelRows**: allowlist of columns and max rows the model may see (`minimise.ts`); the screen gets all rows up to `rowCap`.
- **freshness**: key into `MAX_AGE_MS` (stock 14 h, sales 10 d, orders 8 h, default 24 h).
- **Output schema** is not declared anywhere in code: every tool returns the `ToolResult` shape (`types.ts`): `{ rows, as_of, row_count, summary?, report?, draft?, reminder?, exact?, note? }`. Row columns are listed in each tool's `modelFields` (model view) and in the source file (screen view).
- No tool has pagination, sorting parameters (except `order` on `get_item_sales`), filters by prefix/description/category/brand, or date-range parameters (periods are `week|previous|month|last_month|named|weeks`, computed by `weeksFor`, `tools.ts:120`).

## Summary table

| Tool | Agent(s) | whole-business | freshness | template (no LLM) | rowCap | modelRows | params (def) | file:line |
|---|---|---|---|---|---|---|---|---|
| `list_label_types` | labels | none | default | always | 4 | 4 | — | tools.ts:932 |
| `labels_waiting` | labels | one store | default | always | 6 | 6 | — | tools.ts:944 |
| `label_help` | labels | none | default | always | 1 | 1 | about:string | tools.ts (helpTool 970) |
| `quote_help` | quotes | none | default | always | 1 | 1 | about:string | tools.ts (helpTool 970) |
| `get_sales_report` | sales | sales | sales | sometimes | 200 | 20 | week:string, period:string, weeks:number≤13, month:number≤12, words:string | tools.ts:215 |
| `avg_sales` | sales | sales | sales | sometimes | 52 | 13 | weeks:number≤52 | tools.ts:246 |
| `get_item_sales` | sales | sales | sales | always | 200 | 20 | item_code:string, order:string, measure:string, period:string, weeks:number≤13, month:number≤12, words:string | tools.ts:260 |
| `compare_weeks` | sales | sales | sales | no | 1 | 20 | — | tools.ts:588 |
| `sales_trend` | sales | sales | sales | no | 26 | 26 | weeks:number≤26 | tools.ts:602 |
| `item_movers` | sales | sales | sales | no | 10 | 10 | — | tools.ts:617 |
| `item_outlook` | sales | one store | sales | sometimes | 1 | 1 | item_code:string | tools.ts:635 |
| `sales_outlook` | sales | sales | sales | sometimes | 1 | 1 | — | tools.ts:678 |
| `get_orders` | orders | all | orders | sometimes | 20 | 20 | status:string, words:string | tools.ts:341 |
| `get_stock` | orders | all | stock | sometimes | 20 | 20 | item_code:string | tools.ts:357 |
| `find_items` | orders, space | none | default | no | 10 | 10 | query:string* | tools.ts:435 |
| `draft_order` | orders | one store | stock | always | 40 | 40 | vendor_no:string, item_code:string, qty:number≤9999 | tools.ts:480 |
| `promo_buys` | orders | one store | stock | always | 40 | 40 | vendor_no:string | tools.ts:528 |
| `find_quotes` | quotes | all | orders | sometimes | 20 | 20 | status:string, doc_type:string, only:string, customer:string, supplier:string | tools.ts:736 |
| `get_quote` | quotes | one store | orders | sometimes | 1 | 20 | doc_number:string* | tools.ts:771 |
| `quote_summary` | quotes | all | orders | sometimes | 12 | 12 | — | tools.ts:796 |
| `check_quote_stock` | quotes | one store | stock | sometimes | 20 | 20 | doc_number:string* | tools.ts:816 |
| `daily_brief` | planner | one store | orders | always | 10 | 10 | — | tools.ts:844 |
| `my_reminders` | planner | none | orders | always | 20 | 20 | — | tools.ts:893 |
| `draft_reminder` | planner | none | default | always | 1 | 1 | text:string* | tools.ts:909 |
| `flagged_logins` | analytics | none | orders | always | 50 | 20 | hours:number≤168 | tools.ts:395 |
| `analytics_by_store` | analytics | none | orders | no | 50 | 20 | days:number≤90 | tools.ts:420 |
| `latest_manual` | ops | none | default | no | 5 | 5 | query:string* | rag.ts:71 |
| `latest_update` | ops | none | default | no | 5 | 5 | query:string* | rag.ts:71 |
| `check_space` | space | none | default | always | 8 | 20 | width_mm:number≤20000*, depth_mm:number≤20000*, height_mm:number≤6000*, items:string*, levels:number≤20, uncertainty_pct:number≤50 | space.ts:67 |

(* = required.) Costs: `costFields` are removed for a Store-role-only user by `stripCosts` (`guards.ts:150`).

## Per-tool detail

### `list_label_types` — agent: labels — tools.ts:932

- **Description shown to a model (spec.description):** The four label types a store can print, with their size and how many fit on an A4 sheet.
- **USE_CASES.answers (shown to the planner/understand model):** the label types the store can print
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "list_label_types",
  "params": {},
  "rowCap": 4,
  "modelFields": [
   "name",
   "size",
   "per_sheet"
  ],
  "modelRows": 4
 },
 "spec": {
  "name": "list_label_types",
  "description": "The four label types a store can print, with their size and how many fit on an A4 sheet.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `labels_waiting` — agent: labels — tools.ts:944

- **Description shown to a model (spec.description):** The labels waiting to print at the store: for each list (Price updates sent by operations, the Labels list, and each label type) how many items and labels, how many are the store's own items, and when the latest was added.
- **USE_CASES.answers (shown to the planner/understand model):** the labels waiting to print at the store: the price updates operations sent, the labels list and each label type, and how many are the store's own items
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** No labels are waiting to print in your store.; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "labels_waiting",
  "params": {},
  "rowCap": 6,
  "modelFields": [
   "list",
   "items",
   "labels",
   "own_items",
   "latest"
  ],
  "modelRows": 6
 },
 "spec": {
  "name": "labels_waiting",
  "description": "The labels waiting to print at the store: for each list (Price updates sent by operations, the Labels list, and each label type) how many items and labels, how many are the store's own items, and when the latest was added.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `label_help` — agent: labels — tools.ts (helpTool 970)

- **Description shown to a model (spec.description):** How the Labels screen works: adding your own item for something not on the system, price update labels sent by operations, and printing. about is the question as asked.
- **USE_CASES.answers (shown to the planner/understand model):** how the Labels screen works, not figures: adding your own item for something not on the system, and price update labels sent by operations
- **Required:** none; **optional:** about
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "label_help",
  "params": {
   "about": {
    "type": "string"
   }
  },
  "rowCap": 1,
  "modelFields": [
   "topic",
   "text"
  ],
  "modelRows": 1
 },
 "spec": {
  "name": "label_help",
  "description": "How the Labels screen works: adding your own item for something not on the system, price update labels sent by operations, and printing. about is the question as asked.",
  "parameters": {
   "type": "object",
   "properties": {
    "about": {
     "type": "string"
    }
   }
  }
 }
}
```

### `quote_help` — agent: quotes — tools.ts (helpTool 970)

- **Description shown to a model (spec.description):** How quotes and invoices work on screen: the customer reference on an invoice, the remittance line, and finding customer orders by supplier. about is the question as asked.
- **USE_CASES.answers (shown to the planner/understand model):** how the screens work, not figures: adding a customer reference to an invoice, where the invoice says to send the remittance, and finding customer orders by supplier
- **Required:** none; **optional:** about
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "quote_help",
  "params": {
   "about": {
    "type": "string"
   }
  },
  "rowCap": 1,
  "modelFields": [
   "topic",
   "text"
  ],
  "modelRows": 1
 },
 "spec": {
  "name": "quote_help",
  "description": "How quotes and invoices work on screen: the customer reference on an invoice, the remittance line, and finding customer orders by supplier. about is the question as asked.",
  "parameters": {
   "type": "object",
   "properties": {
    "about": {
     "type": "string"
    }
   }
  }
 }
}
```

### `get_sales_report` — agent: sales — tools.ts:215

- **Description shown to a model (spec.description):** Weekly sales for the store: this year and last year sales, transactions, basket, units. week is "latest" (default) or "previous".
- **USE_CASES.answers (shown to the planner/understand model):** store sales for a week, a month or the last few weeks, with transactions or units; and sales reports broken down by vendor, category, division, status or item, filtered by any of them; and stores compared or ranked Periods allowed: week, previous, month, last_month, named, weeks.
- **Required:** none; **optional:** week, period, weeks, month, words
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "get_sales_report",
  "params": {
   "week": {
    "type": "string"
   },
   "period": {
    "type": "string"
   },
   "weeks": {
    "type": "number",
    "max": 13
   },
   "month": {
    "type": "number",
    "max": 12
   },
   "words": {
    "type": "string"
   }
  },
  "rowCap": 200,
  "costFields": [
   "gp_ty"
  ],
  "modelFields": [
   "fy",
   "week",
   "ty_sales",
   "ly_sales",
   "ty_trans",
   "basket",
   "qty_sold",
   "qty",
   "net_sales",
   "ask",
   "key",
   "label",
   "share_pct",
   "prev_sales",
   "change",
   "change_pct",
   "items"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "get_sales_report",
  "description": "Weekly sales for the store: this year and last year sales, transactions, basket, units. week is \"latest\" (default) or \"previous\".",
  "parameters": {
   "type": "object",
   "properties": {
    "week": {
     "type": "string",
     "enum": [
      "latest",
      "previous"
     ]
    },
    "period": {
     "type": "string",
     "enum": [
      "week",
      "previous",
      "month",
      "last_month",
      "named",
      "weeks"
     ]
    },
    "weeks": {
     "type": "number"
    },
    "month": {
     "type": "number"
    },
    "words": {
     "type": "string"
    }
   }
  }
 }
}
```

### `avg_sales` — agent: sales — tools.ts:246

- **Description shown to a model (spec.description):** Average weekly sales for the store over the last N loaded weeks (default 13).
- **USE_CASES.answers (shown to the planner/understand model):** average weekly store sales
- **Required:** none; **optional:** weeks
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "avg_sales",
  "params": {
   "weeks": {
    "type": "number",
    "max": 52
   }
  },
  "rowCap": 52,
  "modelFields": [
   "fy",
   "week",
   "ty_sales"
  ],
  "modelRows": 13
 },
 "spec": {
  "name": "avg_sales",
  "description": "Average weekly sales for the store over the last N loaded weeks (default 13).",
  "parameters": {
   "type": "object",
   "properties": {
    "weeks": {
     "type": "number"
    }
   }
  }
 }
}
```

### `get_item_sales` — agent: sales — tools.ts:260

- **Description shown to a model (spec.description):** Item sales for the store over a period: the top 10 items by units or sales value (order "lowest" for the 10 lowest among the items that sold), or one item by item_code.
- **USE_CASES.answers (shown to the planner/understand model):** the best or lowest selling items for a week, a month or the last few weeks (order "lowest" for least sold), or one item by code. Only items that sold Periods allowed: week, previous, month, last_month, named, weeks.
- **Required:** none; **optional:** item_code, order, measure, period, weeks, month, words
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "get_item_sales",
  "params": {
   "item_code": {
    "type": "string"
   },
   "order": {
    "type": "string"
   },
   "measure": {
    "type": "string"
   },
   "period": {
    "type": "string"
   },
   "weeks": {
    "type": "number",
    "max": 13
   },
   "month": {
    "type": "number",
    "max": 12
   },
   "words": {
    "type": "string"
   }
  },
  "rowCap": 200,
  "modelFields": [
   "item_code",
   "description",
   "qty",
   "net_sales",
   "store_rank",
   "inventory",
   "ask",
   "key",
   "label",
   "share_pct",
   "prev_sales",
   "change",
   "change_pct",
   "items"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "get_item_sales",
  "description": "Item sales for the store over a period: the top 10 items by units or sales value (order \"lowest\" for the 10 lowest among the items that sold), or one item by item_code.",
  "parameters": {
   "type": "object",
   "properties": {
    "item_code": {
     "type": "string"
    },
    "order": {
     "type": "string",
     "enum": [
      "highest",
      "lowest"
     ]
    },
    "measure": {
     "type": "string",
     "enum": [
      "units",
      "value"
     ]
    },
    "period": {
     "type": "string",
     "enum": [
      "week",
      "previous",
      "month",
      "last_month",
      "named",
      "weeks"
     ]
    },
    "weeks": {
     "type": "number"
    },
    "month": {
     "type": "number"
    },
    "words": {
     "type": "string"
    }
   }
  }
 }
}
```

### `compare_weeks` — agent: sales — tools.ts:588

- **Description shown to a model (spec.description):** The latest loaded week against the week before and the same week last year, with the change in dollars and percent, the change in transactions and basket, and how much of the dollar change came from more or fewer transactions (volume_effect) and from a bigger or smaller basket (basket_effect). Use for compare and why questions about sales.
- **USE_CASES.answers (shown to the planner/understand model):** the latest week against the week before and last year Periods allowed: week, previous.
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** There are no sales figures loaded for your store yet.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "compare_weeks",
  "params": {},
  "rowCap": 1,
  "modelFields": [
   "fy",
   "week",
   "ty_sales",
   "ly_sales",
   "ty_trans",
   "units",
   "basket",
   "vs_ly",
   "vs_ly_pct",
   "vs_ly_direction",
   "prev_fy",
   "prev_week",
   "prev_sales",
   "prev_trans",
   "prev_units",
   "prev_basket",
   "vs_prev",
   "vs_prev_pct",
   "vs_prev_direction",
   "trans_change",
   "units_change",
   "volume_effect",
   "basket_effect"
  ]
 },
 "spec": {
  "name": "compare_weeks",
  "description": "The latest loaded week against the week before and the same week last year, with the change in dollars and percent, the change in transactions and basket, and how much of the dollar change came from more or fewer transactions (volume_effect) and from a bigger or smaller basket (basket_effect). Use for compare and why questions about sales.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `sales_trend` — agent: sales — tools.ts:602

- **Description shown to a model (spec.description):** Weekly sales for the last N loaded weeks (default 8, at most 26) with the total, average, best and worst week, how many weeks rose and fell, and the change over the period. Use for trend questions.
- **USE_CASES.answers (shown to the planner/understand model):** store sales week by week over several weeks, and graphs of them. Nothing about single items
- **Required:** none; **optional:** weeks
- **whenEmpty (fixed no-model reply):** There are no sales figures loaded for your store yet.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "sales_trend",
  "params": {
   "weeks": {
    "type": "number",
    "max": 26
   }
  },
  "rowCap": 26,
  "modelFields": [
   "fy",
   "week",
   "ty_sales",
   "ly_sales",
   "vs_ly_pct",
   "vs_ly_direction"
  ],
  "modelRows": 26
 },
 "spec": {
  "name": "sales_trend",
  "description": "Weekly sales for the last N loaded weeks (default 8, at most 26) with the total, average, best and worst week, how many weeks rose and fell, and the change over the period. Use for trend questions.",
  "parameters": {
   "type": "object",
   "properties": {
    "weeks": {
     "type": "number"
    }
   }
  }
 }
}
```

### `item_movers` — agent: sales — tools.ts:617

- **Description shown to a model (spec.description):** The items whose sales rose or fell the most between the latest loaded week and the week before: units, sales and the change. Use to explain what drove a change in sales.
- **USE_CASES.answers (shown to the planner/understand model):** items whose sales rose or fell most against the week before. Not which items sell least Periods allowed: week, previous.
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** I do not have item sales for two weeks to compare yet.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "item_movers",
  "params": {},
  "rowCap": 10,
  "modelFields": [
   "item_code",
   "description",
   "direction",
   "qty",
   "prev_qty",
   "qty_change",
   "sales",
   "prev_sales",
   "sales_change"
  ],
  "modelRows": 10
 },
 "spec": {
  "name": "item_movers",
  "description": "The items whose sales rose or fell the most between the latest loaded week and the week before: units, sales and the change. Use to explain what drove a change in sales.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `item_outlook` — agent: sales — tools.ts:635

- **Description shown to a model (spec.description):** The outlook for ONE item at the store (needs item_code): units a week, units expected over the next 13 weeks, how many weeks the stock lasts, and what to order to reach the store's cover target. A flat outlook from recent weeks, no seasonal lift.
- **USE_CASES.answers (shown to the planner/understand model):** what to expect from ONE item over 13 weeks and how long its stock lasts. Needs an item code Needs: item_code (asks: "Which item? Give me its item code.").
- **Required:** none; **optional:** item_code
- **whenEmpty (fixed no-model reply):** I do not have enough weeks of sales for that item to give an outlook yet (it needs at least 4).; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "item_outlook",
  "params": {
   "item_code": {
    "type": "string"
   }
  },
  "rowCap": 1,
  "modelFields": [
   "item_code",
   "description",
   "weeks_of_history",
   "recent_weeks",
   "horizon_weeks",
   "rate_per_week",
   "recent_rate_per_week",
   "trend",
   "next_13_weeks",
   "in_stock",
   "on_order",
   "stock_lasts_weeks",
   "cover_target_weeks",
   "suggested_order",
   "moq"
  ],
  "modelRows": 1
 },
 "spec": {
  "name": "item_outlook",
  "description": "The outlook for ONE item at the store (needs item_code): units a week, units expected over the next 13 weeks, how many weeks the stock lasts, and what to order to reach the store's cover target. A flat outlook from recent weeks, no seasonal lift.",
  "parameters": {
   "type": "object",
   "properties": {
    "item_code": {
     "type": "string"
    }
   },
   "required": [
    "item_code"
   ]
  }
 }
}
```

### `sales_outlook` — agent: sales — tools.ts:678

- **Description shown to a model (spec.description):** The store's sales outlook for the next 13 weeks: the recent weekly average carried forward, and whether the last 4 weeks run above or below it. Flat, no seasonal lift.
- **USE_CASES.answers (shown to the planner/understand model):** expected store sales over the next 13 weeks
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** I do not have enough weeks of sales loaded to give an outlook yet (it needs at least 4).; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "sales_outlook",
  "params": {},
  "rowCap": 1,
  "modelFields": [
   "weeks_of_history",
   "recent_weeks",
   "horizon_weeks",
   "average_weekly_sales",
   "recent_average_weekly_sales",
   "trend",
   "next_13_weeks_sales"
  ],
  "modelRows": 1
 },
 "spec": {
  "name": "sales_outlook",
  "description": "The store's sales outlook for the next 13 weeks: the recent weekly average carried forward, and whether the last 4 weeks run above or below it. Flat, no seasonal lift.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `get_orders` — agent: orders — tools.ts:341

- **Description shown to a model (spec.description):** Stock orders for the store, newest first. status is open, copied, ordered or received (optional).
- **USE_CASES.answers (shown to the planner/understand model):** what needs ordering now, by vendor; and stock orders to suppliers with their status. Nothing about sales
- **Required:** none; **optional:** status, words
- **whenEmpty (fixed no-model reply):** You have no stock orders like that right now.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "get_orders",
  "params": {
   "status": {
    "type": "string"
   },
   "words": {
    "type": "string"
   }
  },
  "rowCap": 20,
  "costFields": [
   "cost"
  ],
  "modelFields": [
   "status",
   "nav_ref",
   "created_at",
   "ordered_at",
   "lines",
   "units",
   "vendor_no",
   "items",
   "cost",
   "held",
   "customers"
  ],
  "sumFields": [
   "units"
  ]
 },
 "spec": {
  "name": "get_orders",
  "description": "Stock orders for the store, newest first. status is open, copied, ordered or received (optional).",
  "parameters": {
   "type": "object",
   "properties": {
    "status": {
     "type": "string",
     "enum": [
      "open",
      "copied",
      "ordered",
      "received"
     ]
    },
    "words": {
     "type": "string"
    }
   }
  }
 }
}
```

### `get_stock` — agent: orders — tools.ts:357

- **Description shown to a model (spec.description):** Current stock for the store: one item by item_code, or the 20 lowest-stock items. actual_stock is the inventory in LS. store_cost is what this store pays the vendor it orders from, ex GST (0 = no cost in LS for that vendor). cost_promo_until, when set, means that cost is a purchasing promotion ending that day, and normal_cost is the cost after it.
- **USE_CASES.answers (shown to the planner/understand model):** stock on hand and on order: one item by code, or the items with the least stock
- **Required:** none; **optional:** item_code
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** true
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "get_stock",
  "params": {
   "item_code": {
    "type": "string"
   }
  },
  "rowCap": 20,
  "costFields": [
   "store_cost",
   "normal_cost"
  ],
  "modelFields": [
   "item_code",
   "actual_stock",
   "qty_on_po",
   "moq",
   "cost_promo_until",
   "ask"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "get_stock",
  "description": "Current stock for the store: one item by item_code, or the 20 lowest-stock items. actual_stock is the inventory in LS. store_cost is what this store pays the vendor it orders from, ex GST (0 = no cost in LS for that vendor). cost_promo_until, when set, means that cost is a purchasing promotion ending that day, and normal_cost is the cost after it.",
  "parameters": {
   "type": "object",
   "properties": {
    "item_code": {
     "type": "string"
    }
   }
  }
 }
}
```

### `find_items` — agent: orders, space — tools.ts:435

- **Description shown to a model (spec.description):** Search the item catalogue by words from the name, an item code or a barcode. Returns up to 10 active items with code, description and price: today's shelf price including GST. When an LS offer is on, price is the offer price and rrp, offer and offer_until are given. member_price is for members only, never the shelf price: say the member must be added on the POS.
- **USE_CASES.answers (shown to the planner/understand model):** an item code from words, a code or a barcode Needs: query (asks: "What is the item called? A few words, its code or its barcode.").
- **Required:** query; **optional:** none
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "find_items",
  "params": {
   "query": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 10,
  "modelFields": [
   "code",
   "description",
   "price",
   "rrp",
   "offer",
   "offer_until",
   "member_price",
   "member_offer"
  ],
  "modelRows": 10
 },
 "spec": {
  "name": "find_items",
  "description": "Search the item catalogue by words from the name, an item code or a barcode. Returns up to 10 active items with code, description and price: today's shelf price including GST. When an LS offer is on, price is the offer price and rrp, offer and offer_until are given. member_price is for members only, never the shelf price: say the member must be added on the POS.",
  "parameters": {
   "type": "object",
   "properties": {
    "query": {
     "type": "string"
    }
   },
   "required": [
    "query"
   ]
  }
 }
}
```

### `draft_order` — agent: orders — tools.ts:480

- **Description shown to a model (spec.description):** Prepare a draft order for one vendor from sales, stock and this store's own ordering rules. It only prepares a draft that the person must confirm. Needs vendor_no, or item_code (and qty if the person gave one) to put one named item on an order.
- **USE_CASES.answers (shown to the planner/understand model):** a draft stock order for one vendor, or one named item to put on an order, for the person to check
- **Required:** none; **optional:** vendor_no, item_code, qty
- **whenEmpty (fixed no-model reply):** There is nothing to draft. Either that vendor needs nothing right now, or I need its number: say "draft an order for vendor" and then the number.; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "draft_order",
  "params": {
   "vendor_no": {
    "type": "string"
   },
   "item_code": {
    "type": "string"
   },
   "qty": {
    "type": "number",
    "max": 9999
   }
  },
  "rowCap": 40,
  "costFields": [
   "unit_cost"
  ],
  "modelFields": [
   "item_code",
   "qty",
   "ask"
  ],
  "modelRows": 40
 },
 "spec": {
  "name": "draft_order",
  "description": "Prepare a draft order for one vendor from sales, stock and this store's own ordering rules. It only prepares a draft that the person must confirm. Needs vendor_no, or item_code (and qty if the person gave one) to put one named item on an order.",
  "parameters": {
   "type": "object",
   "properties": {
    "vendor_no": {
     "type": "string"
    },
    "item_code": {
     "type": "string"
    },
    "qty": {
     "type": "number"
    }
   }
  }
 }
}
```

### `promo_buys` — agent: orders — tools.ts:528

- **Description shown to a model (spec.description):** The best items to buy while their purchase cost is on promotion: for each, the saving against the normal cost, units sold in the last 13 weeks, stock on hand and on order, and a forecast to the end of the promotion plus 8 weeks, with a suggested quantity rounded to the box. Ranked by total saving. Prepares a draft for one vendor (vendor_no, else the one that saves most) that the person must confirm.
- **USE_CASES.answers (shown to the planner/understand model):** which items to stock up on while their purchase cost is on promotion: the saving, sales, stock and forecast, as a draft for one vendor
- **Required:** none; **optional:** vendor_no
- **whenEmpty (fixed no-model reply):** Nothing on a purchasing promotion needs buying for your store right now: either none of your items are on a promotional cost, or your stock already covers them.; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "promo_buys",
  "params": {
   "vendor_no": {
    "type": "string"
   }
  },
  "rowCap": 40,
  "costFields": [
   "unit_cost",
   "normal_cost",
   "saving_each",
   "total_saving"
  ],
  "modelFields": [
   "item_code",
   "description",
   "qty",
   "sold_13",
   "in_stock",
   "on_order",
   "forecast",
   "until",
   "ask"
  ],
  "modelRows": 40
 },
 "spec": {
  "name": "promo_buys",
  "description": "The best items to buy while their purchase cost is on promotion: for each, the saving against the normal cost, units sold in the last 13 weeks, stock on hand and on order, and a forecast to the end of the promotion plus 8 weeks, with a suggested quantity rounded to the box. Ranked by total saving. Prepares a draft for one vendor (vendor_no, else the one that saves most) that the person must confirm.",
  "parameters": {
   "type": "object",
   "properties": {
    "vendor_no": {
     "type": "string"
    }
   }
  }
 }
}
```

### `find_quotes` — agent: quotes — tools.ts:736

- **Description shown to a model (spec.description):** Saved quotes, tax invoices and customer orders for the store, newest first. Optional: status (open, part_paid, paid, void), doc_type (Quote, Tax Invoice, Customer Order), only (overdue, expired or unpaid), customer (part of a name), supplier (a supplier number: only documents holding an item from that supplier). Customer names are never shown to the model.
- **USE_CASES.answers (shown to the planner/understand model):** lists of quotes, invoices and customer orders: open, unpaid, overdue or expired, or holding an item from one supplier (needs the supplier number)
- **Required:** none; **optional:** status, doc_type, only, customer, supplier
- **whenEmpty (fixed no-model reply):** I could not find any saved documents that match.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "find_quotes",
  "params": {
   "status": {
    "type": "string"
   },
   "doc_type": {
    "type": "string"
   },
   "only": {
    "type": "string"
   },
   "customer": {
    "type": "string"
   },
   "supplier": {
    "type": "string"
   }
  },
  "rowCap": 20,
  "modelFields": [
   "doc_type",
   "doc_number",
   "status",
   "total",
   "paid",
   "balance",
   "created_at",
   "due_date",
   "valid_until",
   "fulfilment",
   "overdue",
   "expired",
   "ask"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "find_quotes",
  "description": "Saved quotes, tax invoices and customer orders for the store, newest first. Optional: status (open, part_paid, paid, void), doc_type (Quote, Tax Invoice, Customer Order), only (overdue, expired or unpaid), customer (part of a name), supplier (a supplier number: only documents holding an item from that supplier). Customer names are never shown to the model.",
  "parameters": {
   "type": "object",
   "properties": {
    "status": {
     "type": "string",
     "enum": [
      "open",
      "part_paid",
      "paid",
      "void"
     ]
    },
    "doc_type": {
     "type": "string",
     "enum": [
      "Quote",
      "Tax Invoice",
      "Customer Order"
     ]
    },
    "only": {
     "type": "string",
     "enum": [
      "overdue",
      "expired",
      "unpaid"
     ]
    },
    "customer": {
     "type": "string"
    },
    "supplier": {
     "type": "string"
    }
   }
  }
 }
}
```

### `get_quote` — agent: quotes — tools.ts:771

- **Description shown to a model (spec.description):** One saved quote, tax invoice or customer order by its number (for example 1042): status, total, paid, balance owing, dates, the customer reference typed on an invoice, the item codes and quantities, and the payments recorded. Needs doc_number.
- **USE_CASES.answers (shown to the planner/understand model):** one quote or invoice by number, with its customer reference when it has one Needs: doc_number (asks: "Which quote or invoice is it? Give me its number.").
- **Required:** doc_number; **optional:** none
- **whenEmpty (fixed no-model reply):** I could not find that quote or invoice in your store. Check the number and try again.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "get_quote",
  "params": {
   "doc_number": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 1,
  "modelFields": [
   "doc_type",
   "doc_number",
   "status",
   "total",
   "paid",
   "balance",
   "created_at",
   "due_date",
   "valid_until",
   "fulfilment",
   "overdue",
   "expired",
   "reference",
   "line_count",
   "items",
   "payments"
  ]
 },
 "spec": {
  "name": "get_quote",
  "description": "One saved quote, tax invoice or customer order by its number (for example 1042): status, total, paid, balance owing, dates, the customer reference typed on an invoice, the item codes and quantities, and the payments recorded. Needs doc_number.",
  "parameters": {
   "type": "object",
   "properties": {
    "doc_number": {
     "type": "string"
    }
   },
   "required": [
    "doc_number"
   ]
  }
 }
}
```

### `quote_summary` — agent: quotes — tools.ts:796

- **Description shown to a model (spec.description):** Counts and values of the store's quotes, invoices and customer orders: open quotes and their value, expired quotes, unpaid and overdue invoices and the balance owing, customer orders still to be ordered.
- **USE_CASES.answers (shown to the planner/understand model):** counts and values of quotes and invoices
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** There are no saved quotes or invoices yet.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "quote_summary",
  "params": {},
  "rowCap": 12,
  "modelFields": [
   "doc_type",
   "status",
   "count",
   "total"
  ],
  "modelRows": 12
 },
 "spec": {
  "name": "quote_summary",
  "description": "Counts and values of the store's quotes, invoices and customer orders: open quotes and their value, expired quotes, unpaid and overdue invoices and the balance owing, customer orders still to be ordered.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `check_quote_stock` — agent: quotes — tools.ts:816

- **Description shown to a model (spec.description):** For one saved quote or customer order by number: each item line, how many are needed, the store's stock now and on order, and whether the stock shown covers it. It is a snapshot, never a promise. Needs doc_number.
- **USE_CASES.answers (shown to the planner/understand model):** whether stock covers one quote or customer order Needs: doc_number (asks: "Which quote or invoice is it? Give me its number.").
- **Required:** doc_number; **optional:** none
- **whenEmpty (fixed no-model reply):** I could not find that document, or it has no item lines, in your store. Check the number and try again.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "check_quote_stock",
  "params": {
   "doc_number": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 20,
  "modelFields": [
   "item_code",
   "needed",
   "actual_stock",
   "qty_on_po",
   "known",
   "enough"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "check_quote_stock",
  "description": "For one saved quote or customer order by number: each item line, how many are needed, the store's stock now and on order, and whether the stock shown covers it. It is a snapshot, never a promise. Needs doc_number.",
  "parameters": {
   "type": "object",
   "properties": {
    "doc_number": {
     "type": "string"
    }
   },
   "required": [
    "doc_number"
   ]
  }
 }
}
```

### `daily_brief` — agent: planner — tools.ts:844

- **Description shown to a model (spec.description):** What needs attention today for this person and store: overdue invoices, reminders that are due, customer orders to order, quotes past or near their valid-until date, stock orders left open, items with no stock, and a notable change in sales. Chosen and worded by code.
- **USE_CASES.answers (shown to the planner/understand model):** what needs attention today
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** —; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "daily_brief",
  "params": {},
  "rowCap": 10,
  "modelFields": [
   "area",
   "priority",
   "text"
  ],
  "modelRows": 10
 },
 "spec": {
  "name": "daily_brief",
  "description": "What needs attention today for this person and store: overdue invoices, reminders that are due, customer orders to order, quotes past or near their valid-until date, stock orders left open, items with no stock, and a notable change in sales. Chosen and worded by code.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `my_reminders` — agent: planner — tools.ts:893

- **Description shown to a model (spec.description):** The person's own open reminders, earliest first, with when each is due and whether it is late.
- **USE_CASES.answers (shown to the planner/understand model):** the person's open reminders
- **Required:** none; **optional:** none
- **whenEmpty (fixed no-model reply):** You have no open reminders.; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "my_reminders",
  "params": {},
  "rowCap": 20,
  "modelFields": [
   "text",
   "due",
   "overdue"
  ],
  "modelRows": 20
 },
 "spec": {
  "name": "my_reminders",
  "description": "The person's own open reminders, earliest first, with when each is due and whether it is late.",
  "parameters": {
   "type": "object",
   "properties": {}
  }
 }
}
```

### `draft_reminder` — agent: planner — tools.ts:909

- **Description shown to a model (spec.description):** Prepare a reminder from what the person said, for example "remind me to call Pat tomorrow at 3pm". It only prepares a draft that the person must check and save. The date is worked out by code.
- **USE_CASES.answers (shown to the planner/understand model):** a new reminder from what the person said, for them to save Needs: text (asks: "What should I remind you about, and when?").
- **Required:** text; **optional:** none
- **whenEmpty (fixed no-model reply):** —; **noCache:** true; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "draft_reminder",
  "params": {
   "text": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 1,
  "modelFields": [
   "ask",
   "text",
   "due"
  ],
  "modelRows": 1
 },
 "spec": {
  "name": "draft_reminder",
  "description": "Prepare a reminder from what the person said, for example \"remind me to call Pat tomorrow at 3pm\". It only prepares a draft that the person must check and save. The date is worked out by code.",
  "parameters": {
   "type": "object",
   "properties": {
    "text": {
     "type": "string"
    }
   },
   "required": [
    "text"
   ]
  }
 }
}
```

### `flagged_logins` — agent: analytics — tools.ts:395

- **Description shown to a model (spec.description):** Flagged sign-in findings (new device, overnight, bursts, far-away places) for the last N hours (default 24).
- **USE_CASES.answers (shown to the planner/understand model):** flagged sign-ins
- **Required:** none; **optional:** hours
- **whenEmpty (fixed no-model reply):** No sign-ins were flagged in that time.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "flagged_logins",
  "params": {
   "hours": {
    "type": "number",
    "max": 168
   }
  },
  "rowCap": 50,
  "modelFields": [
   "severity",
   "title",
   "at"
  ]
 },
 "spec": {
  "name": "flagged_logins",
  "description": "Flagged sign-in findings (new device, overnight, bursts, far-away places) for the last N hours (default 24).",
  "parameters": {
   "type": "object",
   "properties": {
    "hours": {
     "type": "number"
    }
   }
  }
 }
}
```

### `analytics_by_store` — agent: analytics — tools.ts:420

- **Description shown to a model (spec.description):** App usage by store for the last N days (default 7): events, people, orders copied.
- **USE_CASES.answers (shown to the planner/understand model):** app use by store
- **Required:** none; **optional:** days
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "analytics_by_store",
  "params": {
   "days": {
    "type": "number",
    "max": 90
   }
  },
  "rowCap": 50,
  "modelFields": [
   "store",
   "events",
   "users",
   "copied"
  ]
 },
 "spec": {
  "name": "analytics_by_store",
  "description": "App usage by store for the last N days (default 7): events, people, orders copied.",
  "parameters": {
   "type": "object",
   "properties": {
    "days": {
     "type": "number"
    }
   }
  }
 }
}
```

### `latest_manual` — agent: ops — rag.ts:71

- **Description shown to a model (spec.description):** Search the current store manuals and procedures. Returns the closest passages with their document, version and section. Cite them as [n].
- **USE_CASES.answers (shown to the planner/understand model):** a store procedure from the manuals
- **Required:** query; **optional:** none
- **whenEmpty (fixed no-model reply):** I could not find that in the store manuals, so I will not guess. Try different words, or ask your area manager.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "latest_manual",
  "params": {
   "query": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 5,
  "modelFields": [
   "n",
   "doc_title",
   "version",
   "heading",
   "body"
  ],
  "modelRows": 5
 },
 "spec": {
  "name": "latest_manual",
  "description": "Search the current store manuals and procedures. Returns the closest passages with their document, version and section. Cite them as [n].",
  "parameters": {
   "type": "object",
   "properties": {
    "query": {
     "type": "string"
    }
   },
   "required": [
    "query"
   ]
  }
 }
}
```

### `latest_update` — agent: ops — rag.ts:71

- **Description shown to a model (spec.description):** Search the current update notes and announcements. Returns the closest passages with their document, version and section. Cite them as [n].
- **USE_CASES.answers (shown to the planner/understand model):** the latest store updates
- **Required:** query; **optional:** none
- **whenEmpty (fixed no-model reply):** I could not find any update notes about that.; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "latest_update",
  "params": {
   "query": {
    "type": "string",
    "required": true
   }
  },
  "rowCap": 5,
  "modelFields": [
   "n",
   "doc_title",
   "version",
   "heading",
   "body"
  ],
  "modelRows": 5
 },
 "spec": {
  "name": "latest_update",
  "description": "Search the current update notes and announcements. Returns the closest passages with their document, version and section. Cite them as [n].",
  "parameters": {
   "type": "object",
   "properties": {
    "query": {
     "type": "string"
    }
   },
   "required": [
    "query"
   ]
  }
 }
}
```

### `check_space` — agent: space — space.ts:67

- **Description shown to a model (spec.description):** Estimate whether items fit a space. width_mm, depth_mm, height_mm in millimetres (convert metres and centimetres first). items is "CODE:qty,CODE:qty". levels is the number of shelves for a shelf unit or cupboard (default 1). uncertainty_pct is how far off a photo measurement could be.
- **USE_CASES.answers (shown to the planner/understand model):** whether items fit a space of a given size
- **Required:** width_mm, depth_mm, height_mm, items; **optional:** levels, uncertainty_pct
- **whenEmpty (fixed no-model reply):** —; **noCache:** false; **needsStore(args):** false
- **Schema differences:** none (def.params keys ⊆ spec properties)

```json
{
 "def": {
  "name": "check_space",
  "params": {
   "width_mm": {
    "type": "number",
    "required": true,
    "max": 20000
   },
   "depth_mm": {
    "type": "number",
    "required": true,
    "max": 20000
   },
   "height_mm": {
    "type": "number",
    "required": true,
    "max": 6000
   },
   "items": {
    "type": "string",
    "required": true
   },
   "levels": {
    "type": "number",
    "max": 20
   },
   "uncertainty_pct": {
    "type": "number",
    "max": 50
   }
  },
  "rowCap": 8,
  "modelFields": [
   "code",
   "qty",
   "max_alone",
   "status",
   "floor_pct",
   "width_mm",
   "depth_mm",
   "height_mm",
   "levels"
  ]
 },
 "spec": {
  "name": "check_space",
  "description": "Estimate whether items fit a space. width_mm, depth_mm, height_mm in millimetres (convert metres and centimetres first). items is \"CODE:qty,CODE:qty\". levels is the number of shelves for a shelf unit or cupboard (default 1). uncertainty_pct is how far off a photo measurement could be.",
  "parameters": {
   "type": "object",
   "properties": {
    "width_mm": {
     "type": "number"
    },
    "depth_mm": {
     "type": "number"
    },
    "height_mm": {
     "type": "number"
    },
    "items": {
     "type": "string"
    },
    "levels": {
     "type": "number"
    },
    "uncertainty_pct": {
     "type": "number"
    }
   },
   "required": [
    "width_mm",
    "depth_mm",
    "height_mm",
    "items"
   ]
  }
 }
}
```

## Registration code

`tools.ts:986` returns the map for the 26 data tools; `handler.ts:333` merges `ragTools(...)` (only if an embedding model exists) and `spaceTools(db)`:

```ts
  return { list_label_types, labels_waiting, label_help, quote_help, get_sales_report, avg_sales, get_item_sales, compare_weeks, sales_trend, item_movers, item_outlook, sales_outlook, get_orders, get_stock, find_items, draft_order, promo_buys, find_quotes, get_quote, quote_summary, check_quote_stock, daily_brief, my_reminders, draft_reminder, flagged_logins, analytics_by_store }
```
```ts
        const tools = { ...buildTools(db, d.analytics), ...(embed ? ragTools(db, embed, undefined, modelRerank(searchModels, searchUsed('rerank'))) : {}), ...spaceTools(db) }
```

An agent can use a tool only if the tool name is in its `ai_agents.allowed_tools` (`policy.ts:canUseTool`) **and** the registry row passes `checkAgents(usable, Object.keys(tools))` (`handler.ts:337`; names the app no longer has are dropped).

## Agent → tool mapping (from migrations; live registry UNVERIFIED)

| Agent | Roles allowed | Tools | Source migration |
|---|---|---|---|
| sales | store, manager, area, ops, admin | get_sales_report, avg_sales, get_item_sales, compare_weeks, sales_trend, item_movers, item_outlook, sales_outlook | 046, 061, 064, 086 |
| orders | store, manager, area, ops, admin | get_orders, get_stock, find_items, draft_order, promo_buys | 046, 050, 056, 108, 111 |
| quotes | store, manager, admin (v2; 046 draft had manager, area, ops, admin) | find_quotes, get_quote, quote_summary, check_quote_stock, quote_help | 061, 119, 120 |
| planner | store, manager, admin | daily_brief, my_reminders, draft_reminder | 062, 086 |
| labels | store, manager, admin | list_label_types, labels_waiting, label_help | 063, 119, 120 |
| analytics | admin | flagged_logins, analytics_by_store | 046 (+ module wired by edge fn) |
| ops | store, manager, area, ops, admin | latest_manual, latest_update (needs an embedding model, `handler.ts:213`) | 046, 047 |
| space | store, manager, area, ops, admin | check_space, find_items | 050 |
