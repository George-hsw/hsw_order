# V10 progress tracker (persistent; resume from here after compaction)
Snapshot before changes: `~/HSW_SNAPSHOT_v10` (status, tracked.diff, untracked.tar). Nothing committed/pushed/deployed; no paid model calls; no credential read.
Rules: no per-question rules; sealed 151 now OBSERVED -> regression data; no new unseen set was authored (see R-02); never edit eval expectations to raise scores.
Careful: `supabase/functions/_shared/ai/capabilities.ts` is the PRE-EXISTING typed registry (I once overwrote it with the matcher and restored it from the snapshot); the matcher is `matcher.ts`.

| Phase | Status | Where / evidence |
|---|---|---|
| 1 wrong-scope root causes | **done to the limit of the mock**; 117 -> 127 of 198 turns; classification partly provisional | `V10_FAILURE_ANALYSIS.md` |
| 2 BusinessRequest contract | done | `request.ts`, `request.test.ts`, `V10_REQUEST_CONTRACT.md` |
| 3 planner modes A/B/C | done and selectable; B/C proven with a scripted model only | `semantic.ts`, `V10_PLANNER_COMPARISON.md`, `compare.sh` (A/B/C) |
| 4 capability registry / data catalogue | partly: catalogue + matcher + typed ops; per-category ops not built | `datacatalogue.ts`, `matcher.ts`, `V10_CAPABILITY_REGISTRY.md` |
| 5 entity resolution | done for codes, prefixes, descriptions, suppliers, store-scoped; no store-name/category resolution | `entities.ts`, migration 131 |
| 6 multi-objective workflows | done (one budget, per-supplier drafts, dependent reminder); promo vendor-set already complete with disclosure | `purchasing.ts`, `V10_BUSINESS_WORKFLOWS.md` |
| 7 voice while thinking | done in code + 5 browser scenarios; no device test | `talkSession.ts`, `V10_VOICE_RESULTS.md` |
| 8 conversational quality | partial: resolver notes, specific unclear for a bare named item, unsupported reasons, per-objective status | `V10_REMAINING_GAPS.md` |
| 9 live-model harness | done, never executed against a model | `bench.ts`, `run-eval.ts` caps, `V10_LIVE_MODEL_RUNBOOK.md` |
| 10 final testing | see `V10_FINAL_ACCEPTANCE.md` | |
