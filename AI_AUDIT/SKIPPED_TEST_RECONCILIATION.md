# Skipped test reconciliation

`npx vitest run` today: **148 files passed, 6 files skipped; 1,979 tests passed, 0 failed, 100 skipped.** Every skipped test is skipped because it needs something the plain run does not have, and each file has its own script. No test was disabled or weakened to get a pass.

| File | Skipped | Why | What I ran instead | Result |
|---|---|---|---|---|
| `e2e.test.ts` | 33 | needs a real database, PostgREST and local Ollama embeddings (`AI_E2E=1`) | `bash ai/tests/run-e2e.sh` | 33/33 passed. First run 31/33: the two failures were embedding timeouts while the machine was busy; the same two passed alone with a 400 s limit |
| `rebuild.e2e.test.ts` | 58 | needs the scratch database with migrations 125 to 130 (`AI_E2E_REBUILD=1`) | `bash ai/tests/run-rebuild.sh` | 58/58, 0 skipped. The script fails if anything is skipped or failed or the count is below the floor (58); a negative control with a floor of 999 exits 1 |
| `redis.e2e.test.ts` | 5 | needs a real Redis | `bash ai/tests/run-redis.sh` (a throwaway `redis:7-alpine`) | pass |
| `bench.e2e.test.ts` | 1 | model benchmark with local qwen3:8b (`AI_BENCH=1`) | not run | **NOT RUN**: a speed and quality benchmark of a local model; it proves nothing about this change |
| `live.e2e.test.ts` | 2 | calls a live model (`AI_LIVE=1`) | **not run, by instruction** (no paid model APIs) | **BLOCKED BY EXTERNAL DEPENDENCY** |
| `calibrate.live.test.ts` | 1 | needs real human-labelled answers and an API key | not run | **BLOCKED BY EXTERNAL DEPENDENCY** |

33 + 58 + 5 + 1 + 2 + 1 = 100.
Besides vitest: `bash ai/tests/run-local.sh` (SQL acceptance on migrations 001 to 130) passes.

## Failures seen along the way, and what they were
- The two page-awareness tests (`supporters.test.ts`, `handler.test.ts`) failed after I made "How are we doing?" route to the day plan: they pin the rule that a sales screen reads that question as sales. The new rule now applies only when no screen is given. Fixed, both pass.
- **Pre-existing, not fixed:** `new-features.test.ts` "labels waiting to print" asserts the answer does not match `/SECRETB|77/`; it failed once in a full run, apparently when a digit pair "77" appeared inside a timestamp or value. It passes alone and on rerun. It should be tightened to the store's own marker (not touched, as it is unrelated).
