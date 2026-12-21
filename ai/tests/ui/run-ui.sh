#!/usr/bin/env bash
# Browser tests for George against the REAL app: scratch database + PostgREST, the local stand-in backend (ui-server.ts) and the vite dev server, then the runner.
# Local only. Needs Docker, Chrome and puppeteer-core (global npm). From the repo root: bash ai/tests/ui/run-ui.sh [runner.cjs ...]
set -uo pipefail
bash ai/tests/run-rebuild.sh >/tmp/ui-db.log 2>&1 || { echo "database suite failed"; exit 1; }   # publishes the typed tools through the real release gate
UI_ONLY=1 bash ai/tests/run-rebuild.sh >/dev/null 2>&1 || { echo "database did not start"; exit 1; }
(npx vite-node ai/tests/ui/ui-server.ts > /tmp/ui-server.log 2>&1 &)
(VITE_SUPABASE_URL=http://localhost:54350 VITE_SUPABASE_ANON_KEY=anon-local npx vite --port 5199 --strictPort > /tmp/ui-vite.log 2>&1 &)
for i in $(seq 1 60); do curl -s -o /dev/null http://localhost:54350/__ctl && curl -s -o /dev/null http://localhost:5199/ && break; sleep 1; done
rc=0
for r in "${@:-ai/tests/ui/voice.ui.cjs}"; do node "$r" || rc=1; done
for p in 54350 5199; do pid=$(netstat -ano | grep ":$p " | grep LISTENING | awk '{print $5}' | head -1); [ -n "$pid" ] && taskkill //PID "$pid" //F >/dev/null 2>&1; done
docker rm -f hsw_rebuild_rest >/dev/null 2>&1
exit $rc
