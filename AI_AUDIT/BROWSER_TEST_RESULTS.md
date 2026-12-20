# Browser test results

> **Status on 2026-12-17 (end of day):** these results are from pass 129 (early 2026-12-17) and were **not re-run** after the later intelligence phase and completion pass. Those passes changed server code only (`supabase/functions/_shared/ai`: follow-ups in `carry.ts`, constraints, routing, clarifications, the stale-data wording); the web bundle is unchanged. The screens did not change (screenshots still apply); the draft-flow and follow-up checks go through the changed server code and should be re-run before the pilot. Current overall status: `FINAL_REMAINING_GAPS.md`.

All of this ran in real headless Chrome against the real app served by Vite and the real George chat handler on a scratch database. The model and speech services are local stand-ins. Status: **BROWSER VERIFIED** where stated; nothing is device verified.

## Screenshots
42 images, 3 sizes x 14 states, in `AI_AUDIT/EVIDENCE/screenshots/` (index with overflow measurements: `index.json`). Sizes: 390x844 (phone), 768x1024 (tablet), 1440x900 (desktop). Every shot records sideways scroll and any control smaller than 24 px: **0 sideways scroll, 0 small controls** (the "more questions" strip is a deliberate horizontal scroller and is excluded from the check; the Talk settings tick boxes are 20 px inside larger tap labels). Caveat: the three Talk-state shots (listening, thinking, speaking) are timing based and the "speaking" one captured "Listening"; look before citing it.

## The six-turn conversation (real screen)
1. "Sales of items starting with ELF over the last eight weeks": $2,400.00, 24 units.
2. "Actually, make it twelve weeks": 12 of 12 completed weeks, $3,000.00, 30 units.
3. "Only show products with fewer than five on hand": $2,200.00, 22 units.
4. "Exclude anything already on order": $1,800.00, 18 units (ELF001).
5. "Which of these should I reorder?": ELF001, order 14.
6. "Prepare a draft within a budget of $2,000": "a draft order of 1 line (14 units) for vendor ELFV01, costing $1,400.00 of your $2,000.00 budget. Nothing is ordered until you tap Add to my order." with Add and Discard. Every figure is computed in code (whole boxes, cut back to the budget); the model writes none.

## Draft flow (`draft.ui.cjs`, 8 of 8 pass, at 1440x900 and 390x844)
Double tap on Add confirms once (one applied proposal, ELF001 on the order up by exactly 14, repeated); Discard adds nothing; no page errors (the stand-in has no Realtime socket, so that one console error is excluded by name). This test found a **real defect**: asking for the draft again after it had been added reused the old proposal and the screen added the lines twice (14 to 28). Fixed by migration 130 and the confirm guard; covered by e2e and unit tests.

## Other
Voice scenarios (29): see `VOICE_TEST_RESULTS.md`. Phone width: no horizontal scroll in any shot. `npm run build` and `npm run cap:sync` succeed; the Android debug APK builds.
