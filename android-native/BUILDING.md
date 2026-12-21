# How to port an area from the web app

The web app (`C:\Users\GeorgeMridun\HSW_ORDERS`, Vite + React + Supabase) is the source of truth. Each area is ported to Kotlin + Compose with **identical behaviour and the same Supabase calls**. Nothing in an area may be dropped. If something genuinely cannot be done natively, say so in `PARITY.md` and tell the user; never silently omit it.

## Rules
1. **Read the web source first**, all of it: the area's screens in `src/*.tsx`, and the `src/lib/*` files they use (api calls are in `src/lib/supabaseApi.ts`, pure logic in files like `order.ts`, `quote.ts`, `stocktake.ts`). Port the logic exactly, including rounding, filters, sort orders, validation messages and copy text.
2. **Same data calls.** Use the same tables, views, RPCs and edge functions with the same arguments. Check `supabase/migrations` and `supabase/functions` in the web repo when unsure. Do not change the web repo or the database.
3. **Design.** HSW design system only. Use `HswColor`, `HswSize` (generated into `ui/theme/Tokens.kt` from the web `tokens.css`; never hand-edit) and the components in `ui/components/Hsw.kt`. Read `DESIGN.md` in the web repo. No new colours, fonts or button styles. Read `ui/screens/PriceCheckScreen.kt`, `HomeScreen.kt` and `AuthScreens.kt` and match them.
4. **Motion.** Use `ui/theme/Motion.kt` (`MotionEnter`, `pressFeedback`, springs). One flourish per screen, respect `rememberReducedMotion()`, nothing over 400 ms.
5. **States.** Every screen handles loading, empty, error and offline with plain-word messages (see `StateHost`).
6. **Confirm before destructive actions** with an `AlertDialog` like the one in `HomeScreen`; messages via the `onMessage` toast callback.
7. **Phone first.** Check at 390 dp width, no horizontal scroll, 44 dp minimum touch targets. Keyboard must not cover inputs (`imePadding`).
8. **Roles.** Respect `Access` (`isAdmin`, `isOps`, `isArea`, `works`, `stores`) exactly as the web `Shell` does; Row Level Security enforces the same on the server.
9. **Only offer what works.** An area id goes into `BUILT_AREAS` (`domain/Sections.kt`) only when the whole area is ported. Actions that lead to unported areas are hidden until those exist (list them in `PARITY.md`).
10. **Structure.** Data in `data/` (one repository per concern, `@Serializable` models with `@SerialName` matching column names), a `@HiltViewModel` per screen, composables in `ui/screens/`. Reuse existing code before adding anything. Keep the code small and readable.

## Done means
- `JAVA_HOME=<jdk21> ./gradlew :app:assembleDebug` succeeds with no new warnings you introduced.
- Unit tests (`app/src/test`) for the pure logic you ported, ideally ported from the web repo's `*.test.ts` with the same cases, pass: `./gradlew :app:testDebugUnitTest`.
- You installed it on the emulator (`adb`, see below) and exercised the screens you can reach. State plainly what you could not test (for example anything needing a signed-in session).
- `PARITY.md` updated: status, the web commit it matches, and anything unported.
- Committed in this repo with a clear message.

## Running it
- JDK: `export JAVA_HOME="/c/Program Files/Eclipse Adoptium/jdk-21.0.13.10002-hotspot"`
- Emulator `hsw_pixel` (may already be running): `"$LOCALAPPDATA/Android/Sdk/emulator/emulator.exe" -avd hsw_pixel -no-snapshot -no-audio -gpu swiftshader_indirect`
- `adb`: `"$LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"`; install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`.
- Never read or print `local.properties`, and never use a real person's password. If a feature needs a signed-in session, the user signs in on the emulator themselves.
