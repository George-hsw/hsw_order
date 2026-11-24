#!/usr/bin/env bash
# A BENCHMARK run: latency p50/p95/p99, tokens and cost per request on the real models and the local scratch database. Synthetic data only. Writes ai/reports/bench-latest.md.
# Needs: bash ai/tests/run-local.sh first (database), Ollama running with qwen3:8b pulled. From the repo root: bash ai/tests/run-live.sh
# It never uses the cloud-hosted Ollama models: the model rows in the scratch database name the local qwen3:8b only.
set -euo pipefail
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
docker exec -i hsw_ai_pg psql -q -U postgres -c "create role authenticator noinherit login password 'localonly'; grant anon, authenticated to authenticator;" 2>/dev/null || true
docker stop hsw_ai_rest >/dev/null 2>&1 || true
docker container rm hsw_ai_rest >/dev/null 2>&1 || true
docker run -d --name hsw_ai_rest --link hsw_ai_pg -p 127.0.0.1:54330:3000 \
  -e PGRST_DB_URI="postgres://authenticator:localonly@hsw_ai_pg:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:latest >/dev/null
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:54330/ && break; sleep 1; done
trap 'docker stop hsw_ai_rest >/dev/null 2>&1 || true; docker container rm hsw_ai_rest >/dev/null 2>&1 || true' EXIT
echo "warming qwen3:8b (first load can take a minute)..."
curl -s --max-time 300 http://127.0.0.1:11434/api/generate -d '{"model":"qwen3:8b","prompt":"hi","stream":false,"options":{"num_predict":1}}' >/dev/null || true
[ -f .env.ai ] && { set -a; . ./.env.ai; set +a; } # the NVIDIA free-tier key (gitignored); synthetic data only
AI_BENCH=1 AI_E2E_URL=http://127.0.0.1:54330 AI_E2E_SECRET="$SECRET" npx vitest run supabase/functions/_shared/ai/bench.e2e.test.ts
