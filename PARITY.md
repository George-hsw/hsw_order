# Parity with the web app

The web app (`HSW_ORDERS`, Vite + React + Supabase) is the source of truth. This Android app is a native Kotlin + Compose port that talks to the **same Supabase project**, so data, auth, RLS and edge functions are shared automatically. Screens and logic are not shared: when the web app changes, port it here and update the commit in the last column.

Run `node scripts/gen-tokens.mjs` after any change to `src/tokens.css` in the web repo; it regenerates `Tokens.kt`.

Design is the HSW design system, unchanged. Colours, spacing, radii and type come from `src/tokens.css` in the web repo; do not invent new ones.

Last reviewed against web commit: `185c06b` (main).

| Area (web `src/lib/sections.ts`) | Screens | Status | Matches web commit |
|---|---|---|---|
| Sign-in | Login, ChangePassword, MfaStep | built; only the wrong-password path run on an emulator (no real login tried); idle sign-out after 2 hours not ported | `185c06b` |
| Home | Home tiles (2 per row), Notifications bell, Tour | tiles and account-security built, `BUILT_AREAS` offers Price check, Order, Stock take and Labels; bell and tour not started | `185c06b` |
| Customer order | Builder (new quote/invoice), Documents, Reports, Tansel, EmailDialog, PaymentDialog | not started | — |
| Order | Order, Orders, ItemSheet, CopyDialog, PreparedOrder, HoldPane, StorePrefs, MovFlag, Scanner | built (`ui/screens/Order*.kt`, `data/Orders.kt`, `data/OrderContext.kt`, `domain/Order.kt`, `OrderView.kt`, `Suggest.kt`, `CustomerOrders.kt`); web `order`, `actualStock`, `orderview`, `vendorRules`, `mov`, `suggest`/`insights` and `customerOrders` tests ported (78 pass). On the emulator, in a session the user had signed in: vendor list, Needs ordering, customer orders, a vendor's Suggested and All items, filters and item details load; Orders tab shows its empty state. Saving lines, Copy for NAV, status changes, delete, receive, blocking items, scanning and live updates were not run (they write to the shared database or need a camera). See notes below | `185c06b` |
| Stock transfers | Transfers, Closures, ClosureDashboard, Holds | not started | — |
| Stock take | StockTake, StockCount, CountSheet, CountFinish, CountNavDialog, StockCounts | built (`ui/screens/StockTakeArea.kt`, `StockTakeScreen.kt`, `StockCountScreen.kt`, `CountDialogs.kt`, `StockCountsScreen.kt`, `data/StockCounts.kt`, `domain/StockTake.kt`); web `stocktake` tests ported (17 pass, with two extra for `scopeLabel` and `fmtQty`). On the emulator, signed in as the admin: the Count tab (store picker and switching, the Full stock take confirmation dismissed with Not now, Rolling count with the vendor and category lists and the filter) and the Counts tab (empty state; there are no stock takes in the database yet) load, also at 390 dp. Starting a count, the counting screen, scanning, the count sheet, conflicts, live updates, finishing, treating uncounted items as zero, Copy for NAV, recording a NAV reference, delete and the Counts detail were not run: they write to the shared database or need a count that does not exist. See notes below | `185c06b` |
| Price check | PriceCheck (find, scan, item facts, add to print queue), SpaceMeasure | PriceCheck built and compiles; not yet exercised signed in. Order this item now opens the Order area at that vendor and item (and Add to print queue is a plain button beside it, as on the web). Hidden until their areas exist: How it has sold (Sales), Start a quote (Customer order). SpaceMeasure not started | `185c06b` |
| Labels | Labels, LabelCard, lib/labels, buildLabelsPdf (type switch, lock and swap) | built (`ui/screens/LabelsScreen.kt`, `LabelsViewModel.kt`, `data/Labels.kt`, `domain/Labels.kt`, `domain/LabelPdf.kt`, `domain/HelveticaMetrics.kt`); web `labels` tests ported, plus the label sheets checked page by page against the web's own jsPDF output (27 pass). On the emulator, signed in as the admin: the area opens from Home, the label types and options, the usual discount field for clearance labels, item search against the price list and Past prints (none at Fyshwick) load, also at 390 dp. The queue and the Separate switch do not load on the live database: migrations 091 and 093 are not applied there (no `label_queue.category`, no `label_prefs`), so the web on `185c06b` fails the same way. Adding, changing, moving, clearing, printing, keeping, editing, reprinting and deleting were not run: they write to the shared database. See notes below | `185c06b` |
| Sales | Sales, SalesItems, SalesItem, SalesLeague, SalesFolder, SalesUpload | not started | — |
| Admin | Analytics, Stores, Users | not started | — |
| George (assistant) | George, GeorgeTalk, memory, reminders | not started | — |
| Notifications | FCM push for the bell, order and stock alerts, local reminders | not started | — |

