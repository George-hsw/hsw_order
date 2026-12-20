# Supported business definitions

* **Week of cover** (item, store): units in stock divided by the item's recent average weekly sales. Recent average = the last 13 completed weeks that exist (needs at least 4 weeks of history; otherwise no rate is claimed).
* **Running low / needs reordering**: an item whose weeks of cover is below the supplier's wanted cover (`vendor_cover`, default 12 weeks when none is set) after counting incoming `qty_on_po`.
* **On order / incoming**: `qty_on_po` on the stock row. "Exclude anything already on order" removes items with `qty_on_po > 0`.
* **Minimum order quantity (MOQ)**: orders for an item go up in multiples of `moq`; a restock quantity is rounded to whole boxes.
* **Promotional cost**: an item whose `cost_promo_until` is on or after today (and `cost_promo_from` on or before it) buys at `store_cost` below `normal_cost`. The saving per unit is `normal_cost - store_cost`.
* **Overdue invoice**: a document of type Tax Invoice with status open or part_paid and a `due_date` before today. Void and paid invoices are never overdue. Outstanding amount = `total_cents` minus payments.
* **Expired quote**: a quote whose `validUntil` is before today.
* **Stocktake variance**: `counted - system_qty` per line.
* **Transfer opportunity**: an item that is short in one store while another store holds far more than it sells.
* **Sales**: `net_sales` (dollars) and `qty` (units) from `sales_item_week` for completed weeks. "This month" and "last month" are groups of whole weeks; say which weeks you mean in the expected answer.
* **Fresh data**: stock and sales figures older than the freshness limit are reported as out of date rather than used.
* **Budget**: a limit in dollars on the total cost (cost price x quantity) of a purchase draft; it is never exceeded and never described as "optimal" unless it is.
