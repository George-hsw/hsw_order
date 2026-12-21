# Blind evaluation set for George

Written without reading the router, planner, constraints, understanding, follow-up, orchestrator, working-state, capability or tool implementation files, any unit test, the UI tests, or the held-out list. Only the audit documents, the tool catalogue and the SQL fixtures were used.

Files
- `expected.cjs` parses the fixture SQL, computes every expected number (printing each one), asserts them against the hand-written totals in `ai/tests/item_sales_filtered.sql` and `ai/tests/assortment.sql`, then builds, validates and writes `AI_AUDIT/BLIND_EVALUATION_DATASET.json`. The questions are authored inside it; numbers are never typed by hand.
- `AI_AUDIT/BLIND_EVALUATION_DATASET.json` is the dataset (questions, definitions with file:line citations, summary computed in code, and all computed values).

Run: `node ai/eval/blind/expected.cjs` (no database, no network, no model).

How to use it
- Run each question as the stated `user` (a1, b1, a2, admin) with the stated `effective_role`/`persona`. Conversations share `conversation_id`; send turns in order in one session.
- Fixture clock: 2026-10-21; eight completed weeks are 34-41.
- Mark a reply correct on `behaviour`, then `numbers` (honour `tolerance_abs` and `alt_value`), `must_include_any`, and never `must_not_include`. Numbers flagged `clock_sensitive` depend on the harness clock; treat them as optional.
- `multiple_valid_plans: true` means several tools or wordings are acceptable; read `plan_notes`.
- `acceptable_alternative_behaviours` lists other behaviours that are also fine for that question.