## Order area notes (web `185c06b`)
- Tabs: Order and Orders sit under one area, switched by a segmented control at the top. Back returns Home, like every area. Each tab starts fresh each time it is shown (the web mounts a tab anew), with its view models cleared when it leaves.
- Live updates: order lines (`order_lines` by order) and holds/pushed items (`transfer_requests`) use supabase-kt Realtime 3.6.0. Realtime pulls `ktor-client-websockets` 3.4.3 beside ktor core 3.5.3; content negotiation was already mixed the same way.
- Scanner: Google's code scanner is one-shot, unlike the web's continuous camera. A hit beeps and opens the item with the cursor in the quantity; after it is saved or closed the scanner opens again. A miss beeps low, says so, and ends the scan session.
- The phone layout is the web's phone layout: totals, MOQ short count, the minimum-order flag and Copy for NAV in a bar fixed to the bottom; vendor, status, who started it, stock age, Save and start another order and On hold in the card below the list.
- Caches match the web: a vendor's range for 10 minutes or until the store syncs, weekly sales rates for an hour, the vendor list and Needs ordering list shown at once then refreshed. Saved to disk (no-backup storage) for 24 hours at most and cleared on sign-out or a change of person.
- Not ported here, and why: OrderRules (it is in Admin, AI quality), Holds management (Stock transfers, operations), analytics `track`/`trackError` (not ported anywhere in the app yet), George's share-screen hook (George not ported), the bell's jumps into Order (bell not ported), Sales' "Order this item" (Sales not ported).

## Stock take area notes (web `185c06b`)
- Tabs: Count and Counts under one area, switched by a segmented control, each starting fresh when shown (as the Order area). A count being counted gets its own view model, cleared when you leave it, as the web mounts `StockCount` per count. System back goes Home; Leave goes back to the start screen, as on the web.
- Same calls: `stock_count_summaries`, `stock_count_lines`, and the functions `open_count`, `save_count_line` (revision check, conflict comes back as their line), `set_count_status`, `post_count_side`, `delete_count`, `count_uncounted`, `count_zero_uncounted`, `store_categories`, `store_vendors`; a vendor's range uses the Order area's cached `range`, a category's range reads `store_stock` with `items!inner` filtered on `items.category`. Live updates: `stock_count_lines` by count, any change reloads the whole set.
- Item search (`ItemsRepository.find`) now reads the same item and stock columns as the web `findItems`, so a count has the store's cost and when its stock synced (the sheet's value at cost and "Stock as at").
- Scanner: Google's one-shot code scanner, as in the Order area. A hit beeps and opens the count sheet; after it is saved or closed the scanner opens again. A miss beeps low, says "… is not an item we know" and ends the session. What the web shows over the camera after a save ("Item: 6", "Item removed") is a message here, during a scan session only.
- Phone layout: the web's tables (Counted, the review, the Counts list and the count's differences) are cards with the same columns as labelled facts.
- Counts detail after recording a NAV reference: the web reloads the list, which closes and reopens the detail with Copy for NAV closed. Here the detail stays open, updated, with Copy for NAV closed, while the list is read again in place.
- Not ported here, and why: analytics `track`/`trackError` (not ported anywhere yet), George's share-screen hook (George not ported). The web offers no links from this area into other areas.

## Labels area notes (web `185c06b`)
- Same calls: `label_queue` (read, update qty or discount), `label_prefs` (read, upsert), `label_jobs` (list newest 100, insert or update with `printed_at` now, delete), and the functions `queue_label`, `take_labels`, `move_labels`. Live updates: the store's queue (changes filtered by store, and every delete) and its switch, each reloading the whole set, newest answer only.
- Label sheets: `buildLabelsPdf` is rebuilt on the phone without jsPDF, using jsPDF's Helvetica widths and kerning, its line splitting and its number formatting. Every page's drawing matches the web's byte for byte (tests compare against content streams made by the web's own code), and the files render identically (checked by rendering both at 100 dpi: no pixel differs). The file around the drawing differs (two fonts instead of fourteen, producer "HSW Orders").
- Printing: the sheet is saved to the app's cache and offered with the share sheet, with an open (view and print) choice, as the web's phone app does with `saveOrShare`.
- Item search reads the same rows the web's `items.json` is written from each night (`items`, not removed), kept for the session and on the phone for up to a day.
- Settings (label type, start position per type, barcode, teal band, usual discount, lock) are kept on the phone under the same name as the web (`hsw-label-settings`).
- Scanner: Google's one-shot code scanner. A hit adds one label (or, while asking for a type, picks the item) and the scanner opens again; a miss says so and ends the session. What the web shows over the camera ("Added 1", the lock bar) is a message here; types are swapped on the screen between scans.
- The item list failing to load says "Could not load the item list. Check your connection and try again." without the technical reason.
- Not ported here, and why: moving an old on-device queue to the shared one (the phone never had one), analytics `track`/`trackError` (not ported anywhere yet), George's share-screen hook (George not ported), demo mode (not in the phone app). Price check's "Add to print queue" already used `queue_label` as the web does and is unchanged.

## Build
JDK 21 and the Android SDK are required. `local.properties` holds `sdk.dir` (not committed).
`JAVA_HOME=<jdk21> ./gradlew :app:assembleDebug` writes `app/build/outputs/apk/debug/app-debug.apk`.
