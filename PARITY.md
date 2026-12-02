# Parity with the web app

The web app (`HSW_ORDERS`, Vite + React + Supabase) is the source of truth. This Android app is a native Kotlin + Compose port that talks to the **same Supabase project**, so data, auth, RLS and edge functions are shared automatically. Screens and logic are not shared: when the web app changes, port it here and update the commit in the last column.

Design is the HSW design system, unchanged. Colours, spacing, radii and type come from `src/tokens.css` in the web repo; do not invent new ones.

Last reviewed against web commit: `185c06b` (main).

| Area (web `src/lib/sections.ts`) | Screens | Status | Matches web commit |
|---|---|---|---|
| Sign-in | Login, ChangePassword, MfaStep / TwoStep | not started | — |
| Home | Home tiles (2 per row), Notifications bell, Tour | not started | — |
| Customer order | Builder (new quote/invoice), Documents, Reports, Tansel, EmailDialog, PaymentDialog | not started | — |
| Order | Order, Orders, Scanner | not started | — |
| Stock transfers | Transfers, Closures, ClosureDashboard, Holds | not started | — |
| Stock take | StockCount, StockCounts, StockTake | not started | — |
| Price check | PriceCheck, SpaceMeasure | not started | — |
| Labels | Labels (type switch, lock and swap) | not started | — |
| Sales | Sales, SalesItems, SalesItem, SalesLeague, SalesFolder, SalesUpload | not started | — |
| Admin | Analytics, Stores, Users | not started | — |
| George (assistant) | George, GeorgeTalk, memory, reminders | not started | — |
| Notifications | FCM push for the bell, order and stock alerts, local reminders | not started | — |

## Build
JDK 21 and the Android SDK are required. `local.properties` holds `sdk.dir` (not committed).
`JAVA_HOME=<jdk21> ./gradlew :app:assembleDebug` writes `app/build/outputs/apk/debug/app-debug.apk`.
