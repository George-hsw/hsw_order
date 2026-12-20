# V10.1 — Exact commands for real-model evaluation

Everything here runs against the **disposable local database** with **synthetic** data. Nothing touches the live project. Nothing below has been run against a real model: the only completed runs used the **mock** model.

Run from the repository root `C:\Users\GeorgeMridun\HSW_ORDERS` in a bash shell. Docker must be running.

## 0. The 20-question smoke set

`node ai/eval/smoke20.cjs` writes `ai/eval/smoke20.ids.json`: 5 simple analytical, 5 complex investigations, 5 multi-turn turns (one 3-turn and one 2-turn conversation, run whole), 3 ambiguous, 2 action workflows. They are **selected from the existing blind dataset by a fixed rule** (first matches in id order); nothing new is authored and no expectation is changed. Every model sees the same questions, the same database, the same agents, the same permissions and the same tools, because every model goes through the same harness.

```bash
ONLY=$(node -e "console.log(require('./ai/eval/smoke20.ids.json').only.join(','))")
```

## 1. Dry run (no database, no model, no network, no cost)

```bash
# 20-question smoke set
npx tsx ai/eval/run-eval.ts --dry-run --only $ONLY --price-in <usd per M in> --price-out <usd per M out> --max-usd 1 --max-model-calls 200 --max-tokens 400000
# the whole 198-question set
npx tsx ai/eval/run-eval.ts --dry-run --price-in <usd per M in> --price-out <usd per M out> --max-usd 5 --max-model-calls 1000 --max-tokens 2000000
```

Estimates already produced by that command (assumed 3 calls per turn, 1,500 tokens in and 150 out per call; the prices are the **registry's** figures and are **UNVERIFIED**, check the provider's price list first):

| Prices ($/M in / out) | Smoke (20 turns) | Full set (198 turns) | Full set, planner A + B + C |
|---|---|---|---|
| 0.10 / 0.50 (registry price of `openai/gpt-6-luna`) | 60 calls, $0.0135 | 594 calls, $0.13365 | $0.40095 |
| 2 / 10 (registry price of `anthropic/claude-sonnet-5.5`) | 60 calls, $0.27 | 594 calls, $2.673 | $8.019 |

The last column is the full-set figure times three (arithmetic only). Real token use is not measured; expect it to differ.

## 2. Local model (free): Ollama

```bash
ollama pull qwen3:8b          # once
# smoke set, planner A then B then C, same database
for M in A B C; do PLANNER=$M UNDERSTAND=$( [ $M = B ] && echo on || echo off ) \
  bash ai/eval/run-eval.sh --provider ollama --model qwen3:8b --only $ONLY --label smoke-ollama-$M --out AI_AUDIT/EVIDENCE/eval-smoke-ollama-$M ; done
# the three planner modes over the whole set, like for like
bash ai/eval/compare.sh --provider ollama --model qwen3:8b --tag ollama-qwen3-8b
```

`ai/eval/compare.sh` rebuilds the scratch database for the first mode, runs A, B and C with the same dataset and strict-2 scoring, and writes `AI_AUDIT/EVIDENCE/eval-<tag>-planner-{A,B,C}`.

Then reconcile each run into the buckets (correct answers, clarifications, honest limitations, unsupported, wrong scope, wrong figures, wrong actions, fixture errors, mock limitations):

```bash
npx tsx ai/eval/reconcile.ts AI_AUDIT/EVIDENCE/eval-<tag>-planner-A AI_AUDIT/BLIND_EVALUATION_DATASET.json --provider ollama --out AI_AUDIT/EVIDENCE/reconcile-<tag>-A.json
```

## 3. Hosted smoke test (PAID — needs a person's authorisation first)

The authorised total starts at **$0**, so the command below is **refused** until a person authorises money. Check:

```bash
npx tsx ai/eval/ledger.ts status          # authorised in total: $0 ...
```

To authorise (**a person runs this, not the assistant**; it raises the total for every model, planner mode, retry and run together):

```bash
npx tsx ai/eval/ledger.ts approve --usd 1 --note "smoke test, luna" --yes-i-authorise-paid-spending
```

Then, with the key in your own shell session only (never in a file the harness reads):

```bash
export OPENROUTER_API_KEY=...            # your own shell; not stored by anything here
bash ai/eval/run-eval.sh --provider hosted --model openai/gpt-6-luna \
  --url https://openrouter.ai/api/v1/chat/completions --key-env OPENROUTER_API_KEY --allow-paid \
  --price-in 0.10 --price-out 0.50 --max-usd 0.50 --max-model-calls 200 --max-questions 20 \
  --max-tokens-in 400000 --max-tokens-out 60000 --max-minutes 20 --only $ONLY --label smoke-luna
```

Every limit above is required; a missing one stops the run before any call. The run reserves `--max-usd` in the ledger first and settles to the real spend (never more than the reservation) when it ends. One request at a time; at most 2 retries (`--retries`), each counted.

## 4. Full hosted comparison (PAID — a second, larger authorisation)

Only after the smoke results look sane. Same command without `--only`/`--max-questions 20`, with caps sized from the dry run (about $0.14 per mode per model at registry prices for luna; the total across 3 modes and every model must fit under the ledger's authorised total):

```bash
for M in A B C; do
  PLANNER=$M UNDERSTAND=$( [ $M = B ] && echo on || echo off ) SKIP_DB=1 bash ai/eval/run-eval.sh --provider hosted --model openai/gpt-6-luna \
    --url https://openrouter.ai/api/v1/chat/completions --key-env OPENROUTER_API_KEY --allow-paid \
    --price-in 0.10 --price-out 0.50 --max-usd 0.60 --max-model-calls 900 --max-questions 198 \
    --max-tokens-in 1500000 --max-tokens-out 200000 --max-minutes 90 --label full-luna-$M --out AI_AUDIT/EVIDENCE/eval-full-luna-$M
done
```

(`SKIP_DB=1` reuses the database; build it once with `bash ai/tests/run-rebuild.sh` then `UI_ONLY=1 bash ai/tests/run-rebuild.sh` first. `--understand`/`PLANNER` are set by the script into the scratch database, never into a real one.)

## 5. What must be true before anyone reads a score

1. `npx tsx ai/eval/validate-fixture.ts --profile elf` is valid on the database used (the run scripts do this).
2. `npx tsx ai/eval/release-agents.ts --check` shows the agents at the intended release configuration.
3. The three planner runs used the same database build, dataset and strict-2 labels (`ai/eval/strict-labels.json`, `label-review.json` version recorded in the reconcile output).
4. Each run's `results.json` carries `model_calls`, tokens and `usd`; compare those with the ledger's settled entry.
5. A score from the mock model is **not** evidence of real-model quality; say which provider produced every figure.

## 6. Not done and not allowed here

No paid call was made. No key was read from any file. The live Supabase project was not contacted. Authorising spend is the person's decision.
