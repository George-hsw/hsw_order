# V10 live-model benchmarking runbook

**Nothing in this runbook was executed against a paid or hosted model. No credential was read, written or logged during V10.** Everything below is a plan with printed commands; a person runs them.

## What the harness guarantees (`ai/eval/run-eval.ts`)
* Hosted runs are refused unless **every** limit is set: `--max-usd --max-model-calls --max-questions --max-tokens-in --max-tokens-out --max-minutes`, plus `--allow-paid --url --key-env`. Missing any: exit 3, "Nothing was called".
* Independent caps, each checked before every request: requests, total tokens, input tokens, output tokens, spend (from `--price-in/--price-out` per million tokens), elapsed minutes. Reaching any stops the run (`stopped_early` recorded) and leaves a partial, scoreable result.
* Per-call timeout `--timeout-ms`; at most 2 retries (`--retries`), and **each retry counts as a request** against every cap. Concurrency is fixed at 1 (`--concurrency` above 1 is refused).
* The key is named by environment variable (`--key-env NAME`); the harness reads it only when the run starts and never prints it. Do not paste a key into a command, a file or a log.
* A disposable local database only; synthetic data; the dataset is the blind 198 (strict-2 scorer, labels untouched). The sealed set is regression data now, not a held-out test.

## 1. Dry run (no database, model or network call)
```
npx tsx ai/eval/bench.ts plan ai/eval/bench.matrix.json        # prints every cell's exact commands and the worst-case spend
PLANNER=C bash ai/eval/run-eval.sh --dataset AI_AUDIT/BLIND_EVALUATION_DATASET.json --provider hosted --model <MODEL_ID> --max-questions 198 --max-model-calls 900 --max-tokens-in 1800000 --max-tokens-out 200000 --max-minutes 90 --max-usd 5 --price-in <USD_PER_M_IN> --price-out <USD_PER_M_OUT> --dry-run
```
The dry run prints the estimated requests, tokens and dollars and exits 2 if they exceed the limits.

## 2. Local model, no spend (do this first)
```
bash ai/tests/run-rebuild.sh                                   # fresh scratch database
for M in A B C; do SKIP_DB=1 PLANNER=$M bash ai/eval/run-eval.sh --provider ollama --model qwen3:8b --max-minutes 120 --max-model-calls 1200 --out AI_AUDIT/EVIDENCE/eval-bench-local-$M; done
```
Then rescore each: `npx tsx ai/eval/rescore-strict.ts <out>/results.json AI_AUDIT/BLIND_EVALUATION_DATASET.json <out>/strict2-rescore.json ai/eval/strict-labels.json` and print the table: `npx tsx ai/eval/bench.ts report AI_AUDIT/EVIDENCE/eval-bench-local-*`.

## 3. Hosted cells (placeholders; fill them yourself)
Edit `ai/eval/bench.matrix.json`: for each of primary model, reasoning model, alternative: `model`, `url`, `keyEnv` (the NAME of an environment variable), prices per million tokens, and the per-cell limits. Then run the printed command for one cell, e.g.:
```
export <KEY_ENV_NAME>=...            # set in your own shell; never in a file
PLANNER=C bash ai/eval/run-eval.sh --dataset AI_AUDIT/BLIND_EVALUATION_DATASET.json --provider hosted --model <MODEL_ID> --url <ENDPOINT_URL> --key-env <KEY_ENV_NAME> --allow-paid --max-usd 5 --max-model-calls 900 --max-questions 198 --max-tokens-in 1800000 --max-tokens-out 200000 --max-minutes 90 --timeout-ms 60000 --retries 1 --price-in <USD_PER_M_IN> --price-out <USD_PER_M_OUT> --out AI_AUDIT/EVIDENCE/eval-bench-<label>-C
```
Start with a small cap (`--max-questions 20 --max-usd 0.5`); a conversation is never cut mid-way. Worst-case spend for the whole matrix is printed by `bench.ts plan` (sum of each hosted cell's own cap). The cap is enforced by the harness per run, **not** by the provider: also set a spend limit in the provider's console.

## 4. Metrics (`bench.ts report`, from results.json and strict2-rescore.json)
strict task success (turns), conversation success, intent accuracy, constraint (filter) preservation, tool selection, numerical accuracy, clarification form, wrong-scope count, answers with ungrounded figures (unsupported claims), action completion, p50/p95 latency, tokens in/out, **USD per successful turn**, voice suitability. Report mock results and real-model results in separate tables, always labelled.

## 5. Pre-flight checklist
- [ ] fresh scratch database (`docker rm -f hsw_rebuild_pg hsw_rebuild_rest; bash ai/tests/run-rebuild.sh`)
- [ ] `bench.ts plan` worst-case is a number you accept
- [ ] provider-side spend limit set
- [ ] key only in the environment variable named by `--key-env`
- [ ] a model approved for the data class (the harness uses synthetic data only)
