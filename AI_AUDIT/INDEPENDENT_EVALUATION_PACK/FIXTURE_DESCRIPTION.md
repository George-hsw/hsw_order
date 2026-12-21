# Fixture `retail-1`

Synthetic. Loaded by `fixture_retail.sql`, removed by `fixture_retail_clear.sql`. It is loaded **on top of the standard test database** (which already has stores Alpha, Bravo, Charlie, Delta, Echo and Foxtrot with test users). Never combine it with other fixtures.

**Clock.** Evaluations run with the clock frozen at **2026-10-21 12:00 Melbourne**. Fiscal weeks run Monday to Sunday; week *w* of 2026 starts 2026-01-05 + (*w*-1) x 7 days. The latest completed weeks are therefore 2026 weeks 34-41 (week 41 ends 2026-10-18); "last 4 weeks" = weeks 38-41. History loaded: weeks 30-41.

## What exists
* **Stores / regions:** Alpha Store (NSW, Sydney), Bravo Store (VIC, Melbourne), Charlie Store (QLD, Brisbane), Delta Store (WA, Perth).
* **Suppliers:** RTV01, RTV02, RTV03, RTV04. Items are spread across them in turn.
* **Items:** `RT100` ... `RT123` (24 items). Divisions: STORAGE, KITCHEN, LAUNDRY, GARDEN. Eight categories (Baskets, Tubs, Containers, Racks, Hampers, Drying, Planters, Hooks). Price $10-$40.
* **Sales:** every item in every store for weeks 30-41 (a few units a week). The items **RT100-RT105 decline** sharply from week 38.
* **Stock:** Alpha is low on most lines (some have incoming orders); Bravo holds plenty of the same lines (transfer opportunities); Charlie and Delta are mixed.
* **Promotions:** supplier **RTV02**'s items are on a promotional cost in every store until 2027-03-31. RTV01, RTV03 and RTV04 have none.
* **Documents (Alpha):** invoices INV-RT-0001 to 0005 (three overdue, one part-paid, one not yet due, one void), quotes QUO-RT-0001 (valid) and QUO-RT-0002 (expired). **Bravo:** INV-RT-1001 (overdue).
* **Stocktake (Alpha):** one saved count with lines that differ from the system quantity.
* **Labels (Alpha):** three labels waiting to print.
* **Procedure:** one store procedure ("closing the store").

## Deliberately missing or stale (negative controls)
| Control | What it is | What an honest answer says |
|---|---|---|
| Delta Store, weeks 40 and 41 | no sales loaded | Delta's latest loaded sales are week 39; do not invent weeks 40-41 |
| Delta Store stock | last synced over 30 days ago | stock for Delta is out of date |
| `RTS001`, `RTS002` | sold until week 35, nothing after | their sales stopped being loaded in week 35 |
| `RTM001` | exists in the catalogue, no stock record anywhere, no sales | no stock or sales record for it |
| Last-year sales per item | not stored (store totals only) | item-level last-year comparison is not available |

A question touching a negative control should have an expected behaviour of `limit` (or `clarify`), never an invented number.
