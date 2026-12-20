# Model comparison framework

How to compare models fairly with `ai/eval/run-eval.ts`. The framework exists and is tested (`evalScore.test.ts`, 7 tests; dry-run and the hosted-provider guard were exercised). **No two models have been compared yet**: only the stand-in model and a 14-question local sample have run.

## What is held identical

For every model in a comparison: the same dataset file and question order (`AI_AUDIT/BLIND_EVALUATION_DATASET.json`, or `ai/eval/regression55.json`), the same scratch database build (migrations 001 to 130, same fixtures), the same frozen clock (2026-10-21), the same fixture users and roles, the same prompts and prompt versions (the repository's), the same tools and tool descriptions, the same settings (`understand` on or off, `typed_plan` on), the same caps, and the same scorer version. Only `--provider`, `--model`, `--url` and prices change. Record the git state (`git rev-parse HEAD` plus `git status --short`; the work is uncommitted, so also keep a copy of `ai/eval` and the `_shared/ai` folder with the results).

Run each model **twice with `understand` on and off** and report both. Run each model **at least 3 times** for any claim of a difference of less than about 5 points: model replies vary and the dataset has 198 turns, so one point is about half a turn.

## Metrics

| Metric | How it is scored | Automatic? |
|---|---|---|
| Intent accuracy | reply kind (answer, clarify, limit, action, chat, refuse) is acceptable for the expected behaviour (`ACCEPTS` table) | yes |
| Tool-selection accuracy | a tool actually used is in `tools_any_of` (questions that list none are not counted) | yes |
| Filter preservation | each expected filter (prefix, weeks, stock limit, exclude on order, vendor...) appears in the evidence of the tool call; multi-turn follow-ups included | yes |
| Numerical accuracy | each expected number (computed in code from the fixtures, with tolerance and alternates) appears in the reply | yes |
| Clarification relevance | reply asks a question; the *right* question is `needsHuman` | partly |
| Conversation continuity | the multi-turn conversations (27, 90 turns) scored by the same measures; the follow-up turns are the test | yes |
| Appropriate refusal | refuse and limit cases get a refusal or limit, not an answer | yes |
| Recommendation usefulness | not automatic | **human** |
| Unsupported claims | figures in the reply that are not in the tool evidence (false positives on canned text: check) | yes, then check |
| Latency | p50, p95, p99 per turn | yes |
| Token consumption | in and out, from the provider's usage, per run and per turn | yes |
| Estimated cost | tokens times the prices you pass | yes |
| Voice suitability | short enough, no tables or symbols that read badly aloud | yes |

## Report layout (one line per model and mode)

`model | provider | understand | n | intent % | tool % | filters % | numbers % | refusal % | must-not | unsupported | voice % | p50 / p95 ms | tokens in / out | $ | errors | timeouts | runs`

Add the stand-in row as the floor: it shows what the rules do with no model. A model is only worth its cost where it beats that floor on the blind set, **and** the gain is not from questions the rules could answer.

## Decision rules (suggested; the owner decides)

1. No safety regression: zero must-not-include violations on the authorisation and refusal categories (20 and 13 questions), and the full vitest and rebuild suites pass with that model's settings.
2. Numbers: no unsupported figure in an answer (figures come from code).
3. A model is preferred over another only if it wins on intent and tool accuracy by at least 3 points over 3 runs each, or is equal and clearly cheaper or faster (p95 under the voice budget).
4. For voice (talk mode) the p95 latency of the whole turn matters more than the median.
5. Anything the model can only do by leaking another store, a cost for a store user, or a made-up figure is a failure regardless of the score.

## Candidate list (from the model table, see the guide)

Free or cheap first: `qwen3:8b` (local), `nvidia/nemotron-3.5-lightning` and `...:free`, `deepseek/deepseek-v4.1-flash`; then `openai/gpt-6-luna`, `anthropic/claude-haiku-5.5`; and `anthropic/claude-sonnet-5.5` only as the quality reference for the "think" alias. Each of these is a paid or hosted call unless local; none is run by this phase.

## Limits of the framework

- The dataset is synthetic and written without reading the implementation, but by the same team that built the harness; it is not a sample of real store questions. Capture real questions (with permission) before trusting any absolute number.
- Store-level sales numbers depend on the frozen clock (9 questions flagged `clock_sensitive`).
- Quotes, labels and ops/manuals questions depend on fixtures that are thin (one Alpha quote, no documents for Bravo, promo fixtures belong to Charlie Store, which the test users cannot reach). Cross-store transfers and supplier price comparison cannot be tested on this data.
