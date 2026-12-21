# Live model evaluation guide

How to run the George evaluation against a real model later, safely and at a known cost. **Nothing in this guide has been run against a paid provider.** The only real-model run so far was a 14-question sample on the local `qwen3:8b` (CPU), which was dominated by latency and timeouts and proves nothing about accuracy (see "What has and has not been run").

## What the harness is

`ai/eval/run-eval.ts` drives the **whole pipeline**: the real `handleChat` (sanitise, rewrite or understand step, router, planner, typed tools, row-level security on the scratch database, guards, code templates), as a chosen fixture user, with the clock frozen at 2026-10-21 so the synthetic data lines up. It scores each turn with `ai/eval/score.ts` and writes `AI_AUDIT/EVIDENCE/eval-<label>/results.json`.

Data is synthetic: the disposable database `hsw_rebuild_pg` (port 54339) built from migrations 001 to 130, and a local PostgREST (54340). No production data, no production keys.

## Models configured (no secrets)

The model table (`ai_models`) as the migrations seed it. Alias is what the code asks for; rank 1 is tried first, then 2, 3, 4. Prices are USD per million tokens as recorded in the table. `data_class` says what data may go to the model: `synthetic` only, or `real` as well. Production may differ from this seed (check with the deploy Action; the connected Supabase project is not live).

| Alias | Rank | Provider | Model id | Data | Tools | In / out $ per M | Approved |
|---|---|---|---|---|---|---|---|
| chat-primary | 1 | openrouter | nvidia/nemotron-3-ultra-550b-a55b:free | synthetic | yes | 0 / 0 | yes |
| chat-primary | 2 | openrouter | openai/gpt-6-luna | real | yes | 0.10 / 0.50 | yes |
| chat-primary | 3 | nvidia | nvidia/nemotron-3.5-lightning-30b-a3b | synthetic | yes | 0 / 0 | yes |
| chat-primary | 4 | ollama | qwen3:8b | synthetic | yes | 0 / 0 | yes |
| router-small | 1 | openrouter | nvidia/nemotron-3.5-lightning:free | synthetic | no | 0 / 0 | yes |
| router-small | 2 | openrouter | nvidia/nemotron-3.5-lightning | real | no | 0.05 / 0.20 | yes |
| router-small | 3 | nvidia | nvidia/nemotron-3.5-bolt-e4b | synthetic | no | 0 / 0 | yes |
| router-small | 4 | ollama | qwen3:8b | synthetic | no | 0 / 0 | yes |
| judge | 1 | openrouter | anthropic/claude-haiku-5.5 | real | no | 0.10 / 0.50 | yes |
| judge | 3 | nvidia | minimaxai/minimax-m3.1-flash | synthetic | no | 0 / 0 | yes |
| think | 1 | openrouter | deepseek/deepseek-v4.1-flash | synthetic | no | 0.14 / 0.42 | yes |
| think | 2 | openrouter | anthropic/claude-sonnet-5.5 | real | no | 2.00 / 10.00 | yes |
| think | 3 | nvidia | nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | synthetic | no | 0 / 0 | yes |
| think | 4 | ollama | qwen3:8b | synthetic | no | 0 / 0 | yes |
| embed | 1 / 2 | ollama / supabase | nomic-embed-text / gte-small | synthetic / real | no | 0 / 0 | yes |
| vision, spatial, transcribe, speak | – | openrouter, nvidia | (not used by the text evaluation) | – | – | – | – |

Provider adapters (`providers.ts`): `openrouterProvider` (key from the function's secret), `nvidiaProvider` (key from the function's secret), `ollamaProvider` (no key, local URL). Keys are read only from the environment of the process that needs them; the evaluation never reads `.env.supabase` and never prints a key.

