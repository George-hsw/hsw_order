#!/usr/bin/env bash
# Runs the George evaluation harness against the disposable scratch database (containers hsw_rebuild_pg / hsw_rebuild_rest, ports 54339 / 54340). Local only, synthetic data.
#   bash ai/eval/run-eval.sh --provider mock                       # stand-in model
#   UNDERSTAND=on bash ai/eval/run-eval.sh --provider ollama --model qwen3:8b   # a local model, with the model-first "understand" step on like production
#   bash ai/eval/run-eval.sh --dry-run --price-in 3 --price-out 15 # sizes and prices a run, calls nothing
# SKIP_DB=1 reuses a database that is already up; STOP=1 removes the REST container afterwards. The first run builds the database from migration 001 to 130 (about 5 minutes).
set -uo pipefail
if printf '%s\n' "$@" | grep -qx -- '--dry-run'; then npx vite-node ai/eval/run-eval.ts -- "$@"; exit $?; fi
if [ -z "${SKIP_DB:-}" ]; then
  bash ai/tests/run-rebuild.sh >/tmp/eval-db.log 2>&1 || { echo "database suite failed (see /tmp/eval-db.log)"; exit 1; }   # publishes the typed tools through the real release gate
  UI_ONLY=1 bash ai/tests/run-rebuild.sh >/dev/null 2>&1 || { echo "database did not start"; exit 1; }
fi
docker exec -i hsw_rebuild_pg psql -q -U postgres < supabase/migrations/120_publish_ai_new_features.sql >/dev/null
# V10.1 (R-12): the agents are brought to the intended release configuration (every live agent allows every tool the application declares for it) through the real release gate.
# This replaces the V9 block that switched on 'quotes v2' and 'labels v1' by version number, which left labels without labels_waiting and quotes without quote_help.
npx tsx ai/eval/release-agents.ts || { echo 'agent release configuration NOT reached'; exit 1; }
docker exec -i hsw_rebuild_pg psql -q -U postgres -c "insert into public.ai_settings (key, value) values ('understand', '${UNDERSTAND:-off}') on conflict (key) do update set value = excluded.value" >/dev/null
docker exec -i hsw_rebuild_pg psql -q -U postgres -c "insert into public.ai_settings (key, value) values ('planner', '${PLANNER:-}') on conflict (key) do update set value = excluded.value" >/dev/null
docker exec -i hsw_rebuild_pg psql -q -U postgres -c "insert into public.ai_settings (key, value) values ('typed_plan', 'on') on conflict (key) do update set value = 'on'" >/dev/null
npx vite-node ai/eval/run-eval.ts -- "$@"
rc=$?
[ -n "${STOP:-}" ] && docker rm -f hsw_rebuild_rest >/dev/null 2>&1
exit $rc
