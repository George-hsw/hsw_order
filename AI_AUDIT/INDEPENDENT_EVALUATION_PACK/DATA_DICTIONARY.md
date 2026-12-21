# Business data dictionary (what the assistant can read)

All data is per store unless stated. Money is dollars (documents hold cents). A "week" is a retail week of a financial year (`fy`, `week`).

| Table | Grain (one row is...) | Columns that matter | Notes |
|---|---|---|---|
| `stores` | a store | `id`, `name`, `code`, `active` | four stores are used in `retail-1` |
| `store_week` | a store in a week | `fy`, `week`, `store_name`, `state`, `region`, `ty_sales`, `ly_sales`, `ty_trans`, `ly_trans`, `gp_ty`, `gp_ly`, `basket`, `qty_sold` | whole-store totals this year (ty) and last year (ly). **Store-level only: there is no last-year figure per item.** |
| `items` | an item | `code`, `description`, `vendor_no`, `division`, `category`, `status`, `price`, `blocked`, `exclude_from_replen` | `division` is the broad group, `category` the finer one |
| `sales_item_week` | an item, in a store, in a week | `fy`, `week`, `store_id`, `item_code`, `qty`, `net_sales`, `vendor_no`, `division` | this year only; history may be shorter than a year |
| `store_stock` | an item in a store, now | `inventory`, `qty_on_po` (incoming purchase orders), `moq` (minimum order quantity), `store_cost`, `normal_cost`, `cost_promo_from`, `cost_promo_until`, `vendor_no`, `synced_at` | `synced_at` says how fresh the stock figures are |
| `vendor_cover` | a supplier | `vendor_no`, `cover_weeks` | weeks of cover the buyer wants for that supplier |
| `orders`, `order_lines` | a stock order / a line on it | `vendor_no`, `status`, `item_code`, `qty`, `unit_cost` | orders staff have prepared in the app |
| `documents` | a quote, customer order or tax invoice | `doc_type`, `doc_number`, `customer_name`, `total_cents`, `due_date`, `status` (open, part_paid, paid, void), `store_id` | `payload.validUntil` for quotes |
| `payments` | a payment against a document | `document_id`, `amount_cents`, `paid_on`, `kind` | |
| `stock_counts`, `stock_count_lines` | a stocktake / a counted line | `counted`, `system_qty`, `status`, `scope_type` | a difference between counted and system is a variance |
| `label_queue` | a label waiting to print | `item_code`, `qty`, `category` | |
| `ai_docs`, `ai_chunks` | store procedures and manuals | `title`, `body` | searched by keyword |
| `app_users`, `store_members` | people and their store role | `role` (manager, staff), `is_admin`, `sees_all_sales`, `is_operations` | see `ROLES_AND_PERMISSIONS.md` |

## Not in the data (do not assume it)
Customer contact history, competitor prices, weather, staff rosters, supplier lead times, last-year sales **per item**, margins by item for roles that may not see cost, anything outside the tables above. A question that needs these should expect an honest limitation or a clarification, not a number.