The aliases the evaluation exercises are **router-small** (route and plan prompts, max 60 tokens), **chat-primary** (rewrite, understand, narration of tool results) and **judge** (the output guard's check). Per question the pipeline makes about 1 to 4 model calls; the dry run estimates 3 per turn.

## Settings that change what is measured

- `ai_settings.understand` = `on` or `off`. On: a model-first step plans with the tool list before the rules (production for settings rows made before 2026-12-16 — check). Off: rules first, then the router and planner prompts. `UNDERSTAND=on bash ai/eval/run-eval.sh ...` sets it in the scratch database. **Run both** and report both: they are different systems.
- `ai_settings.typed_plan` = `on` (typed tools chosen from the extracted constraints).
- The scratch database activates the quotes (v2) and labels (v1) agents (production has them live).

## Step 0: dry run (no database, no model, no network)

```
npx vite-node ai/eval/run-eval.ts -- --dry-run --price-in 3 --price-out 15 --max-usd 5
```
Prints the number of turns (198), conversations (27), estimated model calls and tokens, estimated cost at the price you gave, and whether it fits the caps (exit code 2 if not). Last result: 198 turns, 27 conversations, about 594 calls, about $4.01 at $3 in / $15 out per million tokens. Use the real prices of the model you intend to run; the estimate assumes about 3 calls and a few hundred tokens per turn and is only a guide.

## Step 1: bring up the scratch database

```
bash ai/eval/run-eval.sh --dry-run          # just checks the harness starts
bash ai/eval/run-eval.sh --provider mock --label sanity --max-questions 10
```
`run-eval.sh` builds `hsw_rebuild_pg` and `hsw_rebuild_rest` if absent (about 4 minutes the first time), activates the two supporters, sets the settings, and runs. Use `SKIP_DB=1` to reuse a running database and `STOP=1` to remove the REST container afterwards. It only ever touches containers named `hsw_rebuild_*`.

## Step 2: free local run (no cost)

```
bash ai/eval/run-eval.sh --provider ollama --model qwen3:8b --max-questions 20 --timeout-ms 240000 --label local-qwen
```
Needs Ollama running with `qwen3:8b`. On the CPU of the development machine each small call took 35 to 120 s and a model-first question up to 549 s, so a full run is hours. Use a machine with a GPU, or a smaller `--max-questions`.

## Step 3: controlled paid run (only when you decide)

```
export EVAL_KEY=...            # your own key, set in your own shell; never written to a file by the harness
bash ai/eval/run-eval.sh --provider hosted --model <model id> \
  --url https://openrouter.ai/api/v1/chat/completions --key-env EVAL_KEY \
  --allow-paid --max-usd 5 --max-model-calls 1000 --max-tokens 800000 \
  --price-in <usd per M in> --price-out <usd per M out> --label run-<model>
```
The harness **refuses to start** unless `--allow-paid`, `--max-usd`, `--url` and a `--key-env` naming a set variable are all present. It maps every model alias (router-small, chat-primary, judge) to the one model you named so that the comparison is of that model, not a mix. It counts calls, tokens and estimated cost on every request and **stops the run** when any cap is reached (the partial results are still written, with `run.stopped_early` set). Start with `--max-questions 20`, check the cost per question in `results.json`, then raise the cap.

Rules for a fair comparison are in `MODEL_COMPARISON_FRAMEWORK.md`.

## Reading the result

`results.json` has `summary` and one row per turn (reply, tools used, latency, tokens, calls, and every score). Key summary fields: `intent_accuracy_pct`, `tool_selection_accuracy_pct`, `filter_preservation_pct` (and `filters_checked`), `numerical_accuracy_pct` (and `numbers_expected`), `clarification_form_pct`, `appropriate_refusal_pct`, `must_include_pct`, `must_not_include_violations`, `answers_with_ungrounded_figures`, `voice_suitable_pct`, `latency_ms` (p50, p95, p99), `model_calls`, `tokens_in`, `tokens_out`, `cost_usd`, `errors`, `unclear_replies`, `needs_human_review`, `by_behaviour`.

Two things are **not** scored automatically and are listed under `needs_human_review`: whether a recommendation was *useful*, and whether a clarifying question was the *right* question. Read those replies yourself (20 on the blind set).

Known scorer limits: `answers_with_ungrounded_figures` flags fixed numbers in canned messages (for example a stated example amount in a clarification) as unsupported — 3 such false positives in the final mock runs; check them by hand. Dataset item B155 lists "gross profit" in `must_not_include`, so a correct limitation reply trips it (false positive, left as written).

## What has and has not been run

| Run | What | Result |
|---|---|---|
| Stand-in ("mock") model, regression 55 and blind 198, 7 iterations each | Rules and templates only; the model returns "none" to every routing and plan prompt | Real results; they describe the code, not a language model |
| Local qwen3:8b, 14 questions, understand off | One free local model | 11 unclear, 3 gateway timeouts at about 119 s, 59 to 119 s per question; a direct call of the router prompt returned the right agent in 46 s, so the failures were mostly latency/timeouts, not shown to be model quality |
| Local qwen3:8b, 1 question, understand on | | 549 s |
| Any paid provider | | **Not run.** No claim about real-model accuracy is made anywhere in the audit |
