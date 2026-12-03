# HSW Orders

One app for Howards Storage World stores: Quote (quotes, invoices, payments), Order and Orders (stock ordering), Sales, Analytics and Stores, on one Supabase project. The Quote screens came from the old HSW Quote app; the design system is shared and unchanged.

## Rules that never change
1. Read `DESIGN.md` before building or changing any screen, and follow it.
2. `src/tokens.css`, `src/base.css` and `src/styles.css` are the design system. Reuse their classes and tokens. Add new rules to `styles.css` in the same style (tokens only, no literal colours or fonts, no `transition: all`, only animate transform and opacity, a reduced-motion fallback, `:focus-visible` on everything interactive).
3. Never invent a new colour, font, radius, button style or popup style. If something genuinely new is needed, build it from the existing tokens and tell the user what you added.
4. Use `Confirm.tsx` for confirmations and `Toast.tsx` for messages. Never `window.confirm` or `alert`.
5. When unsure how something should look, open the same kind of screen in this app and match it.
6. Check every screen at phone width (390px) with no horizontal scroll, and run `npm run build` and `npm test` before finishing.
7. Hallmark rules apply (`.claude/skills/hallmark`): for an existing design, work inside this project's own system; never redesign.
8. Every change must also work in the native Android app in `android-native/` (Kotlin + Compose, same Supabase; read its `BUILDING.md`, `DESIGN-ANDROID.md` and `PARITY.md`). A web feature change gets the same change in the app, and a migration or edge function change must not break the app's queries: the "Android app (native)" check builds and tests the app on every pull request that touches `android-native/` or `supabase/`. Say in the summary what changed in the app or why it needs no change. The older Capacitor app (`android/`, `capacitor.config.ts`, `docs/mobile.md`) is retired and no longer kept in sync.

## Stack
Vite, React 18, TypeScript, Supabase (auth, Postgres with Row Level Security, edge functions, Realtime), Vercel. Same conventions as the Quote app: migrations in `supabase/migrations`, edge functions in `supabase/functions`, GitHub Actions to deploy Supabase.
