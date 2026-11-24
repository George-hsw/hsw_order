# AI benchmark 2026-11-24 12:17

Models: NVIDIA free tier (Nemotron) with local qwen3:8b as backup. 30 requests. Latency is the full time to the last event, in milliseconds. Cost is per request.

| Kind | n | p50 | p95 | p99 | tokens in | tokens out | cost |
|---|---|---|---|---|---|---|---|
| template | 12 | 98 | 1538 | 1538 | 0 | 0 | $0.00000 |
| model | 12 | 1374 | 2434 | 2434 | 454 | 44 | $0.00000 |
| think | 6 | 5605 | 7328 | 7328 | 457 | 608 | $0.00000 |
| all | 30 | 1359 | 7091 | 7328 | 273 | 139 | $0.00000 |

All targets met.
