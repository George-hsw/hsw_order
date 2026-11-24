#!/usr/bin/env bash
# Tests cache.ts against a REAL Redis (local Docker, 127.0.0.1 only) through a small Upstash-style REST shim. Local only.
# From the repo root: bash ai/tests/run-redis.sh. It only starts and stops its own container, hsw_ai_redis.
set -euo pipefail
NAME=hsw_ai_redis
docker stop "$NAME" >/dev/null 2>&1 || true
docker container rm "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p 127.0.0.1:54331:6379 redis:7-alpine >/dev/null
until docker exec "$NAME" redis-cli ping >/dev/null 2>&1; do sleep 0.5; done
node ai/tests/redis-rest-shim.mjs 54332 54331 & SHIM=$!
trap 'kill $SHIM 2>/dev/null || true; docker stop "$NAME" >/dev/null 2>&1 || true; docker container rm "$NAME" >/dev/null 2>&1 || true' EXIT
sleep 1
AI_REDIS_URL=http://127.0.0.1:54332 AI_REDIS_TOKEN=local-token npx vitest run supabase/functions/_shared/ai/redis.e2e.test.ts
