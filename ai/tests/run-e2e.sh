#!/usr/bin/env bash
# End to end on the LOCAL scratch database: PostgREST (the same REST layer Supabase uses) in front of it, real JWTs, real Row Level Security,
# the real handler and tools. Only the model provider is mocked. Run bash ai/tests/run-local.sh first. Local only.
set -euo pipefail
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
docker exec -i hsw_ai_pg psql -q -U postgres -c "create role authenticator noinherit login password 'localonly'; grant anon, authenticated to authenticator;" 2>/dev/null || true
docker rm -f hsw_ai_rest >/dev/null 2>&1 || true
docker run -d --name hsw_ai_rest --link hsw_ai_pg -p 127.0.0.1:54330:3000 \
  -e PGRST_DB_URI="postgres://authenticator:localonly@hsw_ai_pg:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:latest >/dev/null
docker exec -i hsw_ai_pg psql -q -U postgres -c "insert into public.items (code, description, price, status) values ('ANA0001', 'TOWEL TO GO BALI ANTHRACITE', 59.95, 'ACTIVE') on conflict do nothing;"
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:54330/ && break; sleep 1; done
trap 'docker rm -f hsw_ai_rest >/dev/null 2>&1' EXIT
AI_E2E=1 AI_E2E_URL=http://127.0.0.1:54330 AI_E2E_SECRET="$SECRET" npx vitest run supabase/functions/_shared/ai/e2e.test.ts --testTimeout=60000
