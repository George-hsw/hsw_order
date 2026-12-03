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
8. Every change to the app must also work in the Android app (Capacitor, see `docs/mobile.md`). The Android app carries its own copy of the site, so after any web change run `npm run cap:sync`, and check anything that behaves differently on a phone (downloads, PDFs, links like `mailto:`, camera, file pickers, `window.open`) on Android too, using `src/lib/native.ts` where the browser way does not work there. Say in the summary whether the Android app needs rebuilding.

## Stack
Vite, React 18, TypeScript, Supabase (auth, Postgres with Row Level Security, edge functions, Realtime), Vercel. Same conventions as the Quote app: migrations in `supabase/migrations`, edge functions in `supabase/functions`, GitHub Actions to deploy Supabase.
