#!/usr/bin/env bash
# LOCAL ONLY: the real app, with George on REAL models, on the disposable test database (synthetic data). Nothing is deployed; production is not touched.
#   bash ai/tests/ui/try-george.sh                               local Ollama models only (no cost, no key)
#   bash ai/tests/ui/try-george.sh --cloud                        OpenRouter as configured in the repository, then local Ollama as the last fallback
#   bash ai/tests/ui/try-george.sh --cloud --models recommended   OpenRouter with the recommended models (ai/tests/ui/models-recommended.sql)
#   bash ai/tests/ui/try-george.sh --stop                         stops the app and George's server (the database container stays)
# Cloud mode reads OPENROUTER_API_KEY from .env.ai in the repo root (gitignored; never printed). Every paid request is held to the cumulative testing budget:
#   npx tsx ai/eval/ledger.ts status                                                          what is authorised, spent and left
#   npx tsx ai/eval/ledger.ts approve --usd 5 --yes-i-authorise-paid-spending                  a PERSON authorises money (the default is $0)
# Then open http://localhost:5199/ai/tests/ui/login.html
set -uo pipefail
cd "$(dirname "$0")/../../.."
stop() { for p in 54350 5199; do pid=$(netstat -ano | grep ":$p " | grep LISTENING | awk '{print $5}' | head -1); [ -n "$pid" ] && taskkill //PID "$pid" //F >/dev/null 2>&1; done; }
CLOUD=0; MODELS=configured
while [ $# -gt 0 ]; do case "$1" in
  --stop) stop; echo "stopped"; exit 0 ;;
  --cloud|--openrouter) CLOUD=1 ;;
  --models) MODELS="${2:-}"; shift ;;
  *) echo "unknown option $1"; exit 1 ;;
esac; shift; done
[ -f "ai/tests/ui/models-$MODELS.sql" ] || { echo "no model profile '$MODELS' (configured or recommended)"; exit 1; }
if [ $CLOUD = 1 ]; then
  [ -f .env.ai ] || { echo "Put a line OPENROUTER_API_KEY=... in .env.ai in the repo root first."; exit 1; }
  git check-ignore -q .env.ai || { echo ".env.ai is not ignored by git; refusing to use it"; exit 1; }
  set -a; . ./.env.ai; set +a
else
  unset OPENROUTER_API_KEY NVIDIA_API_KEY
fi
stop
UI_ONLY=1 bash ai/tests/run-rebuild.sh >/tmp/try-db.log 2>&1 || { echo "database did not start (see /tmp/try-db.log)"; exit 1; }
npx tsx ai/eval/release-agents.ts >/tmp/try-release.log 2>&1 || { echo "agents not released (see /tmp/try-release.log)"; exit 1; }
docker exec -i hsw_rebuild_pg psql -q -v ON_ERROR_STOP=1 -U postgres < "ai/tests/ui/models-$MODELS.sql" >/dev/null || { echo "model profile not applied"; exit 1; }
docker exec -i hsw_rebuild_pg psql -q -v ON_ERROR_STOP=1 -U postgres < ai/tests/ui/try-data.sql >/dev/null || { echo "test store totals not added"; exit 1; }
(UI_REAL=1 npx vite-node ai/tests/ui/ui-server.ts > /tmp/try-server.log 2>&1 &)
(VITE_SUPABASE_URL=http://localhost:54350 VITE_SUPABASE_ANON_KEY=anon-local npx vite --port 5199 --strictPort > /tmp/try-vite.log 2>&1 &)
for i in $(seq 1 90); do curl -s -o /dev/null http://localhost:54350/__ctl && curl -s -o /dev/null http://localhost:5199/ && break; sleep 1; done
grep -E "^(ui-server|openrouter|testing budget|OpenRouter NOT)" /tmp/try-server.log || { echo "George's server did not start (see /tmp/try-server.log)"; exit 1; }
echo "models: $MODELS; spending is logged in /tmp/try-server.log (lines starting 'spend:')"
echo "Open http://localhost:5199/ai/tests/ui/login.html"
