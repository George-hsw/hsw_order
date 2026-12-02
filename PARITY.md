# Parity with the web app

The web app (`HSW_ORDERS`, Vite + React + Supabase) is the source of truth. This Android app is a native Kotlin + Compose port that talks to the **same Supabase project**, so data, auth, RLS and edge functions are shared automatically. Screens and logic are not shared: when the web app changes, port it here and update the commit in the last column.

Run `node scripts/gen-tokens.mjs` after any change to `src/tokens.css` in the web repo; it regenerates `Tokens.kt`.

Design is the HSW design system, unchanged. Colours, spacing, radii and type come from `src/tokens.css` in the web repo; do not invent new ones.

Last reviewed against web commit: `185c06b` (main).

| Area (web `src/lib/sections.ts`) | Screens | Status | Matches web commit |
|---|---|---|---|
| Sign-in | Login, ChangePassword, MfaStep | built; only the wrong-password path run on an emulator (no real login tried); idle sign-out after 2 hours not ported | `185c06b` |
| Home | Home tiles (2 per row), Notifications bell, Tour | tiles and account-security built, `BUILT_AREAS` offers Price check and Order; bell and tour not started | `185c06b` |
| Customer order | Builder (new quote/invoice), Documents, Reports, Tansel, EmailDialog, PaymentDialog | not started | — |
| Order | Order, Orders, ItemSheet, CopyDialog, PreparedOrder, HoldPane, StorePrefs, MovFlag, Scanner | built (`ui/screens/Order*.kt`, `data/Orders.kt`, `data/OrderContext.kt`, `domain/Order.kt`, `OrderView.kt`, `Suggest.kt`, `CustomerOrders.kt`); web `order`, `actualStock`, `orderview`, `vendorRules`, `mov`, `suggest`/`insights` and `customerOrders` tests ported (78 pass). On the emulator, in a session the user had signed in: vendor list, Needs ordering, customer orders, a vendor's Suggested and All items, filters and item details load; Orders tab shows its empty state. Saving lines, Copy for NAV, status changes, delete, receive, blocking items, scanning and live updates were not run (they write to the shared database or need a camera). See notes below | `185c06b` |
| Stock transfers | Transfers, Closures, ClosureDashboard, Holds | not started | — |
| Stock take | StockCount, StockCounts, StockTake | not started | — |
| Price check | PriceCheck (find, scan, item facts, add to print queue), SpaceMeasure | PriceCheck built and compiles; not yet exercised signed in. Order this item now opens the Order area at that vendor and item (and Add to print queue is a plain button beside it, as on the web). Hidden until their areas exist: How it has sold (Sales), Start a quote (Customer order). SpaceMeasure not started | `185c06b` |
| Labels | Labels (type switch, lock and swap) | not started | — |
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

## Build
JDK 21 and the Android SDK are required. `local.properties` holds `sdk.dir` (not committed).
`JAVA_HOME=<jdk21> ./gradlew :app:assembleDebug` writes `app/build/outputs/apk/debug/app-debug.apk`.
