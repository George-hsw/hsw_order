#!/usr/bin/env bash
# George rebuild acceptance on a LOCAL scratch database: the SQL checks, then the end-to-end suite through PostgREST with real JWTs and row-level security.
# Disposable only: containers hsw_rebuild_pg (127.0.0.1:54339) and hsw_rebuild_rest (127.0.0.1:54340), synthetic data, no real credentials.
# Needs Docker. From the repo root: bash ai/tests/run-rebuild.sh   (first run builds the database; later runs reuse it)
set -euo pipefail
PG=hsw_rebuild_pg
if ! docker ps --format '{{.Names}}' | grep -qx "$PG"; then
  # the same scratch build as run-local.sh, under this suite's own names and port
  sed "s/NAME=hsw_ai_pg/NAME=$PG/; s/54329/54339/" ai/tests/run-local.sh | sed '/^psql_ < ai\/tests\/seed.sql/,$d' > /tmp/rebuild-up.sh
  echo 'psql_ < ai/tests/seed.sql >/dev/null' >> /tmp/rebuild-up.sh
  bash /tmp/rebuild-up.sh
  # Production publishes the order and sales supporters (111, 120, 121) once sales exist. A fresh scratch database had none when its migrations ran, so run them again now that the seed is in,
  # then derive this build's draft from the version that is live, exactly as it would be on a real database.
  for f in 111_publish_promo_buys 120_publish_ai_new_features 121_ai_understand_on; do docker exec -i $PG psql -q -U postgres < supabase/migrations/$f.sql >/dev/null; done
  docker exec -i $PG psql -q -U postgres -c "delete from public.ai_agents where agent = 'sales' and status = 'draft' and 'sales_by_items' = any (allowed_tools)" >/dev/null
fi
psql_() { docker exec -i "$PG" psql -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql_ < supabase/migrations/125_ai_item_sales_filtered.sql   # safe to re-run
psql_ < ai/tests/item_sales_filtered.sql 2>&1 | grep -E "FAILED|ALL ITEM-SALES CHECKS PASSED|ERROR" || { echo "SQL checks did not finish"; exit 1; }
psql_ < supabase/migrations/126_ai_item_assortment_and_series.sql   # safe to re-run
psql_ < supabase/migrations/127_ai_insight_tools.sql   # safe to re-run
psql_ < supabase/migrations/128_ai_actions.sql   # safe to re-run
psql_ < supabase/migrations/129_ai_trace_fields.sql   # safe to re-run
psql_ < supabase/migrations/130_ai_action_key_live_only.sql   # safe to re-run
psql_ < supabase/migrations/131_ai_resolve_term.sql   # safe to re-run
psql_ < supabase/migrations/132_ai_requests.sql   # safe to re-run
psql_ < supabase/migrations/133_ai_sales_breakdown.sql   # safe to re-run
psql_ < supabase/migrations/134_ai_haiku_chat.sql   # safe to re-run
psql_ < supabase/migrations/135_publish_ai_v10_tools.sql   # safe to re-run (publishes once sales exist, as on live)
psql_ < supabase/migrations/136_ai_whole_business_item_sales.sql   # safe to re-run
psql_ < supabase/migrations/137_ai_item_lookups_planned_per_call.sql   # safe to re-run
psql_ < ai/tests/fixture_elf.sql
psql_ < ai/tests/assortment.sql 2>&1 | grep -E "FAILED|ALL ASSORTMENT CHECKS PASSED|ERROR" || { echo "assortment SQL checks did not finish"; exit 1; }
if psql_ < ai/tests/assortment.sql 2>&1 | grep -qE "FAILED|ERROR"; then echo "assortment SQL checks failed"; exit 1; fi
psql_ < ai/tests/actions.sql 2>&1 | grep -E "FAILED|ALL ACTION CHECKS PASSED|ERROR" || { echo "action SQL checks did not finish"; exit 1; }
if psql_ < ai/tests/actions.sql 2>&1 | grep -qE "FAILED|ERROR"; then echo "action SQL checks failed"; exit 1; fi
psql_ < ai/tests/cancel.sql 2>&1 | grep -E "FAILED|ALL CANCELLATION CHECKS PASSED|ERROR" || { echo "cancellation SQL checks did not finish"; exit 1; }
if psql_ < ai/tests/cancel.sql 2>&1 | grep -qE "FAILED|ERROR"; then echo "cancellation SQL checks failed"; exit 1; fi
SECRET=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
psql_ -c "create role authenticator noinherit login password 'localonly'; grant anon, authenticated to authenticator;" 2>/dev/null || true
docker rm -f hsw_rebuild_rest >/dev/null 2>&1 || true
docker run -d --name hsw_rebuild_rest --link "$PG" -p 127.0.0.1:54340:3000 -e PGRST_DB_URI="postgres://authenticator:localonly@$PG:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:latest >/dev/null
trap 'docker rm -f hsw_rebuild_rest >/dev/null 2>&1' EXIT
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:54340/ && break; sleep 1; done
if [ -n "${UI_ONLY:-}" ]; then trap - EXIT; echo "database and PostgREST are up for the browser tests (ai/tests/ui/run-ui.sh)"; exit 0; fi
export AI_E2E_REBUILD=1 AI_E2E=1 AI_E2E_URL=http://127.0.0.1:54340 AI_E2E_SECRET="$SECRET" AI_E2E_PG="$PG"
OUT="${REBUILD_JSON:-/tmp/rebuild-e2e.json}"
npx vitest run supabase/functions/_shared/ai/rebuild.e2e.test.ts --testTimeout=60000 --reporter=default --reporter=json --outputFile="$OUT"
# A required suite that was skipped or shrank is a failure, not a pass: every test must have run, none pending, none failed.
MIN_TESTS="${REBUILD_MIN_TESTS:-58}" node -e "const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); const ok=r.numFailedTests===0&&r.numPendingTests===0&&r.numTodoTests===0&&r.numPassedTests>=Number(process.env.MIN_TESTS); console.log('rebuild e2e: passed '+r.numPassedTests+', failed '+r.numFailedTests+', skipped '+r.numPendingTests+' (needs at least '+process.env.MIN_TESTS+')'); process.exit(ok?0:1)" "$OUT"
